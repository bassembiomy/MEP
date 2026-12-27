/** Free places for equipment that stands in the way of other services: the water tank with its pumps, the sump and the outdoor units. */
import type { BimSettings, BimSources } from './bimLevels';
import { type BimElement, type BimModel, type Part, type V2, boundsOf } from './bimTypes';
import { buildBimModel, placer } from './buildModel';
import { type HeadJob, headJob, settled, stepsAside, withHeadsMoved, withStandpipeMoved } from './moveHeads';
import { type Clash, PlacedParts, findClashes } from './clash';
import { inside } from './routeTree';
import { mmPerPixel } from '../hvacDrawing/components';
import { outdoorUnitsOf } from '../hvacDrawing/tags';
import { inTheWay } from '../plumbing/clearStacks';
import { buildingBox, plantPoint } from '../plumbing/drainage';
import { designChilledWater } from '../chilledWater/chwDesign';
import { designPlumbing } from '../plumbing/design';
import type { Zone } from '../../store/projectStore';
import { type HvacPart, beginMove, partPosition } from '../hvacEdit/moveParts';
import { blockedHeads } from './spray';
import type { Point } from '../plumbing/plTypes';

export interface OutdoorPlace { levelId: string; zoneId: string; index: number; x: number; y: number }
export interface Places { /** Chilled water riser, on the HVAC plan. */ chwRiser?: Point; /** The fire project with sprinklers moved. */ fire?: BimSources['fire']; /** On the plumbing plan, m. */ groundTank?: Point; sump?: Point; /** Rain leaders by roof drain. */ leaders?: Record<string, Point>; /** On the HVAC plan. */ outdoor?: OutdoorPlace[]; /** Rooms in which a unit or grille moved, with their ducts. */ rooms?: { levelId: string; zone: Zone }[] }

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
  let out = q.fire ? { ...src, fire: q.fire } : src;
  if (q.chwRiser) out = { ...out, hvac: { ...out.hvac, project: { ...out.hvac.project, chilledWater: { ...out.hvac.project.chilledWater, riser: q.chwRiser } } } };
  if (q.rooms?.length) out = { ...out, hvac: { ...out.hvac, levels: moveRooms(out.hvac.levels, q.rooms) } };
  if (q.outdoor?.length) out = { ...out, hvac: { ...out.hvac, levels: moveOutdoor(out.hvac.levels, q.outdoor) } };
  if (q.groundTank || q.sump || q.leaders) {
    const project = { ...src.plumbing.project, site: { ...src.plumbing.project.site, ...(q.groundTank ? { groundTank: q.groundTank } : {}), ...(q.sump ? { sump: q.sump } : {}), ...(q.leaders ? { leaders: { ...src.plumbing.project.site.leaders, ...q.leaders } } : {}) } };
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

/** Places for the chilled water riser outside the walls, the nearest to the automatic one first. */
function chwRiserPlaces(levels: Levels, project: BimSources['hvac']['project']): Point[] {
  const now = designChilledWater(levels, project)?.riser;
  const all = levels.flatMap((l) => l.zones.flatMap((z) => Array.from({ length: z.points.length / 2 }, (_, i) => ({ x: z.points[2 * i], y: z.points[2 * i + 1] }))));
  if (!now || !all.length) return [];
  const m = 1000 / mmPerPixel(project);
  const [x0, x1, y0, y1] = [Math.min(...all.map((q) => q.x)), Math.max(...all.map((q) => q.x)), Math.min(...all.map((q) => q.y)), Math.max(...all.map((q) => q.y))];
  const o = Math.max(0.3 * m, now.x < x0 ? x0 - now.x : now.x - x1);
  const list: Point[] = [0.3, 0.6].map((d) => ({ x: now.x + (now.x < x0 ? -d : d) * m, y: now.y }));
  for (const d of [-0.6, 0.6, -1.2, 1.2, -2, 2, -3, 3]) if (now.y + d * m > y0 && now.y + d * m < y1) list.push({ x: now.x, y: now.y + d * m });
  for (const t of [0.5, 0.25, 0.75]) list.push({ x: now.x < x0 ? x1 + o : x0 - o, y: y0 + t * (y1 - y0) }, { x: x0 + t * (x1 - x0), y: y0 - o }, { x: x0 + t * (x1 - x0), y: y1 + o });
  return list.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
}

/** Places for a rain leader: along its wall, then the other walls straight from the drain. */
function leaderPlaces(p: BimSources['plumbing']['project'], q: { drain: Point; at: Point }): Point[] {
  const b = buildingBox(p);
  const o = 0.15;
  const list: Point[] = [];
  for (const [x, y] of [[b.x0 - o, null], [b.x1 + o, null], [null, b.y0 - o], [null, b.y1 + o]] as const) {
    for (const d of [0, -0.3, 0.3, -0.6, 0.6, -1, 1, -1.5, 1.5, -2.5, 2.5]) {
      const t = { x: x ?? q.drain.x + d, y: y ?? q.drain.y + d };
      if (t.x < b.x0 - o || t.x > b.x1 + o || t.y < b.y0 - o || t.y > b.y1 + o || Math.hypot(t.x - q.at.x, t.y - q.at.y) < 0.05) continue;
      if (!inTheWay(p, [t])) list.push({ x: Math.round(t.x * 1000) / 1000, y: Math.round(t.y * 1000) / 1000 });
    }
  }
  return list.sort((a, c) => Math.hypot(a.x - q.at.x, a.y - q.at.y) - Math.hypot(c.x - q.at.x, c.y - q.at.y));
}

/** Room to walk round a part, m. */
const ROUND = 0.3;
const score = (list: readonly Clash[]): number => list.reduce((a, c) => a + (c.kind === 'hard' ? 10 : c.kind === 'access' ? 5 : 1), 0);

/** Better places for what clashes where it stands. Tanks and sumps that the user has placed stay. */
export function betterPlaces(src: BimSources, set: BimSettings, /** The pipes have stepped aside already: what they still meet moves. */ late = false): Places {
  let places: Places = {};
  let now = src;
  let quick = true;
  const look = (q: BimSources): { model: BimModel; clashes: Clash[]; s: number } => { const model = buildBimModel(q, { ...set, supports: false }, quick); const clashes = findClashes(model, set); return { model, clashes, s: score(clashes) }; };
  let at = look(now);
  const big = at.model.elements.length > 4000;
  // what is left after the pipes stepped aside shows only in the model with all ways looked for
  if (late && !big) { quick = false; at = look(now); }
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
      const ids = new Set(own.map((e) => e.id));
      if (!r.s || (r.s <= at.s - 10 && !r.clashes.some((c) => c.kind === 'hard' && (ids.has(c.a.id) || ids.has(c.b.id))))) break;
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
  if (!site.groundTank && plant && !plant.drawn) search(tags([plant.tank.tag, ...plant.blocks.map((q) => q.tag)]), plan('groundTank'), () => true, 20, at.model.elements.filter((e) => e.id.startsWith('P-suction-ground')));

  // units at the ceiling or on the wall, and grilles, that hang where a sprinkler, a fixture or a drain is
  const plantPart = (e: BimElement): boolean => e.id.startsWith('H-chp-');
  const still = (e: BimElement): boolean => plantPart(e) || e.disc !== 'HVAC' && (late || ['SPRINKLER', 'SANITARY', 'DRAINAGE', 'STORM', 'STANDPIPE'].includes(e.system) || (e.cat === 'pipe' && e.parts[0].k === 'rod' && Math.hypot(e.parts[0].a[0] - e.parts[0].b[0], e.parts[0].a[1] - e.parts[0].b[1]) < 0.01));
  const tried = new Set<string>();
  for (let turn = 0; turn < (big ? 4 : 12); turn++) {
    const jobs: { l: Levels[number]; z: Zone; part: HvacPart; e: BimElement }[] = [];
    for (const c of at.clashes) {
      const e = c.a.disc === 'HVAC' && !plantPart(c.a) ? c.a : c.b;
      if (c.kind !== 'hard' || !still(e === c.a ? c.b : c.a) || !['unit', 'air-terminal', ...(late && !big ? ['duct', 'duct-fitting', 'flex-duct', 'damper'] : [])].includes(e.cat)) continue;
      for (const l of now.hvac.levels) for (const z of l.zones) {
        const unit = numberAfter(e.id, `H-${z.id}-u`);
        const grille = z.diffusers.find((d) => e.id === `H-${z.id}-t-${d.id}`);
        if (late && !big && e.id.startsWith(`H-${z.id}-`) && unit === null && !grille) {
          // a duct follows its unit and its diffusers: those nearest to the clash move
          const [cx, cy] = middle(e);
          const near = at.model.elements.filter((q) => q.id.startsWith(`H-${z.id}-u`) ? numberAfter(q.id, `H-${z.id}-u`) !== null : q.id.startsWith(`H-${z.id}-t-`) && q.cat === 'air-terminal')
            .filter((q) => !tried.has(q.id)).sort((p, q) => Math.hypot(middle(p)[0] - cx, middle(p)[1] - cy) - Math.hypot(middle(q)[0] - cx, middle(q)[1] - cy)).slice(0, 6);
          for (const q of near) {
            const own = numberAfter(q.id, `H-${z.id}-u`);
            const d = z.diffusers.find((w) => q.id === `H-${z.id}-t-${w.id}`);
            if (own !== null) jobs.push({ l, z, part: { kind: 'unit', index: own }, e: q }); else if (d) jobs.push({ l, z, part: { kind: 'terminal', id: d.id }, e: q });
          }
          continue;
        }
        if (tried.has(e.id)) continue;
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
    const others = new PlacedParts(at.model.elements.filter((q) => q !== e && (q.disc !== 'HVAC' || plantPart(q)) && still(q)), 0.05);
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
      // free of hard clashes here and none new elsewhere: no need to look farther
      if ((m.s <= at.s - 10 && !m.clashes.some((c) => c.kind === 'hard' && (c.a.id === e.id || c.b.id === e.id))) || !--left) break;
    }
    if (best) { places = best.q; now = best.src; at = best.r; }
  }

  // the automatic chilled water riser, along the outside walls
  const chilled = (c: Clash): boolean => c.kind === 'hard' && [c.a, c.b].some((e) => e.id.startsWith('H-chp-') && e.system === 'CHILLED-WATER' && e.props?.Tag === 'CHW riser');
  if (late && !src.hvac.project.chilledWater?.riser && at.clashes.some(chilled)) {
    const plain = (q: BimSources): number => { const v = { ...set, offsets: {}, routes: undefined, supports: false }; return score(findClashes(buildBimModel(q, v), v)); };
    let least = plain(now);
    let found: Places | null = null;
    for (const riser of chwRiserPlaces(src.hvac.levels, src.hvac.project).slice(0, big ? 2 : 12)) {
      const q = { ...places, chwRiser: riser };
      const s = plain(withPlaces(src, q));
      if (s < least) [least, found] = [s, q];
      if (!s) break;
    }
    if (found) { places = found; now = withPlaces(src, found); at = look(now); }
  }

  // rain leaders that the user has not placed: along the outside walls, each way round
  for (const q of src.plumbing.design.leaders) {
    if (src.plumbing.project.site.leaders?.[q.id]) continue;
    const own = new Set(at.model.elements.filter((e) => e.id.startsWith(`P-${q.tag}-`)));
    if (!hits(own)) continue;
    let best: { q: Places; src: BimSources; r: typeof at } | null = null;
    for (const to of leaderPlaces(src.plumbing.project, q).slice(0, big ? 3 : 14)) {
      const t: Places = { ...places, leaders: { ...places.leaders, [q.id]: to } };
      const s = withPlaces(src, t);
      const m = look(s);
      if (m.s < (best?.r.s ?? at.s)) best = { q: t, src: s, r: m };
      if (![...m.clashes].some((c) => c.kind === 'hard' && [c.a, c.b].some((e) => e.id.startsWith(`P-${q.tag}-`)))) break;
    }
    if (best) { places = best.q; now = best.src; at = best.r; }
  }

  // standpipes, to another place in their stair
  for (const tag of new Set(now.fire.levels.flatMap((l) => l.stairAreas.map((s) => s.tag)))) {
    const own = at.model.elements.filter((e) => e.id.startsWith(`F-sp-${tag}-`) || e.id.startsWith(`F-hv-${tag}-`));
    if (!hits(new Set(own))) continue;
    const solid = new PlacedParts(at.model.elements.filter((e) => e.disc !== 'FIRE'), 0.03);
    let left = big ? 2 : 6;
    for (const [dx, dy] of moves(2, 0.25)) {
      if (solid.count(own.map((e) => ({ ...e, nets: [], parts: e.parts.map((w) => shifted(w, dx, dy)) })), false, 1)) continue;
      const fire = withStandpipeMoved(now.fire, tag, dx, -dy);
      if (!fire) continue;
      const t: Places = { ...places, fire };
      const s = withPlaces(src, t);
      const m = look(s);
      if (m.s < at.s) { places = t; now = s; at = m; break; }
      if (!--left) break;
    }
  }

  // sprinklers, along their branch line or with it
  const stuck = new Set<string>();
  for (let turn = 0; turn < (big ? 4 : 16); turn++) {
    const place = placer(now, set.shift);
    let job: HeadJob | null = null;
    for (const c of at.clashes) {
      const q: HeadJob | null = c.kind === 'hard' ? headJob(now.fire, c, at.model.elements, at.model.levels, (id) => place.fire(id).at, late) : null;
      if (q && !stuck.has(q.key)) { job = q; break; }
    }
    if (!job) break;
    stuck.add(job.key);
    let left = big ? 2 : 5;
    for (const t of job.tries) {
      const project = withHeadsMoved(now.fire, job.levelId, job.roomId, t.to);
      if (!project) continue;
      const q: Places = { ...places, fire: project };
      const s = withPlaces(src, q);
      const m = look(s);
      // a water pipe at the new place goes round it when the pipes look for their ways again
      const count = (l: readonly Clash[]): number => (late && t.pipes ? score(l.filter((c) => !((c.a.disc === 'FIRE' && stepsAside(c.b)) || (c.b.disc === 'FIRE' && stepsAside(c.a))))) : score(l));
      if (count(m.clashes) < count(at.clashes)) { places = q; now = s; at = m; break; }
      if (!--left) break;
    }
  }
  // then those with a duct in their spray
  let blocked = big ? [] : blockedHeads(at.model);
  const seen = new Set<string>();
  for (let turn = 0; turn < 8 && blocked.length; turn++) {
    const place = placer(now, set.shift);
    let job: HeadJob | null = null;
    for (const q of blocked) {
      const j = headJob(now.fire, { a: q.head, b: q.by } as Clash, at.model.elements, at.model.levels, (id) => place.fire(id).at, late);
      if (j && !seen.has(j.key)) { job = j; break; }
    }
    if (!job) break;
    seen.add(job.key);
    let left = 2;
    for (const t of job.tries.filter((q) => !q.dry && !q.pipes)) {
      const project = withHeadsMoved(now.fire, job.levelId, job.roomId, t.to);
      if (!project) continue;
      const q: Places = { ...places, fire: project };
      const s = withPlaces(src, q);
      const m = look(s);
      const rest = blockedHeads(m.model);
      if (rest.length < blocked.length && m.s <= at.s) { places = q; now = s; at = m; blocked = rest; break; }
      if (!--left) break;
    }
  }
  if (places.fire) places = { ...places, fire: settled(places.fire) };
  return places;
}
const middle = (e: BimElement): V2 => { const b = boundsOf(e.parts); return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2]; };
/** Number at the end of an element id. */
const numberAfter = (id: string, prefix: string): number | null => { const n = id.startsWith(prefix) ? id.slice(prefix.length) : ''; return /^\d+$/.test(n) ? Number(n) : null; };
