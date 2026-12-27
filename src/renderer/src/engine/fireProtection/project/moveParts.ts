/**
 * Moving a part on a fire level by hand. Every step gives a whole project, so the pipes, sizes, checks and coverage are made
 * again by the same code as before. A place that the part cannot have is refused, or replaced by the nearest valid place.
 */
import { headRulesFor } from '../floor/sprinklerLayout';
import { floorFinishedHook } from '../floor/floorPiping';
import { FireProjectError, moveAgentNozzle, moveExtinguisher, moveHead, resolveLevel, setAgentCylinder, setFdc, setRiserPoint } from './fireProjectModel';
import { pointInPolygon, polygonsOverlap } from './levelGeometry';
import { rectCorners } from './pumpRoomPlacement';
import type { FireProject, Id, RectPlacement } from './fireProjectTypes';

export type FirePart =
  | { kind: 'head'; roomId: Id; headId: Id }
  | { kind: 'riser' }
  | { kind: 'cyl'; roomId: Id }
  | { kind: 'noz'; roomId: Id; index: number }
  | { kind: 'fe'; id: Id }
  | { kind: 'fdc' }
  | { kind: 'pumpRoom' }
  | { kind: 'tank' };
interface Pt { x: number; y: number }
export interface FireMove {
  /** The project with the part moved; the one given when the place is refused. */
  project: FireProject;
  moved: boolean;
  problem?: string;
}

/** A part jumps at most this far to the nearest valid place. */
const REACH_M = 1;
const STEP_M = 0.1;
/** Clear distance of a gaseous nozzle and a cylinder from the walls. */
const NOZZLE_WALL_M = 0.3;
const CYLINDER_WALL_M = 0.2;

function wallDistance(p: Pt, poly: readonly number[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    const [ax, ay] = [poly[i], poly[i + 1]];
    const [bx, by] = [poly[(i + 2) % poly.length], poly[(i + 3) % poly.length]];
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - ax) * (bx - ax) + (p.y - ay) * (by - ay)) / l2)) : 0;
    d = Math.min(d, Math.hypot(p.x - ax - t * (bx - ax), p.y - ay - t * (by - ay)));
  }
  return d;
}

/** `to`, or the nearest place around it that has no problem. */
function settle(to: Pt, mpu: number, problem: (p: Pt) => string | null): { at: Pt; problem?: string } | { problem: string } {
  const first = problem(to);
  if (!first) return { at: to };
  for (let r = STEP_M; r <= REACH_M + 1e-9; r += STEP_M) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / STEP_M));
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const at = { x: to.x + (r / mpu) * Math.cos(a), y: to.y + (r / mpu) * Math.sin(a) };
      if (!problem(at)) return { at, problem: first };
    }
  }
  return { problem: first };
}

const shifted = (r: RectPlacement, d: Pt): RectPlacement => ({ ...r, origin: { x: r.origin.x + d.x, y: r.origin.y + d.y } });
const shiftedPoly = (q: readonly number[], d: Pt): number[] => q.map((v, i) => v + (i % 2 ? d.y : d.x));

/** Outline of the pump room or the tank on its level; null when it stands on the pump room's own drawing (then "Align" moves it). */
export function placedOutline(p: FireProject, levelId: Id, kind: 'pumpRoom' | 'tank'): number[] | null {
  const mpu = resolveLevel(p, levelId).drawing?.metresPerUnit ?? 0.001;
  if (kind === 'tank') {
    if (!p.tank || p.tank.levelId !== levelId || (p.tank.onPumpRoomDrawing && p.pumpRoom.alignment)) return null;
    return p.tank.polygon ?? rectCorners(p.tank.rect, mpu);
  }
  if (p.pumpRoom.levelId !== levelId || p.pumpRoom.alignment || !p.pumpRoom.rect) return null;
  return p.pumpRoom.roomPolygon ?? rectCorners(p.pumpRoom.rect, mpu);
}

function moveRect(p: FireProject, levelId: Id, kind: 'pumpRoom' | 'tank', d: Pt): FireMove {
  if (p.status === 'finished') throw new FireProjectError('The project is finished; untick Project finished to move this.');
  const own = placedOutline(p, levelId, kind);
  if (!own) throw new FireProjectError('This stands on the pump room drawing; use Align to move it.');
  const other = placedOutline(p, levelId, kind === 'tank' ? 'pumpRoom' : 'tank');
  const poly = shiftedPoly(own, d);
  if (other && polygonsOverlap(poly, other) && !polygonsOverlap(own, other)) return { project: p, moved: false, problem: 'The pump room and the tank would overlap.' };
  const rl = resolveLevel(p, levelId);
  const onto = [...rl.rooms, ...rl.stairAreas].find((r) => r.polygon.length >= 6 && polygonsOverlap(poly, r.polygon) && !polygonsOverlap(own, r.polygon));
  if (onto) return { project: p, moved: false, problem: `That place is taken by ${'name' in onto ? onto.name : onto.tag}.` };
  // the riser and the feed main start here
  const generated = p.generated.riser ? { ...p.generated, stale: true } : p.generated;
  if (kind === 'tank') return { project: { ...p, generated, tank: { ...p.tank!, rect: shifted(p.tank!.rect, d), polygon: p.tank!.polygon ? poly : p.tank!.polygon } }, moved: true };
  const pr = p.pumpRoom;
  return { project: { ...p, generated, pumpRoom: { ...pr, rect: shifted(pr.rect!, d), roomPolygon: pr.roomPolygon ? poly : null } }, moved: true };
}

/** Moves a part to `to` (drawing units). For the pump room and the tank `to` is the distance from the place in `p`. */
export function moveFirePart(p: FireProject, levelId: Id, part: FirePart, to: Pt): FireMove {
  try {
    const rl = resolveLevel(p, levelId);
    const mpu = rl.drawing?.metresPerUnit ?? 0.001;
    const roomOf = (id: Id): (typeof rl.rooms)[number] | undefined => rl.rooms.find((r) => r.id === id);
    const place = (problem: (q: Pt) => string | null, put: (q: Pt) => FireProject): FireMove => {
      const s = settle(to, mpu, problem);
      return 'at' in s ? { project: put(s.at), moved: true, problem: s.problem } : { project: p, moved: false, problem: s.problem };
    };
    switch (part.kind) {
      case 'head': {
        const room = roomOf(part.roomId);
        if (!room) return { project: p, moved: false };
        const sys = rl.systems.find((s) => s.id === room.systemId);
        const rules = headRulesFor(room, sys?.kind === 'sprinkler' ? sys.systemType : null, p.settings);
        const others = rl.rooms.flatMap((r) => (r.protection === 'sprinkler' ? r.sprinklers : [])).filter((h) => h.id !== part.headId);
        return place((q) => {
          if (!pointInPolygon(q.x, q.y, room.polygon)) return 'A head must stay in its room.';
          if (wallDistance(q, room.polygon) * mpu < rules.minWallM - 1e-6) return `A head must be at least ${Math.round(rules.minWallM * 1000)} mm from the wall (NFPA 13).`;
          if (others.some((h) => pointInPolygon(h.x, h.y, room.polygon) && Math.hypot(h.x - q.x, h.y - q.y) * mpu < rules.minSeparationM - 1e-6)) return `Heads must be at least ${rules.minSeparationM.toFixed(2)} m apart (NFPA 13).`;
          return null;
        }, (q) => moveHead(p, levelId, part.roomId, part.headId, q));
      }
      case 'riser':
        return place((q) => (rl.stairAreas.some((s) => s.polygon.length >= 6 && pointInPolygon(q.x, q.y, s.polygon) && wallDistance(q, s.polygon) * mpu >= 0.15) ? null : 'The floor valve riser must stay in a stair.'), (q) => setRiserPoint(p, levelId, q));
      case 'noz': {
        const room = roomOf(part.roomId);
        if (!room) return { project: p, moved: false };
        return place((q) => (pointInPolygon(q.x, q.y, room.polygon) && wallDistance(q, room.polygon) * mpu >= NOZZLE_WALL_M ? null : `A nozzle must stay in its room, ${NOZZLE_WALL_M * 1000} mm from the wall.`), (q) => moveAgentNozzle(p, levelId, part.roomId, part.index, q));
      }
      case 'cyl':
        return place((q) => (rl.rooms.some((r) => pointInPolygon(q.x, q.y, r.polygon) && wallDistance(q, r.polygon) * mpu >= CYLINDER_WALL_M) ? null : 'The cylinders must stand in a room.'), (q) => setAgentCylinder(p, levelId, part.roomId, q));
      case 'fe': {
        const inside = rl.rooms.some((r) => pointInPolygon(to.x, to.y, r.polygon) || wallDistance(to, r.polygon) * mpu < 1);
        if (!inside) return { project: p, moved: false, problem: 'An extinguisher must stay in the building.' };
        return { project: moveExtinguisher(p, levelId, part.id, to), moved: true };
      }
      case 'fdc':
        return place((q) => (rl.rooms.some((r) => pointInPolygon(q.x, q.y, r.polygon)) ? 'The fire department connection must be on the outside of the building.' : null), (q) => setFdc(p, levelId, q));
      default:
        return moveRect(p, levelId, part.kind, to);
    }
  } catch (e) {
    return { project: p, moved: false, problem: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The level with its floor piping made from the present heads, for a level that is still open: the canvas shows the pipes follow
 * a moved head at once. The project itself keeps the piping of the last "Floor finished".
 */
export function withLivePiping(p: FireProject, levelId: Id): FireProject {
  const l = p.levels.find((q) => q.id === levelId);
  if (!l || l.typicalOf !== null || l.status === 'finished') return p;
  if (!l.stairAreas.length || !l.rooms.some((r) => r.protection === 'sprinkler' && r.systemId && r.sprinklers.length)) return p;
  try {
    return floorFinishedHook(p, levelId) ?? p;
  } catch {
    return p;
  }
}

/** Distances of a head to the nearest wall and the nearest other head of its room, m. */
export function headClearance(p: FireProject, levelId: Id, roomId: Id, headId: Id): { wallM: number; headM: number } | null {
  const rl = resolveLevel(p, levelId);
  const room = rl.rooms.find((r) => r.id === roomId);
  const h = room?.sprinklers.find((q) => q.id === headId);
  if (!room || !h) return null;
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  return { wallM: wallDistance(h, room.polygon) * mpu, headM: Math.min(...room.sprinklers.filter((q) => q !== h).map((q) => Math.hypot(q.x - h.x, q.y - h.y))) * mpu };
}
