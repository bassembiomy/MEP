/**
 * Acceptance tests — pump room & tank drawn in the project tree: model, placement geometry, adapter,
 * project file and overlay. Run: npx tsx <file>
 */
import {
  createFireProject,
  addLevel,
  setDrawing,
  addRoom,
  addSystem,
  makeTypical,
  setFloorFinished,
  addStairArea,
  setProjectFinished,
  setPumpRoom,
  updatePumpRoom,
  removePumpRoom,
  setTank,
  updateTank,
  removeTank
} from '../fireProtection/project/fireProjectModel';
import {
  rectCorners,
  resolveTankWall,
  resolveTankPlacement,
  givenPumpRoomDims,
  suctionRoute,
  pumpRoomOverlay
} from '../fireProtection/project/pumpRoomPlacement';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { serializeFireProject, parseFireProjectFile } from '../fireProtection/project/projectFile';
import { pointInPolygon } from '../fireProtection/project/levelGeometry';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import type { FireProject, Id, RectPlacement } from '../fireProtection/project/fireProjectTypes';
import { assert, assertThrows, rect, text, mmDrawing } from './fireProjectFixture';

const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

/** B1 (−3.5), GF (0, ftf 4), L1 (4) typical L2 (7.5), Roof (11) — mm drawings 60 × 30 m. */
function project(): { p: FireProject; b1: Id; gf: Id; l1: Id; l2: Id; roof: Id } {
  let p = createFireProject({ name: 'PR' });
  const ids: Record<string, Id> = {};
  for (const [name, el, ftf, roof] of [
    ['B1', -3.5, 3.5, false],
    ['GF', 0, 4, false],
    ['L1', 4, 3.5, false],
    ['L2', 7.5, 3.5, false],
    ['Roof', 11, 0, true]
  ] as const) {
    const r = addLevel(p, { name, elevationM: el, floorToFloorM: ftf, isRoof: roof });
    p = r.project;
    ids[name] = r.id;
  }
  for (const n of ['B1', 'GF', 'L1', 'Roof']) p = setDrawing(p, ids[n], mmDrawing(`${n}.dxf`, [text(1000, 1000, 'X')]));
  p = makeTypical(p, ids.L1, [ids.L2]);
  return { p, b1: ids.B1, gf: ids.GF, l1: ids.L1, l2: ids.L2, roof: ids.Roof };
}

/** Rotate a placement about the drawing origin. */
function rot(r: RectPlacement, a: number): RectPlacement {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { ...r, origin: { x: r.origin.x * c - r.origin.y * s, y: r.origin.x * s + r.origin.y * c }, angleRad: r.angleRad + a };
}

const ROOM: RectPlacement = { origin: { x: 10000, y: 0 }, angleRad: 0, lengthM: 14, widthM: 7 };
const TANK_WEST: RectPlacement = { origin: { x: 0, y: 0 }, angleRad: 0, lengthM: 9.6, widthM: 7 }; // right edge 0.4 m from the room
const TANK_NORTH: RectPlacement = { origin: { x: 10000, y: 7300 }, angleRad: 0, lengthM: 14, widthM: 5 };
/** Fits SIMPLE_FIRE_INPUT's pump set (minimum 6.5 m ⟂ tank wall × 13.8 m along it). */
const ROOM_FIT: RectPlacement = { origin: { x: 10000, y: 0 }, angleRad: 0, lengthM: 8, widthM: 15 };
const TANK_BIG: RectPlacement = { origin: { x: 0, y: 0 }, angleRad: 0, lengthM: 9.6, widthM: 15 };
const TANK_REMOTE: RectPlacement = { origin: { x: -20000, y: 0 }, angleRad: 0, lengthM: 9.6, widthM: 7 };

// 1. Geometry helpers
{
  const c = rectCorners({ origin: { x: 100, y: 200 }, angleRad: Math.PI / 2, lengthM: 2, widthM: 1 }, 0.001);
  const exp = [100, 200, 100, 2200, -900, 2200, -900, 200];
  assert(c.every((v, i) => near(v, exp[i], 1e-6)), `corners c0..c3 anticlockwise: ${c.map((v) => v.toFixed(1)).join(',')}`);
  console.log('✓ rect corners');
}

// 2. Placing the pump room — auto sprinklers, guards
{
  const { p: p0, gf, l2 } = project();
  let p = setPumpRoom(p0, gf, ROOM);
  assert(p.pumpRoom.levelId === gf && p.pumpRoom.rect !== null, 'pump room placed');
  assert(p.pumpRoom.clearHeightM === null && p.pumpRoom.tankWall === 'auto' && p.pumpRoom.mirror === false, 'defaults');
  const auto = p.pumpRoom.systems.filter((s) => s.kind === 'sprinkler');
  assert(auto.length === 1 && auto[0].kind === 'sprinkler' && auto[0].systemType === 'wet' && auto[0].autoAdded === true, 'NFPA 20/13 wet sprinklers auto-added');
  assert(auto[0].name === 'Pump room sprinklers', 'name');
  p = setPumpRoom(p, gf, { ...ROOM, lengthM: 15 });
  assert(p.pumpRoom.systems.filter((s) => s.kind === 'sprinkler').length === 1 && p.pumpRoom.rect!.lengthM === 15, 'replace, no duplicate system');
  p = updatePumpRoom(p, { clearHeightM: 4.2, tankWall: 1, mirror: true });
  assert(p.pumpRoom.clearHeightM === 4.2 && p.pumpRoom.tankWall === 1 && p.pumpRoom.mirror, 'update');
  p = addSystem(p, 'pumpRoom', { kind: 'co2', name: 'User system' }).project;
  p = removePumpRoom(p);
  assert(p.pumpRoom.rect === null && p.pumpRoom.levelId === null, 'removed');
  assert(p.pumpRoom.systems.length === 1 && p.pumpRoom.systems[0].name === 'User system', 'auto system removed, user system kept');

  // a user sprinkler system already in the pump room → nothing auto-added
  let q = addSystem(p0, 'pumpRoom', { kind: 'sprinkler', systemType: 'wet', name: 'Mine' }).project;
  q = setPumpRoom(q, gf, ROOM);
  assert(q.pumpRoom.systems.length === 1 && q.pumpRoom.systems[0].name === 'Mine', 'existing sprinkler system respected');

  assertThrows(() => setPumpRoom(p0, l2, ROOM), /typical/i, 'covered level refused');
  assertThrows(() => setPumpRoom(p0, 'nope', ROOM), /level/i, 'unknown level');
  const noDrawing = addLevel(p0, { name: 'B2', elevationM: -7 });
  assertThrows(() => setPumpRoom(noDrawing.project, noDrawing.id, ROOM), /drawing/i, 'level without a drawing refused');
  console.log('✓ pump room model');
}

// 3. Tank model, placement auto, guards
{
  const { p: p0, gf, b1, roof } = project();
  let p = setTank(p0, gf, TANK_WEST);
  const t = p.tank!;
  assert(t.levelId === gf && t.availableHeightM === null && t.placement === 'auto' && t.floorOffsetM === 0, 'tank defaults');
  assert(t.compartments === 2 && t.materialOverride === null, 'two compartments, auto material');
  assert(resolveTankPlacement(p) === 'ground', 'GF → ground');
  assert(resolveTankPlacement(setTank(p0, b1, TANK_WEST)) === 'underground', 'B1 → underground');
  assert(resolveTankPlacement(setTank(p0, roof, TANK_WEST)) === 'elevated-roof', 'roof → elevated-roof');
  p = updateTank(p, { placement: 'underground', materialOverride: 'steel-bolted', compartments: 1, availableHeightM: 4.5, floorOffsetM: -1 });
  assert(resolveTankPlacement(p) === 'underground' && p.tank!.materialOverride === 'steel-bolted' && p.tank!.compartments === 1, 'tank update');
  p = removeTank(p);
  assert(p.tank === null, 'tank removed');

  // project finished → locked
  let f = setPumpRoom(setTank(p0, gf, TANK_WEST), gf, ROOM);
  f = addRoom(f, gf, { polygon: rect(30000, 10000, 5000, 5000), roomTypeId: 'office' }).project;
  f = addSystem(f, gf, { kind: 'sprinkler', systemType: 'wet' }).project;
  f = addStairArea(f, gf, { polygon: rect(40000, 0, 4000, 6000) }).project;
  for (const lv of f.levels.filter((l) => l.typicalOf === null)) {
    if (lv.rooms.length === 0) {
      f = addRoom(f, lv.id, { polygon: rect(30000, 10000, 5000, 5000), roomTypeId: 'office' }).project;
      f = addSystem(f, lv.id, { kind: 'sprinkler', systemType: 'wet' }).project;
    }
    // sub-project 3: a sprinklered floor needs a stair for its riser
    if (lv.stairAreas.length === 0) f = addStairArea(f, lv.id, { polygon: rect(40000, 0, 4000, 6000) }).project;
    f = setFloorFinished(f, lv.id, true);
  }
  f = setProjectFinished(f, true);
  assertThrows(() => setTank(f, gf, TANK_NORTH), /finished/i, 'tank locked when project finished');
  assertThrows(() => updatePumpRoom(f, { mirror: true }), /finished/i, 'pump room locked when project finished');
  assertThrows(() => removePumpRoom(f), /finished/i, 'remove locked');
  console.log('✓ tank model');
}

// 4. Tank wall, dimensions, suction route
{
  const { p: p0, gf, b1 } = project();
  const base = setPumpRoom(p0, gf, ROOM);
  assert(resolveTankWall(base) === 3, 'no tank → edge 3');
  assert(givenPumpRoomDims(base)!.clearHeightMm === 3500, 'clear height = ftf 4 − 0.5');

  const west = setTank(base, gf, TANK_WEST);
  assert(resolveTankWall(west) === 3, 'tank to the west → edge 3');
  let d = givenPumpRoomDims(west)!;
  assert(d.lengthMm === 14000 && d.widthMm === 7000, `length ⟂ tank wall: ${d.lengthMm} × ${d.widthMm}`);
  let route = suctionRoute(west)!;
  assert(route.adjacent && route.lengthM === 0 && route.elbows90 === 0 && route.points.length === 4, 'adjacent → straight through the wall');

  const north = setTank(base, gf, TANK_NORTH);
  assert(resolveTankWall(north) === 2, 'tank to the north → edge 2');
  d = givenPumpRoomDims(north)!;
  assert(d.lengthMm === 7000 && d.widthMm === 14000, `north tank swaps axes: ${d.lengthMm} × ${d.widthMm}`);
  assert(suctionRoute(north)!.adjacent, 'north tank adjacent (0.3 m)');

  const forced = updatePumpRoom(west, { tankWall: 0 });
  assert(resolveTankWall(forced) === 0 && givenPumpRoomDims(forced)!.lengthMm === 7000, 'override tank wall');

  const remote = setTank(base, gf, TANK_REMOTE);
  route = suctionRoute(remote)!;
  assert(!route.adjacent && near(route.lengthM, 20.4, 0.01) && route.elbows90 === 2, `remote: L route 20.4 m, 2 elbows (got ${route.lengthM})`);

  const below = setTank(base, b1, TANK_WEST);
  route = suctionRoute(below)!;
  assert((!route.adjacent && near(route.lengthM, 0.4 + 3.5, 0.01) && route.elbows90 === 4), `other level: horizontal 0.4 + vertical 3.5, 4 elbows (got ${route.lengthM}, ${route.elbows90})`);

  // rotation invariance
  const a = Math.PI / 6;
  const rp = setTank(setPumpRoom(p0, gf, rot(ROOM, a)), gf, rot(TANK_WEST, a));
  assert(resolveTankWall(rp) === 3, 'rotated: edge 3');
  d = givenPumpRoomDims(rp)!;
  assert(d.lengthMm === 14000 && d.widthMm === 7000, 'rotated: same dims');
  assert(suctionRoute(rp)!.adjacent, 'rotated: adjacent');
  assert(suctionRoute(p0) === null, 'no pump room → no route');
  console.log('✓ tank wall, dims, suction route');
}

// 5. Adapter
{
  const { p: p0, gf, b1 } = project();
  const p = setTank(setPumpRoom(p0, gf, ROOM), gf, TANK_WEST);
  const input = treeToFireInput(p);
  assert(JSON.stringify(input.givenPumpRoom) === JSON.stringify({ lengthMm: 14000, widthMm: 7000, clearHeightMm: 3500 }), `givenPumpRoom ${JSON.stringify(input.givenPumpRoom)}`);
  assert(JSON.stringify(input.givenTank) === JSON.stringify({ footprintLengthM: 9.6, footprintWidthM: 7, availableHeightM: 3.7, material: 'auto' }), `givenTank ${JSON.stringify(input.givenTank)}`);
  assert(input.tankPlacement === 'ground' && input.twoCompartments === true, 'placement & compartments');
  assert(input.tankFloorAbovePumpRoomFloorM === 0 && input.suctionExtra === undefined, 'same level, adjacent');
  assert(input.building!.pumpRoomFloorElevationM === 0, 'pump room on GF');

  const r2 = treeToFireInput(updateTank(setTank(setPumpRoom(p0, gf, ROOM), b1, TANK_REMOTE), { materialOverride: 'reinforced-concrete', compartments: 1, floorOffsetM: -0.5 }));
  assert(r2.tankPlacement === 'underground' && r2.givenTank!.material === 'reinforced-concrete' && r2.twoCompartments === false, 'B1 tank: underground, RC override, 1 compartment');
  assert(near(r2.tankFloorAbovePumpRoomFloorM!, -4.0), 'tank floor −3.5 − 0.5 relative to GF');
  assert(near(r2.suctionExtra!.lengthFt, (20.4 + 4.0) * 3.28084, 0.05) && r2.suctionExtra!.elbows90 === 4, `remote suction extra ${JSON.stringify(r2.suctionExtra)}`);

  const none = treeToFireInput(p0);
  assert(none.givenPumpRoom === undefined && none.givenTank === undefined && none.suctionExtra === undefined, 'nothing drawn → nothing given');
  console.log('✓ adapter');
}

// 6. Project file
{
  const { p: p0, gf } = project();
  const p = setTank(setPumpRoom(p0, gf, ROOM), gf, TANK_WEST);
  assert(JSON.stringify(parseFireProjectFile(serializeFireProject(p))) === JSON.stringify(p), 'round trip');
  const old = JSON.parse(serializeFireProject(p0));
  delete old.tank;
  old.pumpRoom = { levelId: null, systems: [] };
  const opened = parseFireProjectFile(JSON.stringify(old));
  assert(opened.tank === null && opened.pumpRoom.rect === null && opened.pumpRoom.clearHeightM === null, 'sub-project-1 file → defaults');
  assert(opened.pumpRoom.tankWall === 'auto' && opened.pumpRoom.mirror === false, 'defaults (2)');
  console.log('✓ project file');
}

// 7. Overlay
{
  const { p: p0, gf } = project();
  for (const angle of [0, Math.PI / 6]) {
    // tank 9.6 × 15 m beside the 15 m tank wall, 6 m available → GRP holds the 220 m³
    const p = updateTank(setTank(setPumpRoom(p0, gf, rot(ROOM_FIT, angle)), gf, rot(TANK_BIG, angle)), { availableHeightM: 6 });
    const result = designFireProtectionSystem(treeToFireInput(p));
    const prims = pumpRoomOverlay(p, result);
    assert(prims.length > 20 && prims.every((x) => x.levelId === gf), 'overlay on the pump-room level');
    const roomPoly = rectCorners(rot(ROOM_FIT, angle), 0.001);
    const tankPoly = rectCorners(rot(TANK_BIG, angle), 0.001);
    const tol = (poly: number[], x: number, y: number, maxOut = 60) => {
      if (pointInPolygon(x, y, poly)) return true;
      for (let i = 0; i < poly.length; i += 2) {
        const ax = poly[i], ay = poly[i + 1], bx = poly[(i + 2) % poly.length], by = poly[(i + 3) % poly.length];
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        if (Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay))) < maxOut) return true;
      }
      return false;
    };
    const pts = (layer: string) => prims.filter((x) => x.layer === layer).flatMap((x) => {
      const out: [number, number][] = [];
      for (let i = 0; i + 1 < (x.points ?? []).length; i += 2) out.push([x.points![i], x.points![i + 1]]);
      if (x.center) out.push([x.center.x, x.center.y]);
      return out;
    });
    const eq = pts('FP-EQUIP');
    const va = pts('FP-VALVE');
    const tk = pts('FP-TANK');
    assert(eq.length > 0 && eq.every(([x, y]) => tol(roomPoly, x, y)), `equipment inside the room (angle ${angle})`);
    assert(result.room.fit.fits && result.tank.fit.fits, `room and tank fit (tank: ${result.tank.fit.detail})`);
    // test-header hose valves sit just outside the wall (sleeve through a 250 mm wall)
    assert(va.length > 0 && va.every(([x, y]) => tol(roomPoly, x, y, 300)), 'valves inside the room or within the wall');
    assert(tk.length > 0 && tk.every(([x, y]) => tol(tankPoly, x, y)), 'tank geometry inside the tank space');
    for (const layer of ['FP-ROOM', 'FP-PIPE-SUCTION', 'FP-PIPE-DISCHARGE', 'FP-PIPE-TEST', 'FP-PIPE-DRAIN', 'FP-PIPE-SENSING', 'FP-DIM']) {
      assert(prims.some((x) => x.layer === layer), `layer ${layer} present`);
    }
    assert(!prims.some((x) => x.layer === 'FP-MIN'), 'no minimum outline when it fits');
    assert(prims.some((x) => x.kind === 'text' && /FP-\d|EFP|DFP|JP-1/.test(x.text ?? '')), 'equipment tags');
  }
  const small = setTank(setPumpRoom(p0, gf, { ...ROOM, lengthM: 4, widthM: 3 }), gf, TANK_WEST);
  const res = designFireProtectionSystem(treeToFireInput(small));
  assert(!res.room.fit.fits, 'small room does not fit');
  const mins = pumpRoomOverlay(small, res).filter((x) => x.layer === 'FP-MIN');
  assert(mins.length > 0 && mins.every((x) => x.dashed === true), 'dashed minimum outline when it does not fit');
  console.log('✓ overlay');
}

console.log('\nAll tree pump room tests passed.');
