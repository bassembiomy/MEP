/** Looks at the solids of the model, not at the design data: what touches what, which parts hang in the air, which fixtures have no pipe. */
import { type BimElement, type BimModel, type ModelNote, type V2, type V3, boxOfElement } from './bimTypes';
import { pointIn } from './geom2';
import { bareSolids, gapOf } from './clash';

/** Faces nearer than this touch: the rounding of the files, m. */
const NEAR = 0.006;
const CELL = 1.5;

/** Pairs of elements that touch or go into each other. */
function touching(list: readonly BimElement[], pair: (i: number, j: number) => void): void {
  const cells = new Map<number, number[]>();
  const met = new Int32Array(list.length).fill(-1);
  const solids = list.map((e) => bareSolids(e));
  // a hanger holds the pipe outside its insulation
  const covered = list.map((e, i) => (e.ins ? bareSolids({ ...e, ins: 0 }, e.ins) : solids[i]));
  // slabs and other wide parts are held in one list: they would fill thousands of cells
  const wide: number[] = [];
  list.forEach((e, i) => {
    const b = boxOfElement(e);
    const test = (j: number): void => {
      if (met[j] === i) return;
      met[j] = i;
      const c = boxOfElement(list[j]);
      const TOUCH = NEAR + (e.cat === 'support' || list[j].cat === 'support' ? Math.max(e.ins ?? 0, list[j].ins ?? 0) : 0);
      if (b[0] - TOUCH > c[3] || c[0] - TOUCH > b[3] || b[1] - TOUCH > c[4] || c[1] - TOUCH > b[4] || b[2] - TOUCH > c[5] || c[2] - TOUCH > b[5]) return;
      const [p, q] = e.cat === 'support' || list[j].cat === 'support' ? [covered[i], covered[j]] : [solids[i], solids[j]];
      if (p.some((s) => q.some((t) => gapOf(s, t).gap <= NEAR))) pair(i, j);
    };
    wide.forEach(test);
    if (e.cat === 'slab') { for (let j = 0; j < i; j++) test(j); wide.push(i); return; }
    const c = b.map((v, k) => Math.floor((v + (k < 3 ? -0.06 : 0.06)) / CELL));
    for (let x = c[0]; x <= c[3]; x++) for (let y = c[1]; y <= c[4]; y++) for (let z = c[2]; z <= c[5]; z++) {
      const key = ((x + 65536) * 131072 + (y + 65536)) * 65536 + (z + 32768);
      const l = cells.get(key);
      if (l) { l.forEach(test); l.push(i); } else cells.set(key, [i]);
    }
  });
}

class Groups {
  private readonly up: number[];
  constructor(n: number) { this.up = Array.from({ length: n }, (_, i) => i); }
  of(i: number): number { while (this.up[i] !== i) i = this.up[i] = this.up[this.up[i]]; return i; }
  join(i: number, j: number): void { this.up[this.of(i)] = this.of(j); }
}

export type Service = 'cold' | 'hot' | 'drain' | 'supply' | 'return';
const SERVICES: Service[] = ['cold', 'hot', 'drain', 'supply', 'return'];
export interface Continuity {
  /** Groups of parts that no slab, wall, column or hanger holds. */
  floating: BimElement[][];
  /** Sprinklers without a way through pipes to a standpipe or riser. */
  dry: BimElement[];
  /** Services that a fixture needs and that do not reach it from the source. */
  open: { fixture: BimElement; service: Service }[];
  /** Fixtures that were looked at. */
  fixtures: number;
  /** Diffusers and grilles that were looked at. */
  terminals: number;
}

const ENDS = new Set(['fixture', 'drain']);
/** Distance from a point to the sides of an outline. */
const polyLineDist = (p: V2, o: V2[]): number => pointIn(p, o, 0).d;
const HELD = new Set(['slab', 'wall', 'column']);
const PLANT: Record<Service, Set<string>> = { cold: new Set(['tank', 'pump', 'equipment']), hot: new Set(['tank', 'equipment']), drain: new Set(['chamber']), supply: new Set(['unit']), return: new Set(['unit']) };
const SYSTEM: Record<Service, string> = { cold: 'COLD-WATER', hot: 'HOT-WATER', drain: 'DRAINAGE', supply: 'SUPPLY', return: 'RETURN' };

export function continuityOf(m: Pick<BimModel, 'elements' | 'rooms'>): Continuity {
  // a high wall unit hangs on the wall of its room, also where the wall itself is not in the model
  const onWall = (e: BimElement): boolean => e.family === 'High wall unit' && e.parts[0].k === 'prism' && e.parts[0].pts.some((v) => m.rooms.some((r) => r.levelId === e.levelId && polyLineDist(v, r.pts) < 0.08));
  const list = m.elements;
  const held = new Groups(list.length);
  const each = <T>(make: () => T): Record<Service, T> => Object.fromEntries(SERVICES.map((k) => [k, make()])) as Record<Service, T>;
  const flow = each(() => new Groups(list.length));
  const serve = each(() => list.map(() => new Set<number>()));
  const fed = each((): number[] => []);
  const fire = new Groups(list.length);
  const wet = (e: BimElement): boolean => (e.system === 'SPRINKLER' || (e.system === 'STANDPIPE' && e.cat !== 'extinguisher')) && e.cat !== 'support';
  touching(list, (i, j) => {
    held.join(i, j);
    const [a, b] = [list[i], list[j]];
    if (wet(a) && wet(b)) fire.join(i, j);
    for (const s of SERVICES) {
      const inside = (e: BimElement): boolean => e.system === SYSTEM[s] && e.cat !== 'support';
      if (inside(a) && inside(b)) flow[s].join(i, j);
      // a fixture ends the pipe: water does not go through it to the next one
      else if (inside(a) && ENDS.has(b.cat)) serve[s][j].add(i);
      else if (inside(b) && ENDS.has(a.cat)) serve[s][i].add(j);
      else if (inside(a) && PLANT[s].has(b.cat) && b.disc === a.disc) fed[s].push(i);
      else if (inside(b) && PLANT[s].has(a.cat) && a.disc === b.disc) fed[s].push(j);
    }
  });
  // a pipe outside the building lies in the ground; the suspended ceiling holds diffusers and grilles
  const good = new Set(list.flatMap((e, i) => (HELD.has(e.cat) || e.cat === 'air-terminal' || onWall(e) || (e.nets.includes('P-site') && boxOfElement(e)[2] < -0.3) ? [held.of(i)] : [])));
  const loose = new Map<number, BimElement[]>();
  list.forEach((e, i) => { const g = held.of(i); if (!good.has(g)) (loose.get(g) ?? loose.set(g, []).get(g)!).push(e); });
  // sources: pipes that touch the plant of the building; a heater starts hot water. A model without that plant takes its risers
  const roots = (s: Service): Set<number> => new Set((fed[s].length ? fed[s] : list.flatMap((e, i) => (e.system === SYSTEM[s] && e.props?.Source === 1 ? [i] : []))).map((i) => flow[s].of(i)));
  const source = Object.fromEntries(SERVICES.map((k) => [k, roots(k)])) as Record<Service, Set<number>>;
  list.forEach((e, i) => { if (e.cat === 'fixture' && e.props?.Heater === 1) for (const j of serve.hot[i]) source.hot.add(flow.hot.of(j)); });
  const open: Continuity['open'] = [];
  let fixtures = 0;
  list.forEach((e, i) => {
    if (e.disc !== 'PLUMBING' || (e.cat !== 'fixture' && e.cat !== 'drain') || !e.props?.Needs) return;
    fixtures++;
    for (const s of String(e.props.Needs).split(' ') as Service[]) if (![...serve[s][i]].some((j) => source[s].has(flow[s].of(j)))) open.push({ fixture: e, service: s });
  });
  // every diffuser and grille has a way to a unit through its own ducts; without ducts at all the unit blows free
  const ducted = new Set(list.flatMap((e) => (e.cat === 'duct' || e.cat === 'duct-fitting' ? [e.system] : [])));
  let terminals = 0;
  list.forEach((e, i) => {
    if (e.cat !== 'air-terminal' || !ducted.has(e.system)) return;
    terminals++;
    const s = e.system === 'RETURN' ? 'return' : 'supply';
    if (!source[s].has(flow[s].of(i))) open.push({ fixture: e, service: s });
  });
  const risers = new Set(list.flatMap((e, i) => (e.system === 'STANDPIPE' && e.cat === 'pipe' ? [fire.of(i)] : [])));
  const dry = risers.size ? list.filter((e, i) => e.cat === 'sprinkler' && !risers.has(fire.of(i))) : [];
  return { floating: [...loose.values()], dry, open, fixtures, terminals };
}

const WHAT: Record<Service, string> = { cold: 'cold water', hot: 'hot water', drain: 'a drain', supply: 'a duct from the unit', return: 'a duct to the unit' };
/** The result in words for the list of checks. `hangers`: the model has its supports, so that loose parts can be told. */
export function continuityNotes(m: Pick<BimModel, 'elements' | 'levels' | 'rooms'>, hangers: boolean): ModelNote[] {
  const c = continuityOf(m);
  const name = (id: string): string => m.levels.find((l) => l.id === id)?.name ?? id;
  const notes: ModelNote[] = [];
  const by = new Map<string, Continuity['open']>();
  for (const q of c.open) { const k = `${q.fixture.levelId}|${q.service}`; (by.get(k) ?? by.set(k, []).get(k)!).push(q); }
  for (const list of by.values()) {
    const { fixture: f, service: s } = list[0];
    const many = [...new Set(list.map((q) => q.fixture.type))].join(', ');
    if (s === 'return') notes.push({ status: 'WARN', text: `${name(f.levelId)}: ${list.length} return grille${list.length > 1 ? 's have' : ' has'} no duct to the unit. The air goes back through the ceiling void: keep it clear and use plenum rated materials.`, ref: 'IMC 602' });
    else notes.push({ status: s === 'hot' ? 'WARN' : 'FAIL', text: `${name(f.levelId)}: ${list.length} ${s === 'supply' ? 'diffuser' : 'fixture'}${list.length > 1 ? 's' : ''} (${many}) without ${WHAT[s]}.${s === 'hot' ? ' Place a water heater in the Plumbing tab, or choose central hot water.' : ''}` });
  }
  if (c.dry.length) notes.push({ status: 'FAIL', text: `${name(c.dry[0].levelId)}: ${c.dry.length} sprinkler${c.dry.length > 1 ? 's are' : ' is'} not connected to a riser.`, ref: 'NFPA 13' });
  if (hangers) for (const g of c.floating.slice(0, 12)) notes.push({ status: 'WARN', text: `${name(g[0].levelId)}: ${g[0].family} ${g[0].type}${g.length > 1 ? ` and ${g.length - 1} parts with it` : ''} ${g.length > 1 ? 'are' : 'is'} not held by a slab, wall, column or hanger.` });
  if (!notes.length && c.fixtures + c.terminals) notes.push({ status: 'INFO', text: `Connections checked on the solids: ${[c.fixtures ? `${c.fixtures} plumbing fixtures reach their risers, stacks and tanks` : '', c.terminals ? `${c.terminals} diffusers and grilles reach their units` : ''].filter(Boolean).join(', ')}${hangers ? ', and no part hangs in the air' : ''}.` });
  return notes;
}

const STILL = new Set(['support', 'slab', 'wall', 'column']);
const LINES = new Set(['pipe', 'pipe-fitting', 'valve', 'duct', 'duct-fitting', 'flex-duct', 'damper']);
/** Where two parts of a system pass on their water or air: the ports of the IFC file. */
export function jointsOf(m: Pick<BimModel, 'elements'>): { a: BimElement; b: BimElement; at: V3 }[] {
  const out: { a: BimElement; b: BimElement; at: V3 }[] = [];
  const list = m.elements.filter((e) => !STILL.has(e.cat) && e.disc !== 'BUILDING');
  touching(list, (i, j) => {
    const [a, b] = [list[i], list[j]];
    // two parts of one line, or a line and the fixture, terminal or machine at its end
    if (a.disc !== b.disc || !(LINES.has(a.cat) || LINES.has(b.cat)) || (LINES.has(a.cat) && LINES.has(b.cat) && a.system !== b.system)) return;
    const [p, q] = [boxOfElement(a), boxOfElement(b)];
    const mid = (k: number): number => (Math.max(p[k], q[k]) + Math.min(p[k + 3], q[k + 3])) / 2;
    out.push({ a, b, at: [mid(0), mid(1), mid(2)] });
  });
  return out;
}
