/** Free places for equipment that stands in the way of other services: the water tank with its pumps, the sump and the outdoor units. */
import type { BimSettings, BimSources } from './bimLevels';
import { type BimElement, type BimModel, type Part, type V2, boundsOf } from './bimTypes';
import { buildBimModel } from './buildModel';
import { type Clash, PlacedParts, findClashes } from './clash';
import { inside } from './routeTree';
import { mmPerPixel } from '../hvacDrawing/components';
import { outdoorUnitsOf } from '../hvacDrawing/tags';
import { plantPoint } from '../plumbing/drainage';
import { designPlumbing } from '../plumbing/design';
import type { Zone } from '../../store/projectStore';
import { type HvacPart, beginMove, partPosition } from '../hvacEdit/moveParts';
import type { Point } from '../plumbing/plTypes';

export interface OutdoorPlace { levelId: string; zoneId: string; index: number; x: number; y: number }
export interface Places { /** On the plumbing plan, m. */ groundTank?: Point; sump?: Point; /** On the HVAC plan. */ outdoor?: OutdoorPlace[]; /** Rooms in which a unit or grille moved, with their ducts. */ rooms?: { levelId: string; zone: Zone }[] }

type Levels = BimSources['hvac']['levels'];
export const moveOutdoor = (levels: Levels, list: readonly OutdoorPlace[]): Levels => levels.map((l) => (!list.some((q) => q.levelId === l.id) ? l : {
  ...l, zones: l.zones.map((z) => {
    const mine = list.filter((q) => q.levelId === l.id && q.zoneId === z.id);
    if (!mine.length) return z;
    const units = outdoorUnitsOf(z).map((u, i) => { const m = mine.find((q) => q.index === i); return m ? { ...u, x: m.x, y: m.y } : u; });
    return { ...z, outdoorUnitPos: units[0], ...(z.outdoorUnitPositions?.length ? { outdoorUnitPositions: units } : {}) };
  })
}));

export const moveRooms = (levels: Levels, list: NonNullable<Places['rooms']>): Levels => levels.map((l) => (!list.some((q) => q.levelId === l.id) ? l : { ...l, zones: l.zones.map((z) => list.find((q) => q.levelId === l.id && q.zone.id === z.id)?.zone ?? z) }));

export function withPlaces(src: BimSources, q: Places): BimSources {
  let out = src;
  if (q.rooms?.length) out = { ...out, hvac: { ...out.hvac, levels: moveRooms(out.hvac.levels, q.rooms) } };
  if (q.outdoor?.length) out = { ...out, hvac: { ...out.hvac, levels: moveOutdoor(out.hvac.levels, q.outdoor) } };
  if (q.groundTank || q.sump) {
    const project = { ...src.plumbing.project, site: { ...src.plumbing.project.site, ...(q.groundTank ? { groundTank: q.groundTank } : {}), ...(q.sump ? { sump: q.sump } : {}) } };
    out = { ...out, plumbing: { project, design: designPlumbing(project) } };
  }
  return out;
}

const shifted = (q: Part, x: number, y: number): Part => (q.k === 'prism' ? { ...q, pts: q.pts.map(([a, b]): V2 => [a + x, b + y]) } : { ...q, a: [q.a[0] + x, q.a[1] + y, q.a[2]], b: [q.b[0] + x, q.b[1] + y, q.b[2]] });
/** Moves of up to `reach` metres, the shortest first. */
const moves = (reach: number, step: number): V2[] => {
  const n = Math.round(reach / step);
  const list: V2[] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (i || j) list.push([i * step, j * step]);
  return list.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
};

/** Room to walk round a part, m. */
const ROUND = 0.3;
const score = (list: readonly Clash[]): number => list.reduce((a, c) => a + (c.kind === 'hard' ? 10 : c.kind === 'access' ? 5 : 1), 0);

/** Better places for what clashes where it stands. Tanks and sumps that the user has placed stay. */
export function betterPlaces(src: BimSources, set: BimSettings, /** The pipes have stepped aside already: what they still meet moves. */ late = false): Places {
  let places: Places = {};
  let now = src;
  const look = (q: BimSources): { model: BimModel; clashes: Clash[]; s: number } => { const model = buildBimModel(q, { ...set, supports: false }, true); const clashes = findClashes(model, set); return { model, clashes, s: score(clashes) }; };
  let at = look(now);
  const big = at.model.elements.length > 4000;
  const hits = (own: ReadonlySet<BimElement>): boolean => at.clashes.some((c) => c.kind === 'hard' && own.has(c.a) !== own.has(c.b));
  /** Tries the nearest free places of a group of parts and keeps the best one. */
  const search = (own: readonly BimElement[], make: (d: V2) => Places, ok: (d: V2) => boolean, reach: number, /** Pipes that move with it. */ pipes: readonly BimElement[] = []): void => {
    const mine = new Set(own);
    if (!own.length || !hits(new Set([...own, ...pipes]))) return;
    // pipes of the building find their way again; everything else is in the way
    const nets = new Set(own.flatMap((e) => e.nets));
    const fixed = new PlacedParts(at.model.elements.filter((e) => !mine.has(e) && !((e.cat === 'pipe' || e.cat === 'pipe-fitting' || e.cat === 'valve') && e.nets.some((n) => nets.has(n)))), ROUND);
    const found: V2[] = [];
    for (const d of moves(reach, 0.5)) {
      if (found.some((f) => Math.hypot(f[0] - d[0], f[1] - d[1]) < 1.5) || !ok(d)) continue;
      if (fixed.count(own.map((e) => ({ ...e, nets: [], parts: e.parts.map((q) => shifted(q, d[0], d[1])) })), false, 1)) continue;
      found.push(d);
      if (found.length >= (big ? 2 : 6)) break;
    }
    let best: { q: Places; src: BimSources; r: typeof at } | null = null;
    for (const d of found) {
      const q = { ...places, ...make(d) };
      const s = withPlaces(src, q);
      const r = look(s);
      if (r.s < (best?.r.s ?? at.s)) best = { q, src: s, r };
      if (!r.s) break;
    }
    if (best) { places = best.q; now = best.src; at = best.r; }
  };

  // outdoor units, one after the other: outside the rooms, and away from the fixtures of rooms without air conditioning
  const k = mmPerPixel(src.hvac.project) / 1000;
  for (const l of src.hvac.levels) for (const z of l.zones) outdoorUnitsOf(z).forEach((u, index) => {
    const own = at.model.elements.filter((e) => e.id === `H-${z.id}-cu${index}` || e.id === `H-${z.id}-cu${index}-base`);
    if (!own.length) return;
    const b = boundsOf(own[0].parts);
    const box: V2[] = [[b[0], b[1]], [b[3], b[1]], [b[3], b[4]], [b[0], b[4]]];
    const rooms = at.model.rooms.filter((r) => r.levelId === own[0].levelId);
    const wet = at.model.elements.filter((e) => e.cat === 'fixture' && e.levelId === own[0].levelId).map((e) => boundsOf(e.parts));
    search(own, ([dx, dy]) => ({ outdoor: [...(places.outdoor ?? []), { levelId: l.id, zoneId: z.id, index, x: Math.round(u.x + dx / k), y: Math.round(u.y - dy / k) }] }), ([dx, dy]) =>
      !rooms.some((r) => box.some(([x, y]) => inside([x + dx, y + dy], r.pts))) && !wet.some((w) => b[0] + dx < w[3] + 0.6 && b[3] + dx > w[0] - 0.6 && b[1] + dy < w[4] + 0.6 && b[4] + dy > w[1] - 0.6), 12);
  });

  const site = src.plumbing.project.site;
  const tags = (list: readonly string[]): BimElement[] => at.model.elements.filter((e) => ['tank', 'pump', 'equipment', 'chamber'].includes(e.cat) && list.some((t) => e.id === `P-${t}` || e.id.startsWith(`P-${t}-`)));
  const plan = (key: 'groundTank' | 'sump') => ([dx, dy]: V2): Places => { const p = plantPoint(src.plumbing.project, key); return { [key]: { x: Math.round((p.x + dx) * 100) / 100, y: Math.round((p.y - dy) * 100) / 100 } }; };
  const sumps = src.plumbing.design.drainage.sumps;
  if (!site.sump && sumps.length) search(tags(sumps.map((q) => q.tag)), plan('sump'), () => true, 15, at.model.elements.filter((e) => sumps.some((q) => e.id.startsWith(`P-${q.tag}-`))));
  const plant = src.plumbing.design.plant.ground;
  if (!site.groundTank && plant && !plant.drawn) search(tags([plant.tank.tag, ...plant.blocks.map((q) => q.tag)]), plan('groundTank'), () => true, 20);

  // units at the ceiling or on the wall, and grilles, that hang where a sprinkler, a fixture or a drain is
  const still = (e: BimElement): boolean => e.disc !== 'HVAC' && (late || ['SPRINKLER', 'SANITARY', 'DRAINAGE', 'STORM', 'STANDPIPE'].includes(e.system) || (e.cat === 'pipe' && e.parts[0].k === 'rod' && Math.hypot(e.parts[0].a[0] - e.parts[0].b[0], e.parts[0].a[1] - e.parts[0].b[1]) < 0.01));
  const tried = new Set<string>();
  for (let turn = 0; turn < (big ? 4 : 12); turn++) {
    const jobs: { l: Levels[number]; z: Zone; part: HvacPart; e: BimElement }[] = [];
    for (const c of at.clashes) {
      const e = c.a.disc === 'HVAC' ? c.a : c.b;
      if (c.kind !== 'hard' || !still(e === c.a ? c.b : c.a) || !['unit', 'air-terminal'].includes(e.cat) || tried.has(e.id)) continue;
      for (const l of now.hvac.levels) for (const z of l.zones) {
        const unit = ['cassette', 'high-wall'].includes(z.systemType ?? '') ? numberAfter(e.id, `H-${z.id}-u`) : null;
        const grille = z.diffusers.find((d) => e.id === `H-${z.id}-t-${d.id}`);
        if (unit !== null) jobs.push({ l, z, part: { kind: 'unit', index: unit }, e }); else if (grille) jobs.push({ l, z, part: { kind: 'terminal', id: grille.id }, e });
      }
      if (jobs.length) break;
    }
    if (!jobs.length) break;
    const { l, z, part, e } = jobs[0];
    tried.add(e.id);
    const start = partPosition(z, part);
    if (!start) continue;
    const go = beginMove(z, src.hvac.project, l.zones, part);
    const others = new PlacedParts(at.model.elements.filter((q) => q !== e && q.disc !== 'HVAC' && still(q)), 0.05);
    let best: { q: Places; src: BimSources; r: typeof at } | null = null;
    let left = big ? 2 : 5;
    const seen = new Set<string>();
    for (const [dx, dy] of moves(1.5, 0.25)) {
      if (others.count([{ ...e, nets: [], parts: e.parts.map((q) => shifted(q, dx, dy)) }], false, 1)) continue;
      const r = go({ x: start.x + dx / k, y: start.y - dy / k });
      const spot = `${Math.round(r.at.x)},${Math.round(r.at.y)}`;
      if (r.problem || seen.has(spot)) continue;
      seen.add(spot);
      const q: Places = { ...places, rooms: [...(places.rooms ?? []).filter((v) => v.zone.id !== z.id || v.levelId !== l.id), { levelId: l.id, zone: r.zone }] };
      const s = withPlaces(src, q);
      const m = look(s);
      if (m.s < (best?.r.s ?? at.s)) best = { q, src: s, r: m };
      if (!m.s || !--left) break;
    }
    if (best) { places = best.q; now = best.src; at = best.r; }
  }
  return places;
}
/** Number at the end of an element id. */
const numberAfter = (id: string, prefix: string): number | null => { const n = id.startsWith(prefix) ? id.slice(prefix.length) : ''; return /^\d+$/.test(n) ? Number(n) : null; };
