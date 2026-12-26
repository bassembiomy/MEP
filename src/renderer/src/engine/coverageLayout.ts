/**
 * Places the air devices of a designed room so that the air reaches the whole floor (coverage.ts), whatever the shape of
 * the room. Every way of designing a room ends here. A layout that already serves the floor and fits stays as it is;
 * otherwise the devices are set out in even modules, more of them when the reach asks for it, and the ducts follow.
 */
import type { Diffuser, DuctSegment, ProjectMetadata, Zone } from '../store/projectStore';
import { COVERAGE_TARGET, coverageOf, floorOf, frontOf, servedShare, serves, unitReachFt, type Floor, type Reaching, type Spot } from './coverage';
import { STANDARD_EQUIPMENT_CATALOG } from './hvacCatalogs';
import { ductWidthMm, mmPerPixel, terminalWidthMm, unitShape } from './hvacDrawing/components';
import { catalogOf, zoneLoads } from './hvacDrawing/hvacData';
import { badReturns, lacksReturn, unitsWithoutReturn, withFreeReturns, withReturnDucts } from './hvacEdit/returnPath';
import { ductless, isReturn, outdoorUnitsOf, unitsOf } from './hvacDrawing/tags';
import { layoutClashes, ownership, refitZone, reroute, withReturnAir } from './hvacEdit/moveParts';
import { boxAt, boxInRoom, grow, overlaps, unitBox } from './hvacEdit/plan';
import { selectBestDiffuserFromCatalog } from './terminals/diffuserSelector';
import type { EquipmentCatalogItem } from './types';
import { isPointInPolygon } from './geometry';
import { pixelsPerFoot } from './units';

const MAX_DEVICES = 60;
/** Diffusers added for reach alone keep at least this airflow. */
const MIN_DIFFUSER_CFM = 75;
const CHEAP_SPOTS = 350;

type Fits = (p: Spot) => boolean;
interface Rect { x0: number; y0: number; x1: number; y1: number }
const round = (p: Spot): Spot => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** Rectangles between the corners of the room along x or y, joined where the outline does not change. */
function strips(floor: Floor, along: 'x' | 'y'): Rect[] {
  const at = (k: 0 | 1): number[] => floor.points.filter((_, i) => i % 2 === k);
  const cuts = [...new Set(at(along === 'x' ? 0 : 1).map((v) => Math.round(v)))].sort((a, b) => a - b).filter((v, i, l) => i === 0 || v - l[i - 1] > floor.step);
  const out: Rect[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const inside = floor.spots.filter((s) => s[along] > cuts[i] && s[along] <= cuts[i + 1]);
    if (!inside.length) continue;
    const other = along === 'x' ? 'y' : 'x';
    const span = inside.map((s) => s[other]);
    const [lo, hi] = [Math.min(...span) - floor.step / 2, Math.max(...span) + floor.step / 2];
    const r = along === 'x' ? { x0: cuts[i], x1: cuts[i + 1], y0: lo, y1: hi } : { y0: cuts[i], y1: cuts[i + 1], x0: lo, x1: hi };
    const last = out[out.length - 1];
    const same = last && (along === 'x' ? Math.abs(last.y0 - r.y0) + Math.abs(last.y1 - r.y1) : Math.abs(last.x0 - r.x0) + Math.abs(last.x1 - r.x1)) < floor.step * 1.5;
    if (same) Object.assign(last, along === 'x' ? { x1: r.x1 } : { y1: r.y1 });
    else out.push(r);
  }
  return out;
}

/** One device in the middle of each cell of a grid; a cell mostly outside the room gets none. */
function grid(r: Rect, cols: number, rows: number, floor: Floor, fits: Fits): Spot[] {
  const [w, h] = [(r.x1 - r.x0) / cols, (r.y1 - r.y0) / rows];
  const cells = new Map<number, Spot[]>();
  for (const s of floor.spots) {
    const [c, q] = [Math.floor((s.x - r.x0) / w), Math.floor((s.y - r.y0) / h)];
    if (c < 0 || q < 0 || c >= cols || q >= rows) continue;
    const key = q * cols + c;
    cells.set(key, [...(cells.get(key) ?? []), s]);
  }
  const full = (w * h) / floor.step ** 2;
  return [...cells].filter(([, list]) => list.length > full * 0.3).sort((a, b) => a[0] - b[0]).flatMap(([key, list]) => {
    const mid = round({ x: r.x0 + ((key % cols) + 0.5) * w, y: r.y0 + (Math.floor(key / cols) + 0.5) * h });
    if (list.length > full * 0.8 && fits(mid)) return [mid];
    const c = { x: list.reduce((a, s) => a + s.x, 0) / list.length, y: list.reduce((a, s) => a + s.y, 0) / list.length };
    const near = [c, ...[...list].sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))].map(round).find(fits);
    return near ? [near] : [];
  });
}

/** Even layouts of the room by number of devices, from `least` up. */
function layouts(floor: Floor, least: number, fits: Fits): Map<number, Spot[][]> {
  const xs = floor.points.filter((_, i) => i % 2 === 0);
  const ys = floor.points.filter((_, i) => i % 2 === 1);
  const all = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const out = new Map<number, Spot[][]>();
  const add = (list: Spot[]): void => {
    if (list.length < least || list.length > MAX_DEVICES) return;
    out.set(list.length, [...(out.get(list.length) ?? []), list]);
  };
  const most = Math.min(MAX_DEVICES, Math.max(12, least * 3));
  // cells no longer than three times their width
  const shape = (r: Rect, c: number, q: number): number => Math.max(((r.x1 - r.x0) * q) / ((r.y1 - r.y0) * c), ((r.y1 - r.y0) * c) / ((r.x1 - r.x0) * q));
  for (let c = 1; c <= most; c++) for (let q = 1; q <= most && c * q <= most * 2; q++) if (c * q <= 2 || shape(all, c, q) <= 3) add(grid(all, c, q, floor, fits));
  for (const parts of [strips(floor, 'x'), strips(floor, 'y')]) {
    if (parts.length < 2 || parts.length > 5) continue;
    const area = parts.map((r) => (r.x1 - r.x0) * (r.y1 - r.y0));
    const whole = area.reduce((a, b) => a + b, 0);
    for (let n = Math.max(parts.length, least); n <= most; n++) {
      add(parts.flatMap((r, i) => {
        const k = Math.max(1, Math.round((n * area[i]) / whole));
        const [cols] = Array.from({ length: k }, (_, j) => j + 1).filter((c) => k % c === 0).sort((a, b) => shape(r, a, k / a) - shape(r, b, k / b));
        return grid(r, cols, k / cols, floor, fits);
      }));
    }
  }
  return out;
}

/** Mean distance from the floor to its nearest device: small when they are spread evenly. */
const spread = (list: readonly Spot[], floor: Floor): number => floor.spots.reduce((a, s) => a + Math.min(...list.map((d) => Math.hypot(d.x - s.x, d.y - s.y))), 0) / floor.spots.length;

interface Choice { list: Spot[]; ratio: number }
/** Layouts to try, best first: the fewest devices that serve the floor, then the ones that come closest. */
function choices(floor: Floor, least: number, most: number, reachOf: (n: number) => number, fits: Fits): Choice[] {
  const made = layouts(floor, least, fits);
  const enough: Choice[] = [];
  const short: Choice[] = [];
  for (const n of [...made.keys()].filter((k) => k <= most).sort((a, b) => a - b)) {
    const reach = reachOf(n);
    const list = made.get(n)!.map((l) => ({ list: l, ratio: servedShare(l.map((p) => ({ ...p, reach })), floor), even: spread(l, floor) })).sort((a, b) => a.even - b.even);
    for (const c of list) (c.ratio >= COVERAGE_TARGET ? enough : short).push(c);
    if (enough.length >= 12) break;
  }
  return [...enough, ...short.sort((a, b) => b.ratio - a.ratio)].slice(0, 16);
}

/** Wall units one by one, each where it serves the most floor that is still open; spare units go where the fewest blow. */
function alongWalls(z: Zone, floor: Floor, least: number, reach: number, px: number, mm: number): Spot[] {
  const { w, ratio } = unitShape(z);
  const [halfW, halfD, slack] = [w / 2 / mm, (w * ratio) / 2 / mm, 40 / mm];
  const n = z.points.length;
  const places: (Reaching & { mid: number; wall: number; at: number })[] = [];
  const area = Array.from({ length: n / 2 }, (_, i) => z.points[2 * i] * z.points[(2 * i + 3) % n] - z.points[(2 * i + 2) % n] * z.points[2 * i + 1]).reduce((a, b) => a + b, 0);
  for (let i = 0; i < n; i += 2) {
    const [ax, ay, bx, by] = [z.points[i], z.points[i + 1], z.points[(i + 2) % n], z.points[(i + 3) % n]];
    const l = Math.hypot(bx - ax, by - ay);
    if (l < 2.2 * halfW) continue;
    const inward = area > 0 ? 1 : -1;
    const steps = Math.min(24, Math.max(2, 2 * Math.round(l / (3 * px))));
    for (let k = 0; k <= steps; k++) {
      const t = halfW * 1.1 + ((l - 2.2 * halfW) * k) / steps;
      const p = round({ x: ax + ((bx - ax) * t - (by - ay) * inward * halfD) / l, y: ay + ((by - ay) * t + (bx - ax) * inward * halfD) / l });
      const front = frontOf(z, p);
      const corner = (side: number, deep: number): boolean => isPointInPolygon(p.x + front.y * side + front.x * deep, p.y - front.x * side + front.y * deep, z.points);
      const [a, b] = [halfW - slack, halfD - slack];
      if (corner(a, b) && corner(-a, b) && corner(a, -b) && corner(-a, -b)) places.push({ ...p, reach, front, mid: Math.abs(k / steps - 0.5), wall: i, at: k / steps });
    }
  }
  const seen = places.map((d) => floor.spots.map((s) => serves(d, s, floor)));
  const useful = Math.max(1, 0.1 * Math.max(0, ...seen.map((l) => l.filter(Boolean).length)));
  const hits = floor.spots.map(() => 0);
  const picked: number[] = [];
  while (picked.length < MAX_DEVICES) {
    const open = hits.filter((h) => h === 0).length;
    const done = open <= floor.spots.length * (1 - COVERAGE_TARGET);
    if (done && picked.length >= least) break;
    let best = { i: -1, gain: 0 };
    places.forEach((d, i) => {
      if (picked.some((j) => Math.hypot(d.x - places[j].x, d.y - places[j].y) < 2 * halfW + 300 / mm)) return;
      const gain = seen[i].reduce((a, ok, s) => a + (ok ? (done ? 1 / (1 + hits[s]) : hits[s] === 0 ? 1 : 0) : 0), 0) * (1 - 0.15 * d.mid);
      if (gain > best.gain + 1e-9) best = { i, gain };
    });
    // the middle of a hall is out of reach of every wall
    if (best.i < 0 || (!done && best.gain < useful)) {
      if (picked.length >= least || best.i < 0) break;
    }
    picked.push(best.i);
    seen[best.i].forEach((ok, s) => (hits[s] += ok ? 1 : 0));
  }
  // evenly spaced on one wall when that does the job with no more units
  const share = (list: readonly number[]): number => floor.spots.filter((_, s) => list.some((i) => seen[i][s])).length / Math.max(1, floor.spots.length);
  const target = Math.min(COVERAGE_TARGET, share(picked));
  let rows: number[] | undefined;
  for (let k = Math.max(1, least); k <= picked.length && !rows; k++) {
    rows = [...new Set(places.map((d) => d.wall))].map((side) => {
      const own = places.map((_, i) => i).filter((i) => places[i].wall === side);
      return Array.from({ length: k }, (_, j) => own.reduce((a, b) => (Math.abs(places[b].at - (j + 0.5) / k) < Math.abs(places[a].at - (j + 0.5) / k) ? b : a)));
    }).filter((l) => new Set(l).size === k && l.every((i, j) => l.slice(j + 1).every((o) => Math.hypot(places[i].x - places[o].x, places[i].y - places[o].y) >= 2 * halfW + 300 / mm)) && share(l) >= target)
      .sort((a, b) => share(b) - share(a))[0];
  }
  return (rows ?? picked).map((i) => ({ x: places[i].x, y: places[i].y }));
}

function coverWithUnits(z: Zone, project: ProjectMetadata, resize: boolean): Zone {
  const start = catalogOf(z);
  if (!start || z.isEquipmentLocked || z.isDiffusersLocked) return z;
  const [mm, px] = [mmPerPixel(project), pixelsPerFoot(project)];
  const load = zoneLoads(z, project);
  const need = (e: EquipmentCatalogItem): number => Math.max(1, Math.ceil(load.totalLoad / e.totalCapacityBtuPerHour - 0.02), Math.ceil(load.supplyCfm / e.nominalCfm - 0.02));
  const had = unitsOf(z);
  const now = coverageOf(z, project);
  if (now && now.ratio >= COVERAGE_TARGET && had.length >= need(start) && !layoutClashes(z, project).length) return z;

  const floor = floorOf(z.points, px, CHEAP_SPOTS);
  const place = (e: EquipmentCatalogItem): Spot[] => {
    const reach = unitReachFt(z, e.nominalCfm) * px;
    const q = { ...z, catalogModel: e.model };
    if (z.systemType === 'high-wall') return alongWalls(q, floor, need(e), reach, px, mm);
    const { w, ratio } = unitShape(q);
    const fits: Fits = (p) => boxInRoom(boxAt(p, w / 2 / mm, (w * ratio) / 2 / mm), z.points);
    return choices(floor, need(e), MAX_DEVICES, () => reach, fits)[0]?.list ?? [];
  };
  // the fewest units that serve the floor, then the smallest size of the range that carries the load with them
  const range = resize ? STANDARD_EQUIPMENT_CATALOG.filter((e) => e.systemType === start.systemType && e.manufacturer === start.manufacturer) : [start];
  const options = range.map((e) => {
    const list = place(e);
    const reach = unitReachFt(z, e.nominalCfm) * px;
    const at = { ...z, catalogModel: e.model };
    const ratio = servedShare(list.map((p) => ({ ...p, reach, ...(z.systemType === 'high-wall' ? { front: frontOf(at, p) } : {}) })), floor);
    // out of reach either way: more floor served comes first, in steps of 5 %
    return { model: e, spots: list, short: Math.ceil(Math.max(0, COVERAGE_TARGET - ratio) * 20), capacity: list.length * e.totalCapacityBtuPerHour };
  }).filter((o) => o.spots.length).sort((a, b) => a.short - b.short || a.spots.length - b.spots.length || a.capacity - b.capacity);
  if (!options.length) return z;
  const { model, spots } = options[0];
  const outdoor = outdoorUnitsOf(z)[0];
  const step = 1300 / mm;
  const outdoorUnitPositions = outdoor && spots.map((_, i) => ({ x: Math.round(outdoor.x + i * step), y: outdoor.y }));
  const asWall = z.systemType === 'high-wall';
  const cfm = Math.round(load.supplyCfm / spots.length);
  const old = z.diffusers.find((d) => !isReturn(d));
  return {
    ...z,
    manualLayout: undefined,
    catalogModel: model.model,
    catalogQty: spots.length,
    diffusers: asWall ? [] : spots.map((p, i): Diffuser => ({ ...old, id: `cassette-${z.id}-${i + 1}`, ...p, cfm, size: model.model, type: 'cassette' })),
    unitPos: asWall ? spots[0] : undefined,
    unitPositions: asWall ? spots : undefined,
    outdoorUnitPos: outdoor,
    outdoorUnitPositions
  };
}

/** Terminals shared among the units in one sweep along the line of the units, by airflow. */
function shareOut(spots: readonly Spot[], units: readonly Spot[]): number[] {
  if (units.length === 1) return spots.map(() => 0);
  const wide = (k: 'x' | 'y'): number => Math.max(...units.map((u) => u[k])) - Math.min(...units.map((u) => u[k]));
  const k = wide('x') >= wide('y') ? 'x' : 'y';
  const o = k === 'x' ? 'y' : 'x';
  const order = units.map((_, i) => i).sort((a, b) => units[a][k] - units[b][k]);
  const list = spots.map((_, i) => i).sort((a, b) => spots[a][k] - spots[b][k] || spots[a][o] - spots[b][o]);
  const out: number[] = [];
  list.forEach((s, n) => (out[s] = order[Math.floor((n * units.length) / spots.length)]));
  return out;
}

function coverWithDiffusers(z: Zone, project: ProjectMetadata): Zone {
  if (z.isDiffusersLocked || z.isDuctLocked || !z.ducts.length) return z;
  const now = coverageOf(z, project);
  if (!now) return z;
  const faults = (q: Zone): number => layoutClashes(q, project).length;
  let best = { zone: z, ratio: now.ratio, faults: faults(z) };
  if (now.ratio >= COVERAGE_TARGET && best.faults === 0) return z;
  const better = (a: typeof best): boolean => {
    const rank = (q: typeof best): number => q.faults * 10 + (q.ratio >= COVERAGE_TARGET ? 0 : 1 - q.ratio);
    return rank(a) < rank(best) - 1e-6;
  };

  const [mm, px] = [mmPerPixel(project), pixelsPerFoot(project)];
  const refit = z.isEquipmentLocked ? z : refitZone(z, project);
  const supplies = z.diffusers.filter((d) => !isReturn(d));
  const total = supplies.reduce((a, d) => a + d.cfm, 0);
  const nc = z.targetNc ?? 30;
  const pick = (cfm: number): ReturnType<typeof selectBestDiffuserFromCatalog> => selectBestDiffuserFromCatalog(cfm, nc);
  const floor = floorOf(z.points, px, CHEAP_SPOTS);
  const { w, ratio } = unitShape(z);
  const space = { halfWidth: w / 2 / mm, halfDepth: (w * ratio) / 2 / mm };
  const half = (size: string): number => terminalWidthMm(size) / 2 / mm;
  const wall = 150 / mm;
  const most = Math.max(supplies.length, Math.min(MAX_DEVICES, Math.floor(total / MIN_DIFFUSER_CFM)));
  const usual = half(pick(total / supplies.length).faceDimension);
  const layOut = (base: Zone, tries: number): void => {
    const units = unitsOf(base);
    const returns = base.diffusers.filter(isReturn);
    const bodies = units.map((u) => unitBox(u, space, [Math.round(frontOf(base, u).x), Math.round(frontOf(base, u).y)]));
    const fits: Fits = (p) => boxInRoom(boxAt(p, usual + wall), z.points) && !bodies.some((b) => overlaps(grow(b, wall), boxAt(p, usual)));

    for (const c of choices(floor, Math.max(1, Math.min(supplies.length, most), units.length), most, (n) => pick(total / n).throwT50Ft * px, fits).slice(0, tries)) {
      const owner = shareOut(c.list, units);
      const share = units.map((_, i) => total / units.length / Math.max(1, owner.filter((o) => o === i).length));
      const made = c.list.map((p, i): Diffuser => {
        const cfm = Math.round(share[owner[i]]);
        const d = pick(cfm);
        return { id: `SAD-${z.id}-${i + 1}`, ...p, cfm, type: 'supply', size: d.faceDimension, actualNc: d.actualNc, throwT50Ft: d.throwT50Ft, deltaPInWg: d.deltaPInWg };
      });
      // a return grille stays where it is unless a diffuser would blow straight into it
      const kept: Diffuser[] = [];
      for (const r of returns) {
        const clear = (p: Spot): number => Math.min(...[...made, ...kept].map((d) => Math.hypot(d.x - p.x, d.y - p.y)));
        const free = (p: Spot): boolean => boxInRoom(boxAt(p, half(r.size) + wall / 2), z.points) && ![...bodies, ...[...made, ...kept].map((d) => boxAt(d, half(d.size)))].some((b) => overlaps(grow(b, wall), boxAt(p, half(r.size))));
        const wanted = 4 * px;
        if (free(r) && clear(r) >= wanted) { kept.push(r); continue; }
        const spot = floor.spots.filter(free).map((s) => ({ s, cost: Math.max(0, wanted * 1.5 - clear(s)) * 4 + Math.hypot(s.x - r.x, s.y - r.y) })).sort((a, b) => a.cost - b.cost)[0]?.s;
        kept.push(spot ? { ...r, ...round(spot) } : r);
      }
      const next = { ...base, diffusers: [...made, ...kept] };
      const own = ownership(base, project);
      const back = new Map([...own.terminals].filter(([id]) => kept.some((d) => d.id === id)));
      made.forEach((d, i) => back.set(d.id, owner[i]));
      const routed = reroute(next, project, { ducts: own.ducts, terminals: back }, units.map((_, i) => i));
      // a return duct that does not fit any more gives way to the ceiling void
      const zone = faults(routed) ? withReturnAir(routed, project, z.returnAir ?? project.returnAir ?? 'ducted') : routed;
      const tried = { zone, ratio: coverageOf(zone, project)!.ratio, faults: faults(zone) };
      if (better(tried)) best = tried;
      if (best.faults === 0 && best.ratio >= COVERAGE_TARGET) break;
    }
  };
  layOut(refit, 16);
  // ducts that cannot reach every arm of the room from here: the unit moves
  if (best.faults && unitsOf(refit).length === 1 && !z.isEquipmentLocked) {
    const turned = { halfWidth: Math.max(space.halfWidth, space.halfDepth), halfDepth: Math.max(space.halfWidth, space.halfDepth) };
    const free = floor.spots.filter((p) => boxInRoom(boxAt(p, turned.halfWidth + wall), z.points));
    const at = Array.from({ length: Math.min(12, free.length) }, (_, i) => free[Math.floor(((i + 0.5) * free.length) / Math.min(12, free.length))]);
    for (const p of at) {
      if (!best.faults) break;
      const u = round(p);
      layOut({ ...refit, unitPos: u, ...(refit.unitPositions?.length ? { unitPositions: [u] } : {}) }, 3);
    }
  }
  return best.zone;
}

/** Units that leave no way for their return ducts, such as two side by side in a corridor, stand one after the other along the room instead. */
function withWayBack(z: Zone, project: ProjectMetadata): Zone {
  if (z.isEquipmentLocked || z.isDiffusersLocked || z.isDuctLocked || (z.returnAir ?? project.returnAir ?? 'ducted') !== 'ducted') return z;
  // a room too narrow for the usual layout has diffusers and no duct at all
  const dry = (q: Zone): number => (q.diffusers.some((d) => !isReturn(d)) && !q.ducts.some((d) => d.type !== 'return') ? 1 : 0);
  const wrong = (q: Zone): number => dry(q) + (lacksReturn(q, project) ? 1 : 0) + unitsWithoutReturn(q, project) + badReturns(q, project);
  if (!wrong(z)) return z;
  const n = unitsOf(z).length;
  const trunk: DuctSegment = z.ducts.find((d) => d.type !== 'return') ?? { id: 'stub', type: 'trunk', points: [], widthIn: 12, heightIn: 8, cfm: z.diffusers.reduce((a, d) => a + (isReturn(d) ? 0 : d.cfm), 0) } as unknown as DuctSegment;
  if (!n) return z;
  const at = (k: 0 | 1): number[] => z.points.filter((_, i) => i % 2 === k);
  const [xs, ys] = [at(0), at(1)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const long = x1 - x0 >= y1 - y0;
  const [faults, reach] = [layoutClashes(z, project).length, coverageOf(z, project)?.ratio ?? 0];
  let best: { zone: Zone; f: number; c: number } | undefined;
  for (const across of [0.5, 0.35, 0.65]) for (const along of [0.5, 0.3, 0.7, 0.15, 0.85]) {
    // the first and last unit mirror each other, so both leave the ends of the room free
    const units = Array.from({ length: n }, (_, i) => {
      const t = (i + (i % 2 ? 1 - along : along)) / n;
      return round(long ? { x: x0 + t * (x1 - x0), y: y0 + across * (y1 - y0) } : { x: x0 + across * (x1 - x0), y: y0 + t * (y1 - y0) });
    });
    // everything is routed again from the new places: a stub tells which unit feeds what
    const ducts = units.map((u, i): DuctSegment => ({ ...trunk, id: `duct-${z.id}-${i}-1`, points: [u.x, u.y, u.x + (long ? 1 : 0), u.y + (long ? 0 : 1)] }));
    let k = 0;
    const back = z.diffusers.filter(isReturn);
    const diffusers = z.diffusers.map((d) => (isReturn(d) && n > 1 ? { ...d, ...units[Math.floor((k++ * n) / back.length)] } : d));
    const moved = { ...z, ducts, diffusers, unitPos: units[0], ...(z.unitPositions?.length ? { unitPositions: units } : {}) };
    const next = withReturnDucts(coverWithDiffusers(moved, project), project);
    const [f, c] = [layoutClashes(next, project).length, Math.min(COVERAGE_TARGET, coverageOf(next, project)?.ratio ?? 0)];
    if (wrong(next) || f > faults || c < Math.min(reach, COVERAGE_TARGET) - 0.02 || (best && (f > best.f || (f === best.f && c <= best.c)))) continue;
    best = { zone: next, f, c };
    if (!f && c >= COVERAGE_TARGET) return next;
  }
  return best?.zone ?? z;
}

/** How far a duct with its width stands outside the outline of its room, canvas units; 0 inside. */
export function ductOutside(d: DuctSegment, room: readonly number[], mm: number): number {
  const half = ductWidthMm(d) / 2 / mm;
  let most = 0;
  for (let i = 0; i + 3 < d.points.length; i += 2) for (let t = 0; t <= 1; t += 0.25) {
    const [x, y] = [d.points[i] + t * (d.points[i + 2] - d.points[i]), d.points[i + 1] + t * (d.points[i + 3] - d.points[i + 1])];
    let near = Infinity;
    let within = false;
    for (let k = 0; k < room.length; k += 2) {
      const n = (k + 2) % room.length;
      const [ax, ay, bx, by] = [room[k], room[k + 1], room[n], room[n + 1]];
      const f = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      near = Math.min(near, Math.hypot(x - ax - f * (bx - ax), y - ay - f * (by - ay)));
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
    }
    most = Math.max(most, (within ? -near : near) + half);
  }
  return most;
}

const SMALL_ROOM_M2 = 8;
const areaOf = (p: readonly number[]): number => { let a = 0; for (let i = 0; i < p.length; i += 2) { const n = (i + 2) % p.length; a += p[i] * p[n + 1] - p[n] * p[i + 1]; } return Math.abs(a) / 2; };

/** Supply ducts that cross the open side of an L or U shaped room take the way through the room instead. */
function roundCorners(z: Zone, out: readonly DuctSegment[], mm: number): Zone | null {
  if (!out.length) return null;
  const key = (x: number, y: number): string => `${Math.round(x)},${Math.round(y)}`;
  const ends = (d: DuctSegment): [string, string] => [key(d.points[0], d.points[1]), key(d.points[d.points.length - 2], d.points[d.points.length - 1])];
  const at = (k: string): Spot => { const [x, y] = k.split(',').map(Number); return { x, y }; };
  const inside = (k: string): boolean => { const q = at(k); return isPointInPolygon(q.x, q.y, z.points as number[]); };
  const fed = new Set(out.map((d) => ends(d)[1]));
  const first = out.find((d) => !fed.has(ends(d)[0]) && inside(ends(d)[0]));
  if (!first) return null;
  const wide = Math.max(...out.map((d) => ductWidthMm(d))) / 2 / mm + 60 / mm;
  const step = 200 / mm;
  const xs = z.points.filter((_, i) => i % 2 === 0);
  const ys = z.points.filter((_, i) => i % 2 === 1);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [nx, ny] = [Math.ceil((Math.max(...xs) - x0) / step) + 1, Math.ceil((Math.max(...ys) - y0) / step) + 1];
  if (nx * ny > 40000) return null;
  // round the diffusers and grilles, except those at the ends
  const stops = z.diffusers.filter((t) => !out.some((d) => d.points.some((_, i) => i % 2 === 0 && Math.hypot(d.points[i] - t.x, d.points[i + 1] - t.y) < 2 * step)));
  const blocked = (x: number, y: number): boolean => stops.some((t) => Math.max(Math.abs(x - t.x), Math.abs(y - t.y)) < wide + terminalWidthMm(t.size) / 2 / mm);
  const probe = { widthIn: (wide * 2 * mm) / 25 } as DuctSegment;
  const open = Array.from({ length: nx * ny }, (_, i) => { const [x, y] = [x0 + (i % nx) * step, y0 + Math.floor(i / nx) * step]; return !blocked(x, y) && ductOutside({ ...probe, points: [x, y, x + 0.01, y] }, z.points, mm) <= 0; });
  const cell = (q: Spot): number => { let best = -1; let d = Infinity; open.forEach((ok, i) => { if (!ok) return; const v = Math.hypot(x0 + (i % nx) * step - q.x, y0 + Math.floor(i / nx) * step - q.y); if (v < d) { d = v; best = i; } }); return d < step * 3 ? best : -1; };
  /** Corners of the way with the fewest turns among the short ones. */
  const way = (a: Spot, b: Spot): number[] | null => {
    const [s, t] = [cell(a), cell(b)];
    if (s < 0 || t < 0) return null;
    const cost = new Map<number, number>();
    const from = new Map<number, number>();
    const rings: number[][] = [[]];
    for (let k = 0; k < 4; k++) { cost.set(s * 4 + k, 0); rings[0].push(s * 4 + k); }
    const next = [1, -1, nx, -nx];
    let end = -1;
    for (let c = 0; c < rings.length && end < 0; c++) for (const n of rings[c] ?? []) {
      if (cost.get(n) !== c) continue;
      const [i, k] = [Math.floor(n / 4), n % 4];
      if (i === t) { end = n; break; }
      for (let m = 0; m < 4; m++) {
        if ((m === 0 && i % nx === nx - 1) || (m === 1 && i % nx === 0)) continue;
        const j = i + next[m];
        if (!open[j]) continue;
        const v = c + 1 + (m === k ? 0 : 8);
        if (v < (cost.get(j * 4 + m) ?? Infinity)) { cost.set(j * 4 + m, v); from.set(j * 4 + m, n); (rings[v] ??= []).push(j * 4 + m); }
      }
    }
    if (end < 0) return null;
    const cells: number[] = [];
    for (let n: number | undefined = end; n !== undefined; n = from.get(n)) cells.unshift(Math.floor(n / 4));
    const pts = cells.map((i): Spot => ({ x: x0 + (i % nx) * step, y: y0 + Math.floor(i / nx) * step })).filter((_, i, l) => i === 0 || i === l.length - 1 || (l[i - 1].x !== l[i + 1].x && l[i - 1].y !== l[i + 1].y));
    if (pts.length < 2) return [a.x, a.y, b.x, b.y];
    // the ends of the way line up with the ducts that it joins
    const level = (p: Spot, q: Spot): boolean => p.y === q.y;
    const [l1, l2] = [level(pts[0], pts[1]), level(pts[pts.length - 2], pts[pts.length - 1])];
    const [p, q] = [pts[0], pts[pts.length - 1]];
    for (const v of pts) { if (l1 ? v.y === p.y && v !== p : v.x === p.x && v !== p) { if (l1) v.y = a.y; else v.x = a.x; } }
    for (const v of [...pts].reverse()) { if (l2 ? v.y === q.y && v !== q : v.x === q.x && v !== q) { if (l2) v.y = b.y; else v.x = b.x; } }
    pts[0] = a;
    pts[pts.length - 1] = b;
    return pts.flatMap((v) => [v.x, v.y]);
  };
  // the ends inside the room, one after the other
  const targets = out.filter((d) => inside(ends(d)[1])).map((d) => ({ d, q: at(ends(d)[1]) }));
  if (!targets.length) return null;
  let here = at(ends(first)[0]);
  let flow = targets.reduce((a, t) => a + t.d.cfm, 0);
  const made: DuctSegment[] = [];
  while (targets.length) {
    const routes = targets.map((t) => ({ t, w: way(here, t.q) }));
    if (routes.some((v) => !v.w)) return null;
    const long = (w: number[]): number => w.reduce((a, _, i) => (i % 2 || i + 3 >= w.length ? a : a + Math.hypot(w[i + 2] - w[i], w[i + 3] - w[i + 1])), 0);
    const { t, w } = routes.sort((a, b) => long(a.w!) - long(b.w!))[0];
    const like = [...out].sort((a, b) => Math.abs(a.cfm - flow) - Math.abs(b.cfm - flow))[0];
    for (let i = 0; i + 3 < w!.length; i += 2) if (Math.hypot(w![i + 2] - w![i], w![i + 3] - w![i + 1]) > 1) made.push({ ...like, id: `${t.d.id}-r${i / 2}`, cfm: flow, type: targets.length === 1 && t.d.type === 'branch' && i + 5 >= w!.length ? 'branch' : 'trunk', points: w!.slice(i, i + 4) });
    flow -= t.d.cfm;
    here = t.q;
    targets.splice(targets.indexOf(t), 1);
  }
  const gone = new Set(out.map((d) => d.id));
  return { ...z, ducts: [...z.ducts.filter((d) => !gone.has(d.id)), ...made] };
}

/** No duct leaves its room through a wall. In a room too narrow for a return duct the air goes back free; units on the floor or roof blow free where the supply does not fit either. */
function insideWalls(z: Zone, project: ProjectMetadata): Zone {
  const mm = mmPerPixel(project);
  // a cupboard of a room is one jet long: the grille of the unit does what a few diffusers side by side would do
  if (['packaged', 'ahu'].includes(z.systemType ?? '') && z.ducts.length && areaOf(z.points) * (mm / 1000) ** 2 < SMALL_ROOM_M2) return { ...z, ducts: [] };
  const outside = (q: Zone): DuctSegment[] => q.ducts.filter((d) => ductOutside(d, q.points, mm) > 50 / mm);
  let out = outside(z);
  if (!out.length) return z;
  // round the corner of a room that is not a rectangle
  const turned = roundCorners(z, out.filter((d) => d.type !== 'return'), mm);
  if (turned && outside(turned).length < out.length && layoutClashes(turned, project).length <= layoutClashes(z, project).length + 1) { z = turned; out = outside(z); }
  if (!out.length) return z;
  const free = ['packaged', 'ahu'].includes(z.systemType ?? '') && areaOf(z.points) * (mm / 1000) ** 2 < 20;
  if (free && out.some((d) => d.type !== 'return')) return { ...z, ducts: [] };
  if (!out.some((d) => d.type === 'return')) return z;
  return { ...z, ducts: z.ducts.filter((d) => d.type !== 'return'), diffusers: free ? z.diffusers.filter((d) => !isReturn(d)) : z.diffusers };
}

/** The room with its air devices reaching the whole floor, as far as its kind of system can. `resize`: ductless units may change size within their range. */
export function coverRoom(z: Zone, project: ProjectMetadata, resize = false): Zone {
  if (z.manualLayout || z.points.length < 6) return z;
  if ((z.freeReturn || z.freeSupply) && !['packaged', 'ahu'].includes(z.systemType ?? '')) return coverRoom({ ...z, freeReturn: undefined, freeSupply: undefined }, project, resize);
  return z.systemType === 'cassette' || z.systemType === 'high-wall' ? (ductless(z) ? coverWithUnits(z, project, resize) : z) : withFreeReturns(insideWalls(withWayBack(withReturnDucts(coverWithDiffusers(z, project), project), project), project), project);
}
