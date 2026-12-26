/** Moving heads, the riser, extinguishers, the FDC, the pump room and the tank by hand: the pipes follow, invalid places are refused. */
import nodeAssert from 'node:assert';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { autoRiserPoint } from '../fireProtection/floor/riserPlacement';
import { levelExtinguishers } from '../fireProtection/floor/extinguisherLayout';
import { checkRoomHeads, headRulesFor } from '../fireProtection/floor/sprinklerLayout';
import { addExtinguisher, addSystem, registerFloorFinishedHook, setFloorFinished, setPumpRoom, setTank } from '../fireProtection/project/fireProjectModel';
import { polygonBounds } from '../fireProtection/project/levelGeometry';
import { headClearance, moveFirePart, withLivePiping } from '../fireProtection/project/moveParts';
import type { FireProject, Id, Level } from '../fireProtection/project/fireProjectTypes';
import { buildFixture } from './fireProjectFixture';

const { project, ids } = buildFixture();
const lvl = (p: FireProject, id: Id = ids.gf): Level => p.levels.find((l) => l.id === id)!;
const mpu = lvl(project).drawing!.metresPerUnit;
const m = (v: number): number => v / mpu;
const room = lvl(project).rooms.filter((r) => r.protection === 'sprinkler').sort((a, b) => b.sprinklers.length - a.sprinklers.length)[0];
const head = room.sprinklers[0];
const part = { kind: 'head', roomId: room.id, headId: head.id } as const;
const headAt = (p: FireProject): { x: number; y: number } => lvl(p).rooms.find((r) => r.id === room.id)!.sprinklers.find((h) => h.id === head.id)!;
const pipesOf = (p: FireProject): { x: number; y: number }[] => withLivePiping(p, ids.gf).levels.find((l) => l.id === ids.gf)!.generated.floorPiping!.systems.flatMap((s) => s.nodes.filter((n) => n.kind === 'head'));

// a head moves and the pipe goes to its new place
const r1 = moveFirePart(project, ids.gf, part, { x: head.x + m(0.3), y: head.y + m(0.2) });
nodeAssert(r1.moved && !r1.problem, r1.problem);
nodeAssert(Math.abs(headAt(r1.project).x - head.x - m(0.3)) < 1e-6);
nodeAssert(pipesOf(r1.project).some((n) => Math.hypot(n.x - headAt(r1.project).x, n.y - headAt(r1.project).y) < m(0.01)), 'a pipe ends at the moved head');
nodeAssert.strictEqual(lvl(r1.project).generated.floorPiping, lvl(project).generated.floorPiping, 'the project keeps its own piping until the floor is finished');
nodeAssert(headClearance(r1.project, ids.gf, room.id, head.id)!.wallM > 0);

// far outside: refused; on another head: put beside it, at the NFPA 13 distance
nodeAssert(moveFirePart(project, ids.gf, part, { x: m(-50), y: m(-50) }).project === project);
const r2 = moveFirePart(project, ids.gf, part, { x: head.x, y: polygonBounds(room.polygon).minY });
nodeAssert(r2.problem && (!r2.moved || headClearance(r2.project, ids.gf, room.id, head.id)!.wallM > 0.09));

// the riser stays in a stair
const riser = autoRiserPoint(project, ids.gf)!;
nodeAssert(!moveFirePart(project, ids.gf, { kind: 'riser' }, { x: m(-50), y: m(-50) }).moved);
const stair = polygonBounds(lvl(project).stairAreas.find((s) => s.id === riser.stairId)!.polygon);
const r3 = moveFirePart(project, ids.gf, { kind: 'riser' }, { x: (stair.minX + stair.maxX) / 2, y: (stair.minY + stair.maxY) / 2 });
nodeAssert(r3.moved && !r3.problem && lvl(r3.project).riser?.manual);

// an extinguisher snaps to a wall and stays in the building
let p = addSystem(project, ids.gf, { kind: 'extinguishers' }).project;
p = addExtinguisher(p, ids.gf, { x: head.x, y: head.y }).project;
const fe = levelExtinguishers(p, ids.gf)[0];
nodeAssert(moveFirePart(p, ids.gf, { kind: 'fe', id: fe.id }, { x: head.x, y: head.y }).moved);
nodeAssert(!moveFirePart(p, ids.gf, { kind: 'fe', id: fe.id }, { x: m(-50), y: 0 }).moved);
// the FDC stays outside
nodeAssert(moveFirePart(p, ids.gf, { kind: 'fdc' }, { x: m(-5), y: m(-5) }).project.fdc?.manual);

// the pump room and the tank move as a whole and never overlap
let q = setPumpRoom(project, ids.gf, { origin: { x: m(100), y: m(-60) }, angleRad: 0, lengthM: 8, widthM: 15 });
q = setTank(q, ids.gf, { origin: { x: m(85), y: m(-60) }, angleRad: 0, lengthM: 10, widthM: 15 });
const t = moveFirePart(q, ids.gf, { kind: 'tank' }, { x: m(-3), y: m(1) });
nodeAssert(t.moved && Math.abs(t.project.tank!.rect.origin.x - m(82)) < 1e-6);
nodeAssert(moveFirePart(q, ids.gf, { kind: 'tank' }, { x: m(12), y: 0 }).project === q);
const pr = moveFirePart(q, ids.gf, { kind: 'pumpRoom' }, { x: m(4), y: 0 }).project.pumpRoom;
nodeAssert(Math.abs(pr.rect!.origin.x - m(104)) < 1e-6);
pr.roomPolygon!.forEach((v, i) => nodeAssert(Math.abs(v - q.pumpRoom.roomPolygon![i] - (i % 2 ? 0 : m(4))) < 1e-6));

// a finished floor is read-only
const unregister = registerFloorFinishedHook(floorFinishedHook);
const done = setFloorFinished(project, ids.gf, true);
unregister();
nodeAssert(moveFirePart(done, ids.gf, part, { x: head.x + m(0.3), y: head.y }).problem?.includes('finished'));

// random moves: heads keep their distances and every piping step can be made
{
  let seed = 5;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let z = project;
  const rooms = lvl(z).rooms.filter((r) => r.protection === 'sprinkler' && r.sprinklers.length);
  for (let i = 0; i < 80; i++) {
    const r = rooms[Math.floor(rnd() * rooms.length)];
    const now = lvl(z).rooms.find((x) => x.id === r.id)!;
    const h = now.sprinklers[Math.floor(rnd() * now.sprinklers.length)];
    const b = polygonBounds(r.polygon);
    z = moveFirePart(z, ids.gf, { kind: 'head', roomId: r.id, headId: h.id }, { x: b.minX + rnd() * (b.maxX - b.minX), y: b.minY + rnd() * (b.maxY - b.minY) }).project;
    const bad = checkRoomHeads(now, lvl(z).rooms.find((x) => x.id === r.id)!.sprinklers, mpu, headRulesFor(r, 'wet', z.settings)).map((v) => v.code);
    nodeAssert(!bad.includes('HEAD_OUTSIDE_ROOM') && !bad.includes('WALL_MIN') && !bad.includes('HEAD_MIN_SEPARATION'), bad.join());
    if (i % 8 === 0) {
      const live = floorFinishedHook(z, ids.gf)!;
      for (const s of lvl(live).generated.floorPiping!.systems) for (const n of s.nodes) nodeAssert(Number.isFinite(n.x) && Number.isFinite(n.y));
    }
  }
}
console.log('fireMoveParts: all tests passed');
