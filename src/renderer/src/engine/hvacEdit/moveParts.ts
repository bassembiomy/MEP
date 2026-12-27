/**
 * Moving a diffuser, grille, indoor or outdoor unit by hand. The ducts of the unit it belongs to are routed and sized again
 * by the rules of the design; everything else stays. A place where the drawing would be wrong is refused with the reason,
 * and the part stays at the nearest place that works.
 */
import type { DuctSegment, ProjectMetadata, ReturnAir, Zone } from '../../store/projectStore';
import { sizeDuctAcoustically, verifyDuctSectionAcoustics } from '../acousticDuctEngine';
import { sizeDuctNetwork } from '../ducts/aerodynamicDuctSizer';
import type { RouteSection } from '../ducts/orthogonalRoute';
import { selectBestDiffuserFromCatalog } from '../terminals/diffuserSelector';
import { isPointInPolygon } from '../geometry';
import { CONDENSER, ductWidthMm, mmPerPixel, terminalWidthMm, unitShape, unitTurn, wallTurn } from '../hvacDrawing/components';
import { ductless, isReturn, outdoorUnitsOf, unitTerminals, unitsOf } from '../hvacDrawing/tags';
import { type Box, type Clash, type Dir, type PlacedTerminal, type Pos, type RouteInput, type Section, type UnitSpace, DIRS, bandOf, boxAt, boxInRoom, lengthOf, overlaps, planUnitRoute, routeClashes, unitBox } from './plan';

export type HvacPart = { kind: 'terminal'; id: string } | { kind: 'unit' | 'outdoor'; index: number };
export interface MoveResult {
  zone: Zone;
  /** Where the part stands now. */
  at: Pos;
  /** Set when the wanted place was refused. */
  problem?: string;
  /** Lines the part is aligned with. */
  guides: { x?: number; y?: number };
}

const NEAR_MM = 130;
const FEEDER = 'main-trunk';

const spaceOf = (z: Zone, mm: number): UnitSpace => {
  const { w, ratio } = unitShape(z);
  return { halfWidth: w / 2 / mm, halfDepth: (w * ratio) / 2 / mm };
};
const placed = (z: Zone, mm: number): (PlacedTerminal & { ret: boolean })[] =>
  z.diffusers.map((d) => ({ id: d.id, x: d.x, y: d.y, cfm: d.cfm, half: terminalWidthMm(d.size) / 2 / mm, ret: isReturn(d) }));
const isDucted = (z: Zone): boolean => !ductless(z) && z.ducts.length > 0;

interface Owned {
  /** Unit index by duct id and by terminal id. */
  ducts: Map<string, number>;
  terminals: Map<string, number>;
}
/** Which unit feeds which ducts and terminals, by following the ducts. */
export function ownership(z: Zone, project: ProjectMetadata): Owned {
  const near = NEAR_MM / mmPerPixel(project);
  const units = unitsOf(z);
  const out: Owned = { ducts: new Map(), terminals: new Map() };
  const close = (a: Pos, b: Pos): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= near;
  const ends = (d: DuctSegment): Pos[] => Array.from({ length: d.points.length / 2 }, (_, i) => ({ x: d.points[2 * i], y: d.points[2 * i + 1] }));
  for (const service of ['supply', 'return'] as const) {
    const own = z.ducts.filter((d) => (d.type === 'return') === (service === 'return'));
    units.forEach((u, i) => {
      const queue: Pos[] = [u];
      while (queue.length) {
        const p = queue.pop()!;
        for (const d of own) if (!out.ducts.has(d.id) && ends(d).some((e) => close(e, p))) {
          out.ducts.set(d.id, i);
          queue.push(...ends(d));
        }
        for (const t of z.diffusers) if (isReturn(t) === (service === 'return') && !out.terminals.has(t.id) && close(t, p)) out.terminals.set(t.id, i);
      }
    });
  }
  for (const t of z.diffusers) {
    if (out.terminals.has(t.id) || !units.length) continue;
    const gap = units.map((u) => Math.hypot(u.x - t.x, u.y - t.y));
    out.terminals.set(t.id, gap.indexOf(Math.min(...gap)));
  }
  return out;
}

const facing = (z: Zone, u: Pos): Dir => {
  const turn = unitTurn(z, u);
  return turn === 90 ? [1, 0] : turn === 270 ? [-1, 0] : turn === 180 ? [0, -1] : [0, 1];
};
const pointsOf = (d: DuctSegment): RouteSection['points'][] => Array.from({ length: d.points.length / 2 - 1 }, (_, i) => [d.points[2 * i], d.points[2 * i + 1], d.points[2 * i + 2], d.points[2 * i + 3]]);
const sectionsOf = (list: readonly DuctSegment[], mm: number): Section[] => list.flatMap((d) => pointsOf(d).map((points) => ({ type: d.type === 'branch' ? 'branch' as const : 'trunk' as const, points, cfm: d.cfm, offAxis: 0, half: ductWidthMm(d) / 2 / mm })));

type Size = Omit<DuctSegment, 'id' | 'type' | 'points'>;
/** The part of a duct that depends on its size only. */
const sizeOf = <T extends Partial<DuctSegment>>(d: T): Omit<T, 'id' | 'type' | 'points'> => {
  const size = { ...d };
  delete size.id;
  delete size.type;
  delete size.points;
  return size;
};
/** Duct sizes: those the room already has for the same flow, else the sizing method that made them. */
function sizer(z: Zone, project: ProjectMetadata, fresh = false): (s: RouteSection, role: string) => Size {
  const known = new Map<string, Size>();
  const keyOf = (type: string, cfm: number): string => `${type}|${Math.round(cfm)}`;
  if (!fresh) for (const d of z.ducts) if (!known.has(keyOf(d.type, d.cfm))) known.set(keyOf(d.type, d.cfm), sizeOf(d));
  const network = z.ducts.some((d) => d.id.startsWith('DS-'));
  const shape = z.ducts.some((d) => d.shape === 'round') ? 'round' as const : 'rectangular' as const;
  return (s, role) => {
    const type = role === 'return' ? 'return' : s.type;
    const key = keyOf(type, s.cfm);
    const old = known.get(key);
    if (old) return old;
    let made: Size;
    if (network) {
      const point = { x: 0, y: 0 };
      const [q] = sizeDuctNetwork([{ id: '', unitId: '', designControlMode: 'ai', systemType: role === 'return' ? 'return' : 'supply', role: role === FEEDER ? FEEDER : s.type === 'trunk' ? 'branch' : 'runout', startPoint: point, endPoint: point, airflowCfm: s.cfm, shape: 'rectangular', widthIn: 0, heightIn: 0, velocityFpm: 0, allowableVelocityFpm: 0, frictionLossPer100Ft: 0, fittingLossInWg: 0, totalSectionLossInWg: 0, ncRating: s.type === 'trunk' ? 25 : 22, connectedDiffuserCount: 0, connectedDiffusers: [], childDuctIds: [] }]);
      made = { widthIn: q.widthIn, heightIn: q.heightIn, cfm: s.cfm, sizeLabel: `${q.widthIn}"x${q.heightIn}"`, velocityFpm: q.velocityFpm };
    } else {
      const sectionCategory = role === 'return' ? 'return' as const : s.type === 'trunk' ? 'trunk' as const : 'runout' as const;
      const targetNc = z.targetNc ?? 32;
      const locationCategory = z.ductLocationCategory ?? 'above-suspended-ceiling';
      const enhancedPerformance = z.enhancedAcousticPerformance ?? false;
      const q = sizeDuctAcoustically(s.cfm, { locationCategory, targetNc, sectionCategory, shape, fixedHeightIn: project.units === 'imperial' ? 10 : 8, enhancedPerformance, ...(role === 'return' ? { frictionRateTarget: 0.08 } : {}) });
      const round = shape === 'round';
      const area = round ? (Math.PI * (q.diameterIn / 2) ** 2) / 144 : (q.widthIn * q.heightIn) / 144;
      const base = { type: type as DuctSegment['type'], widthIn: q.widthIn, heightIn: q.heightIn, diameterIn: round ? q.diameterIn : undefined, shape, cfm: s.cfm, velocityFpm: Math.round(s.cfm / Math.max(0.1, area)), sectionCategory };
      const size = sizeOf(base);
      made = { ...size, areaSqFt: Math.round(area * 1000) / 1000, sizeLabel: `${round ? `Ø${q.diameterIn}"` : `${q.widthIn}"x${q.heightIn}"`}${role === 'return' ? ' (R)' : ''}`, acousticVerification: verifyDuctSectionAcoustics({ id: key, ...base }, { zoneName: z.name, targetNc, locationCategory, enhancedPerformance }) };
    }
    known.set(key, made);
    return made;
  };
}

/** Routes the ducts of the given units again. `own` tells which terminals each unit feeds. */
export function reroute(z: Zone, project: ProjectMetadata, own: Owned, indexes: readonly number[], fresh = false, returnAir?: ReturnAir): Zone {
  if (!isDucted(z)) return z;
  const mm = mmPerPixel(project);
  const units = unitsOf(z);
  const space = spaceOf(z, mm);
  const terminals = placed(z, mm);
  const size = sizer(z, project, fresh);
  let ducts = z.ducts;
  for (const i of indexes) {
    const unit = units[i];
    if (!unit) continue;
    const old = ducts.filter((d) => own.ducts.get(d.id) === i);
    const rest = ducts.filter((d) => own.ducts.get(d.id) !== i);
    const mine = terminals.filter((t) => own.terminals.get(t.id) === i);
    const others = units.flatMap((u, j) => (j === i ? [] : [{ id: String(j), box: unitBox(u, space, facing(z, u)) }]));
    const foreign = rest.filter((d) => d.type !== 'return').flatMap((d) => sectionsOf([d], mm)).map(bandOf);
    const cross = (list: readonly Section[], bands: readonly Box[], weight: number): number => list.reduce((a, s) => a + bands.filter((b) => overlaps(bandOf(s), b)).length * weight, 0);
    const input = (what: 'supply' | 'return', feed: typeof mine): RouteInput => ({
      id: String(i), unit, space, what, room: z.points, mm, units: others,
      terminals: feed,
      others: terminals.filter((t) => !feed.includes(t)).map((t) => ({ id: t.id, box: boxAt(t, t.half) })),
      half: (s, n) => ductWidthMm({ id: '', type: s.type, points: [], ...size(s, what === 'return' ? 'return' : n === 0 ? FEEDER : '') }) / 2 / mm
    });
    const prefix = old.find((d) => d.id.startsWith('DS-'))?.id.replace(/\d+$/, '') ?? `duct-${z.id}-${i}-`;
    const keep = facing(z, unit);
    const supply = planUnitRoute(input('supply', mine.filter((t) => !t.ret)), old.some((d) => d.type !== 'return') ? keep : null, DIRS, (s) => cross(s, foreign, 1e6));
    const dir = supply?.dir ?? keep;
    const made: DuctSegment[] = (supply?.sections ?? []).map((s, n) => ({ ...size(s, n === 0 ? FEEDER : ''), id: `${prefix}${n + 1}`, type: s.type, points: [...s.points] }));

    // return: a collar into the ceiling void, or ducts to the grilles, whichever the room has
    const back = old.filter((d) => d.type === 'return');
    const grilles = mine.filter((t) => t.ret);
    const collarOf = (cfm: number): DuctSegment => {
      const s: RouteSection = { type: 'trunk', points: [unit.x, unit.y, unit.x, unit.y], cfm, offAxis: 0 };
      return { ...size(s, 'return'), id: `RDS-${z.id}-${i}`, type: 'return', points: [...s.points] };
    };
    const supplyBands = [...foreign, ...(supply?.sections ?? []).map(bandOf)];
    const reaches = returnAir ? returnAir === 'ducted' && grilles.length > 0 : back.some((d) => [0, d.points.length - 2].some((k) => grilles.some((g) => Math.hypot(d.points[k] - g.x, d.points[k + 1] - g.y) <= NEAR_MM / mm)))
      || (back.length > 0 && own.terminals.size > 0 && back.some((d) => /^duct-(return-.*-\d+|.*-r\d+)$/.test(d.id)) && grilles.length > 0);
    if (reaches) {
      const plan = planUnitRoute(input('return', grilles), null, DIRS.filter((d) => d[0] !== dir[0] || d[1] !== dir[1]), (s) => cross(s, supplyBands, 4000 / mm));
      made.push(...(plan?.sections ?? []).map((s, n): DuctSegment => ({ ...size(s, 'return'), id: `duct-${z.id}-${i}-r${n + 1}`, type: 'return', points: [...s.points] })));
    } else {
      const collars = returnAir && grilles.length ? [collarOf(grilles.reduce((a, t) => a + t.cfm, 0))] : back;
      collars.forEach((d) => {
        const reach = Math.max(lengthOf({ points: [d.points[0], d.points[1], d.points[d.points.length - 2], d.points[d.points.length - 1]] }), space.halfWidth + 300 / mm);
        const half = ductWidthMm(d) / 2 / mm;
        const side: Dir = [Math.abs(dir[1]), Math.abs(dir[0])];
        const collar = ([1, -1] as const).map((k) => {
          const end = { x: Math.round(unit.x + side[0] * k * reach), y: Math.round(unit.y + side[1] * k * reach) };
          const s: Section = { type: 'trunk', points: [Math.round(unit.x), Math.round(unit.y), end.x, end.y], cfm: d.cfm, offAxis: 0, half };
          const band = bandOf(s);
          const bad = (boxInRoom(band, z.points) ? 0 : 100) + [...supplyBands, ...others.map((o) => o.box), ...terminals.map((t) => boxAt(t, t.half))].filter((b) => overlaps(band, b)).length * 10;
          // on the side of its grilles when both sides are free
          const toward = grilles.reduce((a, t) => a + (t.x - unit.x) * side[0] + (t.y - unit.y) * side[1], 0) * k;
          return { s, cost: bad + (toward > 0 ? 0 : 1) };
        }).sort((a, b) => a.cost - b.cost)[0].s;
        made.push({ ...d, points: [collar.points[2], collar.points[3], collar.points[0], collar.points[1]] });
      });
    }
    ducts = [...rest, ...made];
    for (const d of made) own.ducts.set(d.id, i);
  }
  return { ...z, ducts };
}

/** Return air of a ducted room: ducts to every return grille, or a collar at the unit that draws from the ceiling void. The supply side stays as it is. Return ducts that do not fit in the room fall back to the collar. */
export function withReturnAir(z: Zone, project: ProjectMetadata, returnAir: ReturnAir): Zone {
  if (!isDucted(z) || !z.diffusers.some(isReturn) || !z.ducts.some((d) => d.type !== 'return')) return z;
  const made = (mode: ReturnAir): Zone => {
    const next = reroute(z, project, ownership(z, project), unitsOf(z).map((_, i) => i), false, mode);
    return { ...z, ducts: [...z.ducts.filter((d) => d.type !== 'return'), ...next.ducts.filter((d) => d.type === 'return')] };
  };
  if (returnAir === 'plenum') return made('plenum');
  const ducted = made('ducted');
  const collar = made('plenum');
  const faults = (q: Zone): number => layoutClashes(q, project).length;
  // a room too narrow for a second duct run keeps the ceiling void as its return path
  return faults(ducted) > faults(collar) ? collar : ducted;
}

/** A wall unit may hang on a wall that is not square to the sheet, so its own corners are checked. */
function wallUnitFits(z: Zone, u: Pos, space: UnitSpace, mm: number): boolean {
  const a = (wallTurn(z, u) * Math.PI) / 180;
  const [fx, fy, w, d] = [Math.sin(a), Math.cos(a), space.halfWidth - 40 / mm, space.halfDepth - 40 / mm];
  return [[w, d], [-w, d], [w, -d], [-w, -d]].every(([s, q]) => isPointInPolygon(u.x + fy * s + fx * q, u.y - fx * s + fy * q, z.points));
}

/** Everything in a room that cannot be built or drawn properly. `rooms`: all rooms of the level. */
export function layoutClashes(z: Zone, project: ProjectMetadata, rooms: readonly Zone[] = [], own: Owned = ownership(z, project)): Clash[] {
  const mm = mmPerPixel(project);
  const out: Clash[] = [];
  const add = (key: string, text: string): void => void out.push({ key, text });
  const space = spaceOf(z, mm);
  const units = unitsOf(z);
  const asTerminals = unitTerminals(z).length > 0;
  const boxes = units.map((u) => {
    const dir = facing(z, u);
    return z.systemType === 'cassette' ? boxAt(u, space.halfWidth, space.halfDepth) : unitBox(u, space, dir);
  });
  const terminals = placed(z, mm).filter((t) => t.ret || !asTerminals);
  boxes.forEach((b, i) => {
    if (z.systemType === 'high-wall' ? !wallUnitFits(z, units[i], space, mm) : !boxInRoom(b, z.points)) add(`unit-room|${i}`, 'The unit would not fit inside the room');
    boxes.forEach((o, j) => j > i && overlaps(b, o) && add(`unit-unit|${i}|${j}`, 'Two units would overlap'));
  });
  terminals.forEach((t, i) => {
    const b = boxAt(t, t.half);
    if (!boxInRoom(b, z.points)) add(`terminal-room|${t.id}`, 'It has to stay inside the room');
    boxes.forEach((o, j) => overlaps(b, o) && add(`terminal-unit|${t.id}|${j}`, 'It would lie on the unit'));
    terminals.slice(i + 1).forEach((o) => overlaps(b, boxAt(o, o.half)) && add(`terminal-terminal|${t.id}|${o.id}`, 'Two air devices would overlap'));
  });
  const outdoor = z.systemType === 'packaged' ? [] : outdoorUnitsOf(z);
  const taken = rooms.filter((r) => r.id !== z.id && r.systemType !== 'packaged').flatMap((r) => outdoorUnitsOf(r).map((o) => condenserBox(r, o, mm)));
  outdoor.forEach((o, i) => {
    const b = condenserBox(z, o, mm);
    const corners = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1], [o.x, o.y]];
    if ([z, ...rooms.filter((r) => r.id !== z.id)].some((r) => corners.some(([x, y]) => isPointInPolygon(x, y, r.points)))) add(`outdoor-room|${i}`, 'An outdoor unit cannot stand inside a room');
    outdoor.slice(i + 1).forEach((q, j) => overlaps(b, condenserBox(z, q, mm)) && add(`outdoor-outdoor|${i}|${i + 1 + j}`, 'Two outdoor units would overlap'));
    if (taken.some((q) => overlaps(b, q))) add(`outdoor-other|${i}`, 'Two outdoor units would overlap');
  });
  if (!isDucted(z)) return out;
  const supply = units.map((_, i) => sectionsOf(z.ducts.filter((d) => d.type !== 'return' && own.ducts.get(d.id) === i), mm));
  units.forEach((u, i) => {
    const fed = terminals.filter((t) => !t.ret && own.terminals.get(t.id) === i);
    const base = { id: String(i), unit: { x: Math.round(u.x), y: Math.round(u.y) }, space, room: z.points, mm, half: () => 0, units: boxes.flatMap((box, j) => (j === i ? [] : [{ id: String(j), box }])) };
    const dir = facing(z, u);
    out.push(...routeClashes({ ...base, what: 'supply', terminals: fed, others: terminals.filter((t) => !fed.includes(t)).map((t) => ({ id: t.id, box: boxAt(t, t.half) })) }, supply[i], dir));
    for (let j = i + 1; j < units.length; j++) if (supply[i].some((s) => supply[j].some((r) => overlaps(bandOf(s), bandOf(r))))) add(`duct-cross|${i}|${j}`, 'Ducts of two units would cross');
    const back = sectionsOf(z.ducts.filter((d) => d.type === 'return' && own.ducts.get(d.id) === i), mm);
    if (back.some((s) => !boxInRoom(bandOf(s), z.points))) add(`return-room|${i}`, 'The return duct would leave the room');
    if (back.some((s) => boxes.some((b, j) => j !== i && overlaps(bandOf(s), b)))) add(`return-unit|${i}`, 'The return duct would run into another unit');
  });
  return out;
}
const condenserBox = (z: Zone, o: Pos, mm: number): Box => {
  const turn = wallTurn(z, o);
  const [w, d] = [CONDENSER.w / 2 / mm, (CONDENSER.w * CONDENSER.ratio) / 2 / mm];
  return turn % 180 ? boxAt(o, d, w) : boxAt(o, w, d);
};

const moved = (list: readonly Pos[] | undefined, i: number, p: Pos): Pos[] | undefined => list?.map((q, j) => (j === i ? { ...q, ...p } : q));
function place(z: Zone, part: HvacPart, p: Pos): Zone {
  if (part.kind === 'terminal') return { ...z, diffusers: z.diffusers.map((d) => (d.id === part.id ? { ...d, ...p } : d)) };
  const i = part.index;
  if (part.kind === 'outdoor') return { ...z, outdoorUnitPositions: z.outdoorUnitPositions?.length ? moved(z.outdoorUnitPositions, i, p) : z.outdoorUnitPositions, ...(i === 0 ? { outdoorUnitPos: p } : {}) };
  const asTerminal = unitTerminals(z)[i];
  if (asTerminal) return place(z, { kind: 'terminal', id: asTerminal.id }, p);
  return { ...z, unitPositions: z.unitPositions?.length ? moved(z.unitPositions, i, p) : z.unitPositions, ...(i === 0 ? { unitPos: p } : {}) };
}
export function partPosition(z: Zone, part: HvacPart): Pos | undefined {
  const q = part.kind === 'terminal' ? z.diffusers.find((d) => d.id === part.id) : part.kind === 'unit' ? unitsOf(z)[part.index] : outdoorUnitsOf(z)[part.index];
  return q && { x: q.x, y: q.y };
}
/** Why a part cannot be moved, if so. */
export function lockedReason(z: Zone, part: HvacPart): string | null {
  const unit = part.kind !== 'terminal' || unitTerminals(z).some((t) => t.id === part.id);
  if (unit && z.isEquipmentLocked) return 'The equipment of this room is locked';
  if (!unit && z.isDiffusersLocked) return 'The diffusers of this room are locked';
  if (part.kind !== 'outdoor' && isDucted(z) && z.isDuctLocked) return 'The ducts of this room are locked';
  return null;
}

/** Point on the nearest wall where a wall unit hangs. */
function onWall(z: Zone, p: Pos, space: UnitSpace): Pos {
  const n = z.points.length;
  const area = Array.from({ length: n / 2 }, (_, i) => z.points[2 * i] * z.points[(2 * i + 3) % n] - z.points[(2 * i + 2) % n] * z.points[2 * i + 1]).reduce((a, b) => a + b, 0);
  let best = { d: Infinity, x: p.x, y: p.y };
  for (let i = 0; i < n; i += 2) {
    const [ax, ay, bx, by] = [z.points[i], z.points[i + 1], z.points[(i + 2) % n], z.points[(i + 3) % n]];
    const l = Math.hypot(bx - ax, by - ay);
    if (l < 2 * space.halfWidth) continue;
    const [dx, dy] = [(bx - ax) / l, (by - ay) / l];
    const t = Math.min(l - space.halfWidth, Math.max(space.halfWidth, (p.x - ax) * dx + (p.y - ay) * dy));
    const inward = area > 0 ? 1 : -1;
    const q = { x: ax + dx * t - dy * inward * space.halfDepth, y: ay + dy * t + dx * inward * space.halfDepth };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < best.d) best = { d, ...q };
  }
  return { x: best.x, y: best.y };
}

/**
 * Starts a move and returns the function that follows the pointer. Every step starts from the room as it was, so the
 * result depends only on where the part is, not on the way it took. `snap`: how close a line has to be to catch the part.
 */
export function beginMove(z: Zone, project: ProjectMetadata, rooms: readonly Zone[], part: HvacPart): (to: Pos, snap?: number) => MoveResult {
  const mm = mmPerPixel(project);
  const own = ownership(z, project);
  const allowed = new Set(layoutClashes(z, project, rooms, own).map((c) => c.key));
  const start = partPosition(z, part) ?? { x: 0, y: 0 };
  const space = spaceOf(z, mm);
  const asUnit = part.kind === 'unit' || (part.kind === 'terminal' && unitTerminals(z).some((t) => t.id === part.id));
  const feeder = part.kind === 'terminal' ? own.terminals.get(part.id) : part.kind === 'unit' ? part.index : undefined;
  const touched = feeder === undefined ? [] : [feeder];
  const wall = z.systemType === 'high-wall' && asUnit;

  const mates: Pos[] = part.kind === 'outdoor'
    ? [z, ...rooms.filter((r) => r.id !== z.id)].flatMap((r) => outdoorUnitsOf(r).filter((_, i) => r.id !== z.id || i !== part.index))
    : [...z.diffusers, ...unitsOf(z)].filter((q) => q.x !== start.x || q.y !== start.y);
  const xs = [...new Set(mates.map((q) => Math.round(q.x)))];
  const ys = [...new Set(mates.map((q) => Math.round(q.y)))];
  let last: MoveResult = { zone: z, at: start, guides: {} };

  const attempt = (p: Pos): { zone: Zone; bad: Clash[] } => {
    const next = place(z, part, p);
    // a unit that turns changes the bands of its neighbours only through its own ducts
    const ownNow: Owned = { ducts: new Map(own.ducts), terminals: own.terminals };
    const zone = touched.length ? reroute(next, project, ownNow, touched) : next;
    return { zone, bad: layoutClashes(zone, project, rooms, ownNow).filter((c) => !allowed.has(c.key)) };
  };
  const near = (list: readonly number[], v: number, r: number): number[] => list.filter((q) => Math.abs(q - v) <= r).sort((a, b) => Math.abs(a - v) - Math.abs(b - v));

  return (to, snap = 0) => {
    const want = wall ? onWall(z, to, space) : to;
    const round = (p: Pos): Pos => ({ x: Math.round(p.x), y: Math.round(p.y) });
    const first = round(wall ? want : { x: near(xs, want.x, snap)[0] ?? want.x, y: near(ys, want.y, snap)[0] ?? want.y });
    const result = (p: Pos, zone: Zone, problem?: string): MoveResult => ({ zone, at: p, problem, guides: wall ? {} : { ...(xs.includes(p.x) ? { x: p.x } : {}), ...(ys.includes(p.y) ? { y: p.y } : {}) } });
    const tried = attempt(first);
    if (!tried.bad.length) return (last = result(first, tried.zone));

    // the nearest place that works, up to 0.8 m away: in line with another part, or beside
    const reach = 800 / mm;
    const list: Pos[] = [round(want)];
    for (const x of [want.x, ...near(xs, want.x, reach).slice(0, 3)]) for (const y of [want.y, ...near(ys, want.y, reach).slice(0, 3)]) list.push(round({ x, y }));
    for (const r of [100, 200, 300, 450, 600, 800]) for (let a = 0; a < 8; a++) list.push(round({ x: want.x + (r / mm) * Math.cos((a * Math.PI) / 4), y: want.y + (r / mm) * Math.sin((a * Math.PI) / 4) }));
    const seen = new Set([`${first.x},${first.y}`]);
    for (const p of list.sort((a, b) => Math.hypot(a.x - want.x, a.y - want.y) - Math.hypot(b.x - want.x, b.y - want.y))) {
      const q = wall ? round(onWall(z, p, space)) : p;
      const key = `${q.x},${q.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const t = attempt(q);
      if (!t.bad.length) return (last = result(q, t.zone, tried.bad[0].text));
    }
    return { ...last, problem: tried.bad[0].text };
  };
}

/**
 * New load for a room whose parts were placed by hand: they stay, the air devices and ducts get new sizes. `before` and
 * `after` are the airflows of the room; the flows are always scaled from the first ones, so typing a number never adds up errors.
 */
export function keepLayout(z: Zone, project: ProjectMetadata, before: number, after: number): Zone {
  const base = z.manualLayout?.base ?? { supplyCfm: before, cfm: Object.fromEntries([...z.diffusers, ...z.ducts.filter((d) => d.type === 'return')].map((d) => [d.id, d.cfm])) };
  if (!(base.supplyCfm > 0) || !(after > 0)) return z;
  const flow = (d: { id: string; cfm: number }): number => Math.max(1, Math.round((base.cfm[d.id] ?? d.cfm) * (after / base.supplyCfm)));
  const nc = z.targetNc ?? 30;
  const asUnits = unitTerminals(z).length > 0;
  const diffusers = z.diffusers.map((d) => {
    const cfm = flow(d);
    if (cfm === d.cfm || asUnits) return { ...d, cfm };
    const pick = selectBestDiffuserFromCatalog(cfm, nc);
    return { ...d, cfm, size: pick.faceDimension, actualNc: pick.actualNc, deltaPInWg: pick.deltaPInWg, ...(isReturn(d) ? {} : { throwT50Ft: pick.throwT50Ft }) };
  });
  const next: Zone = { ...z, manualLayout: { base }, diffusers };
  if (!isDucted(z)) return next;
  const size = sizer(next, project, true);
  // a return collar takes its size from its own airflow
  next.ducts = z.ducts.map((d) => {
    if (d.type !== 'return' || base.cfm[d.id] === undefined) return d;
    const cfm = flow(d);
    return { ...d, ...size({ type: 'trunk', points: [0, 0, 0, 0], cfm, offAxis: 0 }, 'return') };
  });
  return reroute(next, project, ownership(z, project), unitsOf(next).map((_, i) => i), true);
}

/** After the outline of a room changed: parts that are now outside go back in and the ducts follow. */
export function refitZone(z: Zone, project: ProjectMetadata): Zone {
  if (!unitsOf(z).length && !z.diffusers.length) return z;
  const mm = mmPerPixel(project);
  const xs = z.points.filter((_, i) => i % 2 === 0);
  const ys = z.points.filter((_, i) => i % 2 === 1);
  const own = ownership(z, project);
  const inside = (p: Pos, box: (q: Pos) => Box): Pos => {
    if (boxInRoom(box(p), z.points)) return p;
    const step = 150 / mm;
    let best = { d: Infinity, x: p.x, y: p.y };
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) {
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < best.d && boxInRoom(box({ x, y }), z.points)) best = { d, x: Math.round(x), y: Math.round(y) };
      }
    }
    return { x: best.x, y: best.y };
  };
  const space = spaceOf(z, mm);
  const asUnits = new Set(unitTerminals(z).map((t) => t.id));
  let next: Zone = { ...z, diffusers: z.diffusers.map((d) => ({ ...d, ...(asUnits.has(d.id) ? {} : inside(d, (q) => boxAt(q, terminalWidthMm(d.size) / 2 / mm))) })) };
  unitsOf(z).forEach((u, i) => {
    const to = z.systemType === 'high-wall' ? onWall(z, u, space) : inside(u, (q) => unitBox(q, space, facing(z, u)));
    next = place(next, { kind: 'unit', index: i }, { x: Math.round(to.x), y: Math.round(to.y) });
  });
  return reroute(next, project, own, unitsOf(next).map((_, i) => i));
}
