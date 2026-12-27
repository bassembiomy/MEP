/** Building drainage: stacks and vents, storm water, garage drainage, sump pits and the outside chambers. */
import { FIXTURES, buildingDrainIn, demandGpm, minSlope, stackIn, tableSet, ventIn } from './codes';
import { inTheWay } from './clearStacks';
import { centroid, choiceOf, roomPoints } from './plantRoom';
import { drainRoots, levelLoads, rootDepth, shaftOf, shaftsOf } from './floors';
import { GPM, drainIdMm, drainVelocity, pumpSet } from './pipes';
import type { Chamber, DrainageDesign, FloorPipe, PlumbingProject, Point, RainLeader, Stack, Storey, SumpPit } from './plTypes';

/** Vertical leader running one third full (Dawson and Hunter), L/s. */
const leaderFlow = (sizeIn: number): number => 27.8 * (1 / 3) ** (5 / 3) * (drainIdMm(sizeIn) / 25.4) ** (8 / 3) * GPM;
const pipeFull = (sizeIn: number, slope: number): number => (drainVelocity(sizeIn, slope) * Math.PI * (drainIdMm(sizeIn) / 1000) ** 2 * 1000) / 4;
const SIZES = [2, 3, 4, 5, 6, 8, 10, 12, 15];

/** Smallest drain that carries the flow running half full, L/s. */
export const drainForFlow = (flow: number, slope: number, minIn: number): number => SIZES.find((d) => d >= minIn && pipeFull(d, slope) / 2 >= flow) ?? 15;

/** Outline of all plans, or a nominal 20 x 15 m building. */
export function buildingBox(p: PlumbingProject): { x0: number; y0: number; x1: number; y1: number } {
  const pts: Point[] = [...p.shafts, ...p.levels.flatMap((l) => l.fixtures)];
  for (const l of p.levels) if (l.underlay) pts.push({ x: l.underlay.bbox.minX, y: l.underlay.bbox.minY }, { x: l.underlay.bbox.maxX, y: l.underlay.bbox.maxY });
  if (pts.length < 2) return { x0: 0, y0: 0, x1: 20, y1: 15 };
  return { x0: Math.min(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), x1: Math.max(...pts.map((q) => q.x)), y1: Math.max(...pts.map((q) => q.y)) };
}
export const sewerPoint = (p: PlumbingProject): Point => {
  const b = buildingBox(p);
  return p.site.sewer ?? { x: b.x1 + 10, y: b.y1 + 6 };
};

/** Tank room, roof tank and sump pit: the place chosen by the user, or a default one. */
export function plantPoint(p: PlumbingProject, k: 'groundTank' | 'roofTank' | 'sump'): Point {
  if (k !== 'sump') {
    const c = choiceOf(p, k === 'groundTank' ? 'ground' : 'roof');
    if (c.outline) return c.tank ?? centroid(roomPoints(c));
  }
  const own = p.site[k];
  if (own) return own;
  const b = buildingBox(p);
  const first = p.shafts[0] ?? { x: b.x0 + 3, y: b.y0 + 3 };
  if (k === 'roofTank') return { x: Math.min(first.x + 4, b.x1), y: Math.min(first.y + 3, b.y1) };
  return k === 'groundTank' ? { x: Math.min(b.x0 + 5, (b.x0 + b.x1) / 2), y: Math.max(b.y1 - 6, (b.y0 + b.y1) / 2) } : { x: b.x1 - 2, y: b.y1 - 2 };
}

/** The pits stand side by side, the first one at the chosen place. */
export function sumpPoint(p: PlumbingProject, sumps: readonly Pick<SumpPit, 'width'>[], i: number): Point {
  const at = plantPoint(p, 'sump');
  return { x: Math.round((at.x - sumps.slice(0, i).reduce((a, q, k) => a + (q.width + sumps[k + 1].width) / 2 + 0.6, 0)) * 1000) / 1000, y: at.y };
}
/** Sand trap of the garage drains, and the oil interceptor behind it on the way to the sump. */
export function trapPoint(p: PlumbingProject): Point {
  const s = plantPoint(p, 'sump');
  return p.site.interceptor ?? { x: s.x - 5, y: s.y };
}
export function interceptorPoint(p: PlumbingProject, length: number): Point & { dir: 1 | -1 } {
  const t = trapPoint(p);
  const dir = plantPoint(p, 'sump').x >= t.x ? 1 : -1;
  return { x: Math.round((t.x + dir * (0.9 + length / 2)) * 1000) / 1000, y: t.y, dir };
}
export const outfallPoint = (p: PlumbingProject): Point => {
  const q = sewerPoint(p);
  return p.site.outfall ?? { x: q.x, y: q.y + 3 };
};
const RING = 0.6;
/** Roof drains of the plan, or drains spread over the roof, each with its leader at the nearest outside wall. */
export function rainLeaders(p: PlumbingProject, count: number): RainLeader[] {
  const roof = p.levels.filter((l) => l.use === 'roof');
  const placed: (Point & { id: string })[] = roof.flatMap((l) => l.fixtures.filter((f) => f.type === 'rd'));
  const b = buildingBox(p);
  const cols = Math.max(1, Math.ceil(count / 2));
  const drains = placed.length ? placed : Array.from({ length: count }, (_, i) => ({ id: `auto-rd-${i}`, x: b.x0 + ((b.x1 - b.x0) * ((i % cols) + 0.5)) / cols, y: i < cols ? b.y0 + (b.y1 - b.y0) * 0.2 : b.y1 - (b.y1 - b.y0) * 0.2 }));
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  return drains.map((q, i) => {
    const side = [q.x - b.x0, b.x1 - q.x, q.y - b.y0, b.y1 - q.y];
    const k = side.indexOf(Math.min(...side));
    const at = [{ x: b.x0 - 0.15, y: q.y }, { x: b.x1 + 0.15, y: q.y }, { x: q.x, y: b.y0 - 0.15 }, { x: q.x, y: b.y1 + 0.15 }][k];
    const own = p.site.leaders?.[q.id];
    return { id: q.id, tag: `RL-${i + 1}`, drain: { x: r(q.x), y: r(q.y) }, at: own ?? along(p, { x: r(at.x), y: r(at.y) }, k < 2) };
  });
}
/** An automatic leader slides along its wall past the fixtures that stand there. */
function along(p: PlumbingProject, at: Point, upright: boolean): Point {
  for (let d = 0; d <= 3; d += 0.1) for (const v of d ? [d, -d] : [0]) {
    const q = { x: Math.round((at.x + (upright ? 0 : v)) * 1000) / 1000, y: Math.round((at.y + (upright ? v : 0)) * 1000) / 1000 };
    if (!inTheWay(p, [q])) return q;
  }
  return at;
}
/** Storm drain round the building to the outfall: every leader takes the shorter way. Points run with the flow. */
export function stormDrain(p: PlumbingProject, leaders: readonly RainLeader[], flow: number): { a: Point; b: Point; sizeIn: number }[] {
  if (!leaders.length) return [];
  const o = buildingBox(p);
  const b = { x0: o.x0 - RING, y0: o.y0 - RING, x1: o.x1 + RING, y1: o.y1 + RING };
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  const L = 2 * (w + h);
  const at = (s0: number): Point => { const s = ((s0 % L) + L) % L; return s < w ? { x: b.x0 + s, y: b.y0 } : s < w + h ? { x: b.x1, y: b.y0 + s - w } : s < 2 * w + h ? { x: b.x1 - (s - w - h), y: b.y1 } : { x: b.x0, y: b.y1 - (s - 2 * w - h) }; };
  const foot = (q: Point): number => {
    const [x, y] = [Math.min(b.x1, Math.max(b.x0, q.x)), Math.min(b.y1, Math.max(b.y0, q.y))];
    return [[Math.abs(q.y - b.y0), x - b.x0], [Math.abs(q.x - b.x1), w + y - b.y0], [Math.abs(q.y - b.y1), w + h + b.x1 - x], [Math.abs(q.x - b.x0), 2 * w + h + b.y1 - y]].reduce((m, n) => (n[0] < m[0] ? n : m))[1];
  };
  const out: { a: Point; b: Point; sizeIn: number }[] = [];
  const r = (q: Point): Point => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 });
  const size = (n: number): number => SIZES.find((d) => d >= 4 && pipeFull(d, Math.max(1, p.settings.sewerSlope)) >= (flow * n) / leaders.length) ?? 15;
  const add = (a0: Point, b0: Point, n: number): void => { const [a, c] = [r(a0), r(b0)]; if (Math.hypot(a.x - c.x, a.y - c.y) > 0.01) out.push({ a, b: c, sizeIn: size(n) }); };
  const end = outfallPoint(p);
  const s0 = foot(end);
  const list = leaders.map((q) => { const s = foot(q.at); const d = (((s - s0) % L) + L) % L; add(q.at, at(s), 1); return d <= L / 2 ? { d, dir: 1 } : { d: L - d, dir: -1 }; });
  const corners = [0, w, w + h, 2 * w + h];
  for (const dir of [1, -1]) {
    const mine = list.filter((q) => q.dir === dir && q.d > 0.005).sort((m, n) => n.d - m.d);
    if (!mine.length) continue;
    const stops = [...new Set([...mine.map((q) => q.d), ...corners.map((c) => ((((c - s0) * dir) % L) + L) % L).filter((d) => d < mine[0].d && d > 0.005), 0])].sort((m, n) => n - m);
    for (let i = 1; i < stops.length; i++) add(at(s0 + dir * stops[i - 1]), at(s0 + dir * stops[i]), mine.filter((q) => q.d >= stops[i - 1] - 1e-6).length);
  }
  const m = at(s0);
  const flat = m.y === b.y0 || m.y === b.y1;
  const c = flat ? { x: m.x, y: end.y } : { x: end.x, y: m.y };
  add(m, c, leaders.length);
  add(c, end, leaders.length);
  return out;
}

/** Chambers along the side of the building that faces the sewer: one per shaft, no more than 15 m apart. */
export function autoChambers(p: PlumbingProject): Point[] {
  const b = buildingBox(p);
  const sewer = sewerPoint(p);
  const side = Math.abs(sewer.y - b.y0) < Math.abs(sewer.y - b.y1) ? b.y0 - 2 : b.y1 + 2;
  const xs = (p.shafts.length ? p.shafts.map((q) => q.x) : [(b.x0 + b.x1) / 2]).sort((m, n) => Math.abs(n - sewer.x) - Math.abs(m - sewer.x));
  const end = Math.min(Math.max(sewer.x, b.x0 - 2), b.x1 + 2);
  const line: number[] = [];
  for (const x of [...xs, end]) {
    if (line.length === 0) line.push(x);
    const last = line[line.length - 1];
    if (Math.abs(x - last) < 3 || (x - last) * (end - line[0]) < 0) continue;
    const n = Math.ceil(Math.abs(x - last) / 15);
    for (let i = 1; i <= n; i++) line.push(last + ((x - last) * i) / n);
  }
  return line.map((x) => ({ x: Math.round(x * 100) / 100, y: side }));
}

/** The chambers of the user, or the automatic ones with stable ids. */
export const chamberPoints = (p: PlumbingProject): (Point & { id: string })[] =>
  p.site.chambers.length ? p.site.chambers : autoChambers(p).map((q, i) => ({ ...q, id: `auto-${i}` }));

/** Insert a chamber where it lengthens the run least. */
export function insertChamber(p: PlumbingProject, q: Point & { id: string }): (Point & { id: string })[] {
  const run = chamberPoints(p);
  const ends = [...run, sewerPoint(p)];
  const d = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
  let at = 0;
  let best = d(q, ends[0]);
  for (let i = 1; i < ends.length; i++) {
    const more = d(ends[i - 1], q) + d(q, ends[i]) - d(ends[i - 1], ends[i]);
    if (more < best) [best, at] = [more, i];
  }
  return [...run.slice(0, at), q, ...run.slice(at)];
}

const chamberSize = (depth: number): string => (depth <= 0.9 ? '600 x 600' : depth <= 1.2 ? '800 x 800' : depth <= 1.8 ? '1000 x 1000' : 'Ø1200 MANHOLE');

function sump(tag: string, kind: SumpPit['kind'], inflow: number, floorZ: number, siteZ: number, minIn: number, inlet = 0): SumpPit {
  const inletDepth = Math.max(kind === 'garage' ? 0.9 : 0.8, Math.ceil(inlet * 20) / 20);
  const q = Math.max(1.25 * inflow, minIn === 2 ? 21 * GPM : 46 * GPM);
  // one pump, at most 10 starts an hour, and no less than three minutes of inflow
  const effectiveL = Math.max((3600 * q) / (4 * 10), inflow * 180);
  const width = Math.max(1.2, Math.ceil(Math.sqrt(effectiveL / 1000 / 0.8) * 10) / 10);
  const eff = effectiveL / 1000 / (width * width);
  const depth = Math.ceil((inletDepth + 0.15 + eff + 0.4) * 20) / 20;
  // discharge between 0.9 and 2.4 m/s
  const size = [2, 2.5, 3, 4, 6, 8].find((d) => d >= minIn && q / 1000 / ((Math.PI * (d * 0.0254) ** 2) / 4) <= 2.4) ?? 8;
  const v = q / 1000 / ((Math.PI * (size * 0.0254) ** 2) / 4);
  const lift = siteZ - 0.5 - (floorZ - depth + 0.4);
  const d = size * 0.0254;
  const friction = ((10.67 * (q / 1000) ** 1.852) / (130 ** 1.852 * d ** 4.8704)) * (lift + 20) * 1.3;
  return { tag, kind, inflow, effectiveL, length: width, width, depth, inletDepth, pumps: pumpSet(`${tag}-P`, kind === 'garage' ? 'Garage drainage' : 'Sewage ejector', q, lift + friction + 1, { duty: 1 }), dischargeIn: size, dischargeVelocity: v, floorZ };
}

/** Drains of the lowest floor to the sewage sump: 1 % fall from the low end of each tree. */
export const SUMP_SLOPE = 1;
function lowestInlet(p: PlumbingProject, pipes: readonly FloorPipe[], sumps: readonly SumpPit[]): number {
  if (!p.shafts.length) return 0;
  const at = sumpPoint(p, [...sumps, { width: 1.5 }], sumps.length);
  return Math.max(0, ...drainRoots(pipes).map((q) => rootDepth(q.pipes) + 0.1 + ((Math.abs(q.at.x - at.x) + Math.abs(q.at.y - at.y) + 2) * SUMP_SLOPE) / 100));
}

export function designDrainage(p: PlumbingProject, storeys: Storey[], pipes: Record<string, FloorPipe[]> = {}): DrainageDesign {
  const s = p.settings;
  const set = tableSet(p.code, s);
  const levelOf = new Map(p.levels.map((l) => [l.id, l]));
  const loads = new Map(p.levels.map((l) => [l.id, levelLoads(p, l)]));
  const above = storeys.filter((q) => !q.below);
  const below = storeys.filter((q) => q.below);
  const top = storeys.length ? storeys[storeys.length - 1].z + (storeys[storeys.length - 1].use === 'roof' ? 0 : storeys[storeys.length - 1].ftf) + 2 : 0;

  const stacks: Stack[] = [];
  const kinds: Stack['kind'][] = s.drainage === 'two-pipe' ? ['soil', 'waste'] : ['combined'];
  for (const shaft of shaftsOf(p)) {
    for (const kind of kinds) {
      const list = above
        .map((st) => {
          const l = loads.get(st.levelId)!.get(shaft.id)!;
          return { storey: st.index, units: kind === 'soil' ? l.soilDfu : kind === 'waste' ? l.dfu - l.soilDfu : l.dfu, wc: l.hasWc && kind !== 'waste', trap: Math.max(...[...l.types].filter((t) => kind === 'combined' || FIXTURES[t].soil === (kind === 'soil')).map((t) => FIXTURES[t].trapIn), 0) };
        })
        .filter((q) => q.units > 0);
      if (list.length === 0) continue;
      const units = list.reduce((a, q) => a + q.units, 0);
      const min = Math.max(list.some((q) => q.wc) ? 4 : 2, ...list.map((q) => q.trap));
      const sizeIn = stackIn(units, Math.max(...list.map((q) => q.units)), list.length, min, set) ?? 12;
      const height = top - storeys[list[0].storey].z;
      stacks.push({
        tag: `${kind === 'soil' ? 'SS' : kind === 'waste' ? 'WS' : 'SWS'}-${shaft.tag.replace(/^\D+/, '') || shaft.tag}`, kind, shaftTag: shaft.tag, loads: list.map(({ storey, units: u }) => ({ storey, units: u })), units, sizeIn,
        ventIn: ventIn(sizeIn, units, height, set) ?? sizeIn, height, baseIn: buildingDrainIn(units, Math.max(s.sewerSlope, minSlope(sizeIn, set)), sizeIn, set) ?? 15
      });
    }
  }

  // ── storm water ──
  const roofs = storeys.filter((q) => q.use === 'roof');
  const roofArea = roofs.reduce((a, q) => a + levelOf.get(q.levelId)!.areaM2, 0);
  let storm: DrainageDesign['storm'] = null;
  if (roofArea > 0 && s.rainfall > 0) {
    const flow = (roofArea * s.rainfall) / 3600;
    const placed = roofs.reduce((a, q) => a + levelOf.get(q.levelId)!.fixtures.filter((f) => f.type === 'rd').length, 0);
    const drains = placed || Math.max(2, Math.ceil(roofArea / s.roofDrainArea));
    storm = { areaM2: roofArea, flow, drains, leaders: drains, leaderIn: SIZES.find((d) => d >= 3 && leaderFlow(d) >= flow / drains) ?? 15, horizontalIn: SIZES.find((d) => d >= 4 && pipeFull(d, Math.max(1, s.sewerSlope)) >= flow) ?? 15 };
  }

  // ── garage and basements ──
  const garages = storeys.filter((q) => q.use === 'garage');
  const garageArea = garages.reduce((a, q) => a + levelOf.get(q.levelId)!.areaM2, 0);
  const sumps: SumpPit[] = [];
  let garage: DrainageDesign['garage'] = null;
  let interceptor: DrainageDesign['interceptor'] = null;
  const lowest = storeys[0]?.z ?? 0;
  if (garageArea > 0) {
    const placed = garages.reduce((a, q) => a + levelOf.get(q.levelId)!.fixtures.filter((f) => f.type === 'gd').length, 0);
    const flow = s.garageFlow + (s.rampArea * s.rainfall) / 3600;
    garage = { areaM2: garageArea, drains: placed || garages.reduce((a, q) => a + Math.max(1, Math.ceil(levelOf.get(q.levelId)!.areaM2 / s.garageDrainArea)), 0), flow };
    // IPC 1003.4: 6 ft3 for the first 100 ft2 and 1 ft3 for each further 100 ft2; UPC 1017: 6 ft3 and 1 ft3 for each vehicle above three (30 m2 each)
    const ft3 = set === 'IPC' ? 6 + Math.max(0, garageArea * 10.7639 - 100) / 100 : 6 + Math.max(0, garageArea / 30 - 3);
    // never less than one minute of the design flow
    const volumeM3 = Math.ceil(Math.max(ft3 * 0.0283168, (flow * 60) / 1000) * 10) / 10;
    const width = Math.max(0.8, Math.ceil(Math.cbrt(volumeM3 / 2.5) * 10) / 10);
    interceptor = { tag: 'OI-1', volumeM3, width, depth: 1.2, length: Math.max(1.2, Math.ceil((volumeM3 / width / 1.2) * 10) / 10), sandTrap: '600 x 600 x 900' };
    if (garages.some((q) => q.below)) sumps.push(sump('SP-1', 'garage', flow, lowest, s.siteLevel, 2));
  }
  const lowUnits = below.reduce((a, q) => a + [...loads.get(q.levelId)!.values()].reduce((b, l) => b + l.dfu, 0), 0);
  if (lowUnits > 0) {
    const wc = below.some((q) => [...loads.get(q.levelId)!.values()].some((l) => l.hasWc));
    sumps.push(sump('SE-1', 'sewage', demandGpm(lowUnits, false) * GPM, lowest, s.siteLevel, wc ? 3 : 2, lowestInlet(p, pipes[p.levels[0].id] ?? [], sumps)));
  }

  // ── chambers ──
  const shafts = shaftsOf(p);
  const run = p.site.chambers.length ? p.site.chambers : autoChambers(p);
  const sewer = sewerPoint(p);
  const near = (q: Point): number => run.reduce((b, c, i) => (Math.hypot(c.x - q.x, c.y - q.y) < Math.hypot(run[b].x - q.x, run[b].y - q.y) ? i : b), 0);
  const entry = run.map(() => 0);
  for (const st of stacks) entry[p.shafts.length ? near(shafts.find((q) => q.tag === st.shaftTag)!) : 0] += st.units;
  // a pumped discharge counts as 2 units for each gpm (IPC 709.3)
  for (const q of sumps) entry[p.shafts.length ? near(plantPoint(p, 'sump')) : 0] += (2 * q.pumps.flowEach) / GPM;
  const chambers: Chamber[] = [];
  let units = 0;
  let invert = s.siteLevel - 0.6;
  let sizeMin = Math.max(4, ...stacks.map((q) => q.baseIn));
  run.forEach((c, i) => {
    units += entry[i];
    if (i === 0 && stacks.length) {
      // the farthest stack leaves the building about 0.4 m below the ground floor
      const far = p.shafts.length ? Math.min(...shafts.map((q) => Math.hypot(q.x - c.x, q.y - c.y))) : 5;
      invert = Math.min(invert, -0.4 - (far * s.sewerSlope) / 100);
      // and low enough for the longest branch under the ground floor
      const floor = above.length ? pipes[above[0].levelId] ?? [] : [];
      for (const q of p.shafts.length ? drainRoots(floor) : []) {
        const e = run[near(shaftOf({ ...q.at, shaftId: q.shaftId }, shafts))];
        const way = Math.abs(e.x - q.at.x) + Math.abs(e.y - q.at.y) + 2;
        invert = Math.min(invert, Math.round((-rootDepth(q.pipes) - 0.15 - (way * s.sewerSlope) / 100) * 1000) / 1000);
      }
    }
    const to = run[i + 1] ?? sewer;
    const length = Math.hypot(to.x - c.x, to.y - c.y);
    const slope = Math.max(s.sewerSlope, minSlope(sizeMin, set));
    sizeMin = buildingDrainIn(units, slope, sizeMin, set) ?? 15;
    const depth = s.siteLevel - invert;
    const end = invert - (length * slope) / 100;
    chambers.push({ x: c.x, y: c.y, tag: `IC-${i + 1}`, ground: s.siteLevel, invert, depth, size: chamberSize(depth), units, next: { length, sizeIn: sizeMin, slope, velocity: drainVelocity(sizeMin, slope), invertEnd: end } });
    // 20 mm fall through the next chamber
    invert = end - 0.02;
  });
  return { stacks, totalUnits: storeys.reduce((a, q) => a + [...loads.get(q.levelId)!.values()].reduce((b, l) => b + l.dfu, 0), 0), storm, garage, interceptor, sumps, chambers };
}
