/** Clears clashes on its own where a site engineer would: small pressure pipes step over or under, and the order of the layers changes. */
import type { BimSettings, BimSources, PipeOffset } from './bimLevels';
import { type Band, type BimElement, type BimModel, type SystemId, type V3, boundsOf, dist3 } from './bimTypes';
import { buildBimModel } from './buildModel';
import { type Clash, findClashes, groupClashes } from './clash';
import { type Places, betterPlaces, withPlaces } from './places';
import { riserPlaces } from '../hvacCondensate';
import { elbowCentreToEnd, pipeIdOf } from './pipeFamilies';

const MOVABLE: SystemId[] = ['REFRIGERANT', 'COLD-WATER', 'HOT-WATER', 'SPRINKLER', 'AGENT', 'STANDPIPE', 'CHILLED-WATER'];
const PRIORITY: Partial<Record<SystemId, number>> = { REFRIGERANT: 0, 'HOT-WATER': 1, 'COLD-WATER': 1, AGENT: 2, SPRINKLER: 3, STANDPIPE: 4, 'CHILLED-WATER': 4 };
const upright = (e: BimElement): boolean => e.cat === 'pipe' && e.parts[0].k === 'rod' && Math.hypot(e.parts[0].a[0] - e.parts[0].b[0], e.parts[0].a[1] - e.parts[0].b[1]) < 0.01;
const flat = (e: BimElement): boolean => e.cat === 'pipe' && e.parts[0].k === 'rod' && Math.abs(e.parts[0].a[2] - e.parts[0].b[2]) < 0.01;

interface Way { id: string; offset: PipeOffset; /** The step that this one replaces. */ drop?: PipeOffset }
/** The ways to pass the other part: under it, over it, and beside it. */
const ways = (c: Clash, m: BimModel, clearance: number, offsets: BimSettings['offsets']): Way[] => {
  const pair = [c.a, c.b].filter((e) => MOVABLE.includes(e.system) && (flat(e) || upright(e))).sort((p, q) => PRIORITY[p.system]! - PRIORITY[q.system]! || (p.parts[0] as { r: number }).r - (q.parts[0] as { r: number }).r);
  return pair.flatMap((me) => waysOf(me, me === c.a ? c.b : c.a, c, m, clearance, offsets));
};
function waysOf(me: BimElement, other: BimElement, c: Clash, m: BimModel, clearance: number, offsets: BimSettings['offsets']): Way[] {
  const id = pipeIdOf(me.id);
  const same = m.elements.filter((e) => e.cat === 'pipe' && pipeIdOf(e.id) === id);
  const rods = same.map((e) => e.parts[0] as { a: V3; b: V3; r: number });
  const r = rods[0].r;
  // the whole pipe before its fittings were cut out starts at the first end
  const line = me.parts[0] as { a: V3; b: V3 };
  const L = dist3(line.a, line.b);
  // a pipe with steps: only the pieces on its own line take another one
  const piece = Number(/~(\d+)/.exec(me.id)?.[1] ?? 0);
  const start = same.length > 1 ? same.find((e) => /~0$/.test(e.id)) : me;
  if (piece % 4) {
    // the step itself meets something: another size or side of it
    const list = [...(offsets[id] ?? [])].sort((p, q) => p.from - q.from);
    const old = list[Math.floor(piece / 4)];
    if (!old) return [];
    const { dz, side, xy, ...span } = old;
    const v = Math.abs(side ?? 0) || Math.abs(dz) || Math.hypot(...(xy ?? [0, 0]));
    const sizes = [v, v + 0.1, Math.max(0.08, v - 0.1), v + 0.2].filter((q) => q < 0.6);
    const zone = m.zones.find((q) => q.soffit > line.a[2] && line.a[2] > q.soffit - 6);
    const fits = (z: number): boolean => { const h = line.a[2] - dz + z; return !zone || (h + r + (me.ins ?? 0) < zone.soffit - 0.01 && (zone.ceiling === null || h - r - (me.ins ?? 0) > zone.ceiling + 0.02)); };
    return sizes.flatMap((q) => [1, -1].flatMap((k): PipeOffset[] => (xy ? [{ ...span, dz: 0, xy: [k * q, 0] }, { ...span, dz: 0, xy: [0, k * q] }] : [{ ...span, dz: 0, side: k * q }, ...(fits(k * q) ? [{ ...span, dz: k * q }] : [])])))
      .map((offset) => ({ id, offset, drop: old })).filter((w) => JSON.stringify(w.offset) !== JSON.stringify(old));
  }
  if (!start || L < 0.3) return [];
  const d: V3 = [(line.b[0] - line.a[0]) / L, (line.b[1] - line.a[1]) / L, (line.b[2] - line.a[2]) / L];
  const own = Number(me.props?.['Cut start m'] ?? 0);
  // from the start of the whole pipe to the start of this piece
  const cut = Number(start.props?.['Cut start m'] ?? 0) + dist3((start.parts[0] as { a: V3 }).a, line.a);
  const ins = me.ins ?? 0;
  // only the solids of the other part near the clash count
  const near = other.parts.filter((p) => { const b = boundsOf([p], 0.3); return [0, 1, 2].every((k) => c.at[k] >= b[k] && c.at[k] <= b[k + 3]); });
  const b = boundsOf(near.length ? near : other.parts, (other.ins ?? 0) + clearance + ins + r);
  const reachOf = [0, 1, 2].map((k) => (!upright(me) && k === 2 ? [-Infinity, Infinity] : Math.abs(d[k]) < 1e-6 ? [-Infinity, Infinity] : [(b[k] - line.a[k]) / d[k], (b[k + 3] - line.a[k]) / d[k]].sort((p, q) => p - q)));
  const [s, t] = [Math.max(...reachOf.map((q) => q[0])), Math.min(...reachOf.map((q) => q[1]))];
  if (!(t > s) || t - s > 4) return [];
  const od = 2 * r;
  const bend = elbowCentreToEnd('steel', Math.max(0.5, od * 34), od) * 0.5 + r;
  const span = { from: Math.round((cut + s - bend) * 1000) / 1000, to: Math.round((cut + t + bend) * 1000) / 1000 };
  if (span.from < cut - own + 0.02 || span.to > cut + L + Number(me.props?.['Cut end m'] ?? 0) - 0.02) return [];
  if (upright(me)) {
    const [x, y] = line.a;
    return ([[b[0] - x - 0.005, 0], [b[3] - x + 0.005, 0], [0, b[1] - y - 0.005], [0, b[4] - y + 0.005]] as [number, number][]).filter((q) => Math.hypot(...q) < 0.4).map((q) => ({ id, offset: { ...span, dz: 0, xy: q.map((v) => Math.round(v * 1000) / 1000) as [number, number] } })).sort((p, q) => size(p.offset) - size(q.offset));
  }
  const z = line.a[2];
  // beside it: how far the other part reaches on each side of the pipe
  const reach = [[b[0], b[1]], [b[0], b[4]], [b[3], b[1]], [b[3], b[4]]].map(([x, y]) => -(x - line.a[0]) * d[1] + (y - line.a[1]) * d[0]);
  const beside = [Math.min(...reach) - 0.005, Math.max(...reach) + 0.005].filter((v) => Math.abs(v) < 0.6).map((v) => ({ id, offset: { ...span, dz: 0, side: Math.round(v * 1000) / 1000 } }));
  const upDown = [b[2] - z - 0.005, b[5] - z + 0.005].flatMap((v) => (Math.abs(v) < 0.08 ? [v, Math.sign(v) * 0.08] : [v])).map((dz) => ({ id, offset: { ...span, dz: Math.round(dz * 1000) / 1000 } })).filter((w) => {
    const zone = m.zones.find((q) => q.soffit > z && z > q.soffit - 6);
    const top = z + w.offset.dz + r + ins;
    const low = z + w.offset.dz - r - ins;
    return !zone || (top < zone.soffit - 0.01 && (zone.ceiling === null || low > Math.min(zone.ceiling, z - r - ins - 0.3) + 0.02));
  });
  return [...upDown, ...beside].sort((p, q) => size(p.offset) - size(q.offset));
}

const size = (o: PipeOffset): number => Math.abs(o.dz) + Math.abs(o.side ?? 0) + Math.hypot(...(o.xy ?? [0, 0]));

/** Gas and liquid pipe of one line set step together. */
const twins = (id: string): string[] => (/-ref\d+-[GL]-/.test(id) ? ['G', 'L'].map((k) => id.replace(/(-ref\d+-)[GL]-/, `$1${k}-`)) : [id]);
/** Steps to the same side that nearly touch become one. */
function merge(list: PipeOffset[]): PipeOffset[] {
  const out: PipeOffset[] = [];
  for (const o of [...list].sort((p, q) => p.from - q.from)) {
    const l = out[out.length - 1];
    if (l && o.from - l.to < 0.2 && !l.side && !o.side && !l.xy && !o.xy && Math.sign(l.dz) === Math.sign(o.dz)) out[out.length - 1] = { from: l.from, to: Math.max(l.to, o.to), dz: Math.abs(o.dz) > Math.abs(l.dz) ? o.dz : l.dz };
    else out.push(o);
  }
  return out;
}

export interface ResolveResult { settings: BimSettings; before: number; after: number; offsets: number; reordered: string[]; /** Better place of the condensate riser, when the user has not placed it. */ riser?: { x: number; y: number }; /** Better places of equipment. */ places?: Places; /** Levels where the services do not fit. */ shortBefore: number; shortAfter: number }
const score = (list: readonly Clash[]): number => list.reduce((a, c) => a + (c.kind === 'hard' ? 10 : c.kind === 'access' ? 5 : 1), 0);

/** Tries offsets in rounds; an offset that does not lower the number of clashes is taken back. */
export function resolvePipes(src: BimSources, start: BimSettings, rounds = 12, progress: (done: number) => void = () => {}): ResolveResult {
  let set = start;
  let model = buildBimModel(src, set);
  let list = findClashes(model, set);
  const before = list.length;
  const count = (q: BimSettings): number => Object.values(q.offsets).reduce((a, v) => a + v.length, 0);
  const had = count(start);
  const tried = new Set<string>();
  for (let round = 0; round < rounds && list.length; round++) {
    progress(round / rounds);
    const add: Way[] = [];
    const busy = new Set<string>();
    for (const c of [...list].sort((p, q) => q.depth - p.depth)) {
      const pick = ways(c, model, set.clearance, set.offsets).find((w) => !tried.has(`${w.id}|${w.offset.from}|${w.offset.dz}|${w.offset.side}|${w.offset.xy}`) && !busy.has(w.id));
      if (!pick) continue;
      tried.add(`${pick.id}|${pick.offset.from}|${pick.offset.dz}|${pick.offset.side}|${pick.offset.xy}`);
      busy.add(pick.id);
      add.push(pick);
    }
    if (!add.length) break;
    const trial = (ids: typeof add): BimSettings => ({ ...set, routes: model.routes, offsets: ids.reduce((o, w) => twins(w.id).reduce((q, id) => ({ ...q, [id]: merge([...(q[id] ?? []).filter((v) => !w.drop || v.from !== w.drop.from || v.to !== w.drop.to), w.offset]) }), o), set.offsets) });
    const hits = (l: readonly Clash[], id: string): number => score(l.filter((c) => pipeIdOf(c.a.id) === id || pipeIdOf(c.b.id) === id || c.a.id.startsWith(`${id}~`) || c.b.id.startsWith(`${id}~`)));
    const next = findClashes(buildBimModel(src, trial(add)), set);
    const gain = (w: (typeof add)[number]): number => hits(list, w.id) - hits(next, w.id);
    // steps that spoil each other: the better half is tried alone
    for (let good = add.filter((w) => gain(w) > 0).sort((p, q) => gain(q) - gain(p)); good.length; good = good.slice(0, Math.floor(good.length / 2))) {
      const goodSet = trial(good);
      const goodModel = buildBimModel(src, goodSet);
      const left = findClashes(goodModel, set);
      if (score(left) >= score(list)) continue;
      [set, model, list] = [goodSet, goodModel, left];
      break;
    }
  }
  return { settings: set, before, after: list.length, offsets: count(set) - had, reordered: [], shortBefore: 0, shortAfter: 0 };
}

const permutations = (list: Band[]): Band[][] => (list.length < 2 ? [list] : list.flatMap((b, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((q) => [b, ...q])));

/** The condensate drain falls to its riser and cannot step around other services, so another place of the riser clears what offsets cannot. */
function betterRiser(src: BimSources, set: BimSettings, last: BimModel): { riser: { x: number; y: number }; src: BimSources } | null {
  const mine = (l: readonly Clash[]): boolean => l.some((c) => c.a.system === 'CONDENSATE' || c.b.system === 'CONDENSATE');
  const project = src.hvac.project;
  if (project.condensateRiser || !mine(findClashes(last, set))) return null;
  const at = (riser: { x: number; y: number }): BimSources => ({ ...src, hvac: { ...src.hvac, project: { ...project, condensateRiser: riser } } });
  // other pipes choose their ways anew once the drain has moved
  const large = last.elements.length > 4000;
  const measure = (q: BimSources, quick = large): number => score(findClashes(buildBimModel(q, { ...set, offsets: {}, routes: undefined, supports: false }, quick), set));
  const now = measure(src);
  let best: { riser: { x: number; y: number }; s: number } | null = null;
  // large models take a second or more each; for the others a quick look tells which places to try with all ways looked for
  const places = riserPlaces(src.hvac.levels, project, large ? 2 : 7);
  const ranked = large ? places : places.map((riser) => ({ riser, s: measure(at(riser), true) })).sort((a, b) => a.s - b.s).slice(0, 4).map((q) => q.riser);
  for (const riser of ranked) {
    const s = measure(at(riser));
    if (s < (best?.s ?? now)) best = { riser, s };
    if (!s) break;
  }
  return best && { riser: best.riser, src: at(best.riser) };
}

/** Tests every order of the layers and keeps the best one of each level, then clears what is left with pipe offsets. */
export function coordinate(given: BimSources, start: BimSettings, progress: (done: number) => void = () => {}): ResolveResult {
  const model = buildBimModel(given, start);
  const first = findClashes(model, start);
  // equipment first: no pipe can step round a tank that stands in a room
  let places = first.length ? betterPlaces(given, start) : {};
  let src = withPlaces(given, places);
  const used = (['supply', 'return', 'sprinkler', 'water'] as Band[]).filter((b) => model.zones.some((z) => z.bands.some((q) => q.band === b)));
  const orders = used.length < 2 ? [] : permutations(used).map((o): Band[] => [...o, 'refrigerant']);
  const level = (m: BimModel, z: number): string => ([...m.levels].reverse().find((l) => l.elev <= z + 0.01) ?? m.levels[0]).id;
  const clean = { ...start, offsets: {}, routes: undefined };
  const best = new Map<string, { s: number; order: Band[]; shared: boolean }>();
  /** Levels where the services fit, for the last measured settings. */
  let fits = new Set<string>();
  const measure = (set: BimSettings): Map<string, number> => {
    const m = buildBimModel(src, { ...set, supports: false }, true);
    const out = new Map(m.levels.map((l) => [l.id, 0]));
    for (const c of findClashes(m, set)) { const id = level(m, c.at[2]); out.set(id, out.get(id)! + (MOVABLE.includes(c.a.system) && MOVABLE.includes(c.b.system) ? 0.5 : 1) * score([c])); }
    fits = new Set(m.zones.filter((z) => z.needed <= z.available + 0.005).map((z) => z.levelId));
    // running into the ceiling is worse than a clash
    for (const z of m.zones) out.set(z.levelId, out.get(z.levelId)! + Math.max(0, z.needed - z.available) * 400);
    return out;
  };
  const now = measure(clean);
  const fitted = fits;
  // a shared layer is taken only on levels that do not fit without it
  const sharing = start.levels.every((l) => fitted.has(l.id)) ? [false] : [false, true];
  const tests = sharing.length * Math.max(1, orders.length);
  let done = 0;
  for (const l of start.levels) best.set(l.id, { s: now.get(l.id) ?? 0, order: l.order, shared: !!l.shared });
  if ([...now.values()].some((v) => v > 0)) for (const shared of sharing) for (const order of orders.length ? orders : start.levels.slice(0, 1).map((l) => l.order)) {
    const got = measure({ ...clean, levels: clean.levels.map((l) => ({ ...l, order, shared })) });
    progress((0.8 * ++done) / tests);
    // sharing a layer costs offsets on site: only where the services do not fit without it and fit with it
    for (const [id, s] of got) if ((!shared || (!fitted.has(id) && fits.has(id))) && s < best.get(id)!.s - (shared ? 5 : 0.5)) best.set(id, { s, order, shared });
  }
  const levels = start.levels.map((l) => ({ ...l, order: best.get(l.id)!.order, shared: best.get(l.id)!.shared }));
  let r = resolvePipes(src, { ...clean, levels }, 12, (d) => progress(0.8 + 0.2 * d));
  for (let round = 0; round < 3 && r.after && model.elements.length < 4000; round++) {
    // what no pipe could step round: the unit or grille moves, and the pipes look again
    const more = betterPlaces(src, r.settings, true);
    const next = withPlaces(src, more);
    const again = Object.keys(more).length ? resolvePipes(next, { ...clean, levels }) : r;
    if (again.after >= r.after) break;
    {
      places = { ...places, ...more, ...(more.leaders ? { leaders: { ...places.leaders, ...more.leaders } } : {}), rooms: [...(places.rooms ?? []).filter((q) => !more.rooms?.some((v) => v.levelId === q.levelId && v.zone.id === q.zone.id)), ...(more.rooms ?? [])], outdoor: [...(places.outdoor ?? []).filter((q) => !more.outdoor?.some((v) => v.levelId === q.levelId && v.zoneId === q.zoneId && v.index === q.index)), ...(more.outdoor ?? [])] };
      src = next;
      r = again;
    }
  }
  // counted as the clash list shows them
  const items = (m: BimModel, l: readonly Clash[]): number => groupClashes(m, l, {}, start.clearance).length;
  const still = buildBimModel(src, r.settings);
  const placed = betterRiser(src, r.settings, still);
  const again = placed && resolvePipes(placed.src, { ...clean, levels });
  const other = placed && buildBimModel(placed.src, again!.settings);
  // fewer hard clashes first, then fewer clashes of any kind
  const hard = (l: readonly Clash[]): number => l.filter((c) => c.kind === 'hard').length;
  const [a, b] = [findClashes(still, r.settings), other ? findClashes(other, again!.settings) : []];
  const better = !!other && (hard(b) < hard(a) || (hard(b) === hard(a) && items(other, b) < items(still, a)));
  if (better) r = again!;
  const last = better ? other! : still;
  const short = (m: BimModel): number => m.zones.filter((z) => z.bands.length > 0 && z.needed > z.available + 0.005).length;
  const [before, after] = [items(model, first), items(last, findClashes(last, r.settings))];
  // no better than what the user had: leave it
  if (after > before && hard(better ? b : a) >= hard(first) && short(last) >= short(model)) return { settings: start, before, after: before, offsets: 0, reordered: [], shortBefore: short(model), shortAfter: short(model) };
  return { ...r, ...(Object.keys(places).length ? { places } : {}), ...(better ? { riser: placed!.riser } : {}), before, after, shortBefore: short(model), shortAfter: short(last), reordered: start.levels.filter((l) => l.order.join() !== best.get(l.id)!.order.join() || !!l.shared !== best.get(l.id)!.shared).map((l) => l.name) };
}
