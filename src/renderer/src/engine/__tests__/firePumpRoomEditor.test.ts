/**
 * Sub-project 9: pump room editor (own drawing, polygon room and tank, fitted NFPA 20 layout, drag + re-pipe,
 * PR-* checks) and the zone control valve assembly (arrangement, positions, spacing, one model for every view).
 * Spec: docs/superpowers/specs/2026-12-06-fire-pump-room-editor-design.md
 * Run: npx tsx __tests__/firePumpRoomEditor.test.ts
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assert, buildTower, text, mmDrawing, rect, wall } from './fireProjectFixture';
import {
  createFireProject,
  addLevel,
  setDrawing,
  makeTypical,
  setPumpRoom,
  setTank,
  updateTank,
  setPumpRoomDrawing,
  setPumpRoomAlignment,
  setPumpRoomPolygon,
  setTankPolygon,
  setEquipmentOverride,
  resetEquipmentOverrides,
  registerFloorFinishedHook,
  registerProjectFinishedHook,
  setFloorFinished,
  setProjectFinished,
  addRoom,
  addStairArea,
  addSystem
} from '../fireProtection/project/fireProjectModel';
import { rectCorners, pumpRoomOverlay } from '../fireProtection/project/pumpRoomPlacement';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { serializeFireProject, parseFireProjectFile } from '../fireProtection/project/projectFile';
import { pointInPolygon, polygonArea } from '../fireProtection/project/levelGeometry';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { buildExportPackage } from '../fireProtection/export/exportPackage';
import { outsideDiameterMm } from '../fireProtection/standards/pipeData';
import { TRIM_SPACING } from '../fireProtection/standards/trimSpacing';
import { zoneValveAssembly, zoneAssemblyChecks, allZoneAssemblyChecks } from '../fireProtection/floor/zoneAssembly';
import type { AssemblyItem, ZoneAssembly } from '../fireProtection/floor/zoneAssembly';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { floorPipingOverlay } from '../fireProtection/floor/floorPipingOverlay';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { systemRiserSheetData } from '../fireProtection/drawing/sheetSystemRiser';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import type { DesignCheck, PumpRoomLayout, Rect, PlacedEquipment } from '../fireProtection/fpTypes';

registerFloorFinishedHook(floorFinishedHook);
registerProjectFinishedHook(riserProjectFinishedHook);

type P2 = [number, number];
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const flatToPts = (f: number[]): P2[] => Array.from({ length: f.length / 2 }, (_, i) => [f[2 * i], f[2 * i + 1]] as P2);
const ptsToFlat = (p: P2[]): number[] => p.flatMap(([x, y]) => [x, y]);
const check = (checks: DesignCheck[], id: string): DesignCheck | undefined => checks.find((c) => c.id === id);
const fails = (checks: DesignCheck[], id: string): DesignCheck[] => checks.filter((c) => c.id === id && c.status === 'fail');
const eq = (room: PumpRoomLayout, tag: string): PlacedEquipment => {
  const e = room.equipment.find((q) => q.tag === tag);
  assert(!!e, `equipment ${tag} present`);
  return e!;
};
const pipe = (room: PumpRoomLayout, id: string) => {
  const q = room.pipes.find((x) => x.id === id);
  assert(!!q, `pipe ${id} present`);
  return q!;
};
const centre = (r: Rect): P2 => [r.x + r.w / 2, r.y + r.h / 2];
/** Distance from a point to a polygon boundary (flat). */
function boundaryDist(x: number, y: number, poly: number[]): number {
  let best = Infinity;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = poly[2 * i], ay = poly[2 * i + 1], bx = poly[(2 * i + 2) % poly.length], by = poly[(2 * i + 3) % poly.length];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}
/** Inside the outline, or outside by no more than `out` (wall penetrations reach into the wall). */
const insideOrWithin = (x: number, y: number, poly: number[], out: number): boolean => pointInPolygon(x, y, poly) || boundaryDist(x, y, poly) <= out;
const rectInside = (r: Rect, poly: number[]): boolean =>
  [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].every(([x, y]) => insideOrWithin(x, y, poly, 1));
/** True when segment a–b passes through the open interior of r. */
function segHitsRect(a: P2, b: P2, r: Rect): boolean {
  const steps = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 20));
  for (let i = 0; i <= steps; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / steps, y = a[1] + ((b[1] - a[1]) * i) / steps;
    if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) return true;
  }
  return false;
}
const shrink = (r: Rect, d: number): Rect => ({ x: r.x + d, y: r.y + d, w: Math.max(0, r.w - 2 * d), h: Math.max(0, r.h - 2 * d) });
const onSeg = (p: P2, a: P2, b: P2, tol: number): boolean => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)) <= tol;
};
const ROUTED = new Set(['suction', 'discharge', 'test', 'jockey']);

/** The routed pipes are orthogonal, inside the outline (or in its wall), and clear of every equipment body. */
function assertPiping(room: PumpRoomLayout, label: string): void {
  const poly = ptsToFlat(room.outline!);
  const bodies = room.equipment.filter((e) => ['fire-pump', 'jockey-pump', 'controller', 'fuel-tank'].includes(e.kind));
  for (const q of room.pipes.filter((x) => ROUTED.has(x.service))) {
    for (let i = 0; i + 1 < q.points.length; i++) {
      const a = q.points[i], b = q.points[i + 1];
      assert(near(a[0], b[0], 0.5) || near(a[1], b[1], 0.5), `${label}: ${q.id} segment ${i} is orthogonal`);
      for (const e of bodies) assert(!segHitsRect(a, b, shrink(e.rect, 100)), `${label}: ${q.id} does not pass through ${e.tag}`);
    }
    for (const [x, y] of q.points) assert(insideOrWithin(x, y, poly, room.wallThicknessMm + 1), `${label}: ${q.id} inside the room or its wall`);
  }
}

// ── Projects ─────────────────────────────────────────────────────────────────────────────────────────────────────
function project(): { p: FireProject; gf: Id; b1: Id } {
  let p = createFireProject({ name: 'PR', number: 'PR-9' });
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
  p = { ...p, settings: { ...p.settings, arrangement: 'electric+electric' } };
  return { p, gf: ids.GF, b1: ids.B1 };
}

/** L-shaped room on the GF drawing: 8 m ⟂ the west (tank) wall, 14 m along it, 3 × 4 m cut out of the NE corner. */
const L_ROOM = [10000, 0, 18000, 0, 18000, 10000, 15000, 10000, 15000, 14000, 10000, 14000];
/** Tank 0.4 m west of the room's west wall, 14 m along it. */
const L_TANK = rect(0, 0, 9600, 14000);
const WEST_EDGE = 5; // (10000,14000) → (10000,0)

function lRoomProject(): { p: FireProject; gf: Id } {
  const { p: p0, gf } = project();
  let p = setPumpRoomPolygon(p0, gf, L_ROOM);
  p = setTankPolygon(p, L_TANK);
  p = updateTank(p, { availableHeightM: 6 });
  return { p, gf };
}
const design = (p: FireProject) => designFireProtectionSystem(treeToFireInput(p));

console.log('=== Sub-project 9: pump room editor and zone control valve assembly ===');

// 1. Old project (rect pump room, rect tank) → polygons, same layout as before sub-project 9
{
  const { p: p0, gf } = project();
  const p1 = updateTank(
    setTank(setPumpRoom(p0, gf, { origin: { x: 10000, y: 0 }, angleRad: 0, lengthM: 8, widthM: 15 }), gf, { origin: { x: 0, y: 0 }, angleRad: 0, lengthM: 9.6, widthM: 15 }),
    { availableHeightM: 6 }
  );
  const old = JSON.parse(serializeFireProject({ ...p1, settings: { ...p1.settings, arrangement: 'electric+diesel' } }));
  for (const k of ['drawing', 'alignment', 'roomPolygon', 'tankWallEdge', 'layoutPose', 'overrides']) delete old.pumpRoom[k];
  delete old.tank.polygon;
  delete old.tank.onPumpRoomDrawing;
  const q = parseFireProjectFile(JSON.stringify(old));
  assert(q.pumpRoom.roomPolygon !== null && q.pumpRoom.roomPolygon!.length === 8, 'old rect → 4-point room polygon');
  const corners = rectCorners(q.pumpRoom.rect!, 0.001);
  assert(polygonArea(q.pumpRoom.roomPolygon!) > 0 && near(Math.abs(polygonArea(q.pumpRoom.roomPolygon!)), Math.abs(polygonArea(corners)), 1), 'polygon = old rect');
  assert(!!q.tank!.polygon && q.tank!.polygon.length === 8, 'old tank rect → 4-point tank polygon');
  assert(q.pumpRoom.drawing === null && q.pumpRoom.alignment === null && Object.keys(q.pumpRoom.overrides).length === 0, 'new fields default');
  const room = design(q).room;
  // Snapshot of the pre-sub-project-9 engine for this project (electric + diesel, 8 × 15 m room, 9.6 × 15 m tank)
  const SNAP = {
    L: 8000,
    W: 15000,
    eq: { 'FP-1': [2260, 1350, 700, 1900], 'FP-2': [2260, 4750, 1000, 2900], 'JP-1': [2260, 9150, 500, 500], 'FT-1': [2260, 10950, 1000, 800], 'FPC-1': [7550, 1375, 450, 900], 'FPC-2': [7600, 5075, 400, 800], 'JPC-1': [7750, 9150, 250, 500], 'DS-1': [1060, 200, 1200, 1000] } as Record<string, number[]>,
    pipes: { 'SUC-FP-1': [[-250, 1825], [2260, 1825]], 'DIS-FP-1': [[2960, 1825], [4640, 1825]], 'SUC-FP-2': [[-250, 5475], [2260, 5475]], 'DIS-FP-2': [[3260, 5475], [4640, 5475]], 'HDR-1': [[4640, 600], [4640, 9400]], 'OUT-1': [[4640, 9400], [4640, 15250]], 'TST-1': [[4640, 600], [-250, 600]], 'TST-2': [[3140, 600], [3140, -250]] } as Record<string, number[][]>
  };
  assert(room.lengthMm === SNAP.L && room.widthMm === SNAP.W, `room ${room.lengthMm} × ${room.widthMm} unchanged`);
  for (const [tag, r] of Object.entries(SNAP.eq)) {
    const e = eq(room, tag).rect;
    assert([e.x, e.y, e.w, e.h].every((v, i) => near(v, r[i], 1)), `${tag} at its old position (${[e.x, e.y, e.w, e.h].join(',')})`);
  }
  for (const [id, pts] of Object.entries(SNAP.pipes)) {
    const got = pipe(room, id).points;
    assert(got.length === pts.length && got.every((v, i) => near(v[0], pts[i][0], 1) && near(v[1], pts[i][1], 1)), `${id} unchanged: ${JSON.stringify(got)}`);
  }
  assert(room.outline!.length === 4 && near(Math.abs(polygonArea(ptsToFlat(room.outline!))), 8000 * 15000, 10), 'outline = the old rect, frame mm');
  assert(room.customized.length === 0, 'nothing customized');
  console.log('✓ old project: rect → polygon, layout unchanged');
}

// 2. L-shaped room: fitted, everything inside, no PR check fails
const lp = lRoomProject();
const auto = design(lp.p).room;
{
  const room = auto;
  const poly = ptsToFlat(room.outline!);
  assert(room.outline!.length === 6, 'outline keeps the 6 corners');
  assert(near(Math.abs(polygonArea(poly)), Math.abs(polygonArea(L_ROOM)), 10), 'outline area = L-room area (frame mm, mpu 0.001)');
  assert(room.pose!.edge === WEST_EDGE, `tank wall = the west edge (${room.pose!.edge})`);
  assert(room.lengthMm === 8000 && room.widthMm === 14000, `bounding size ${room.lengthMm} × ${room.widthMm}, not grown`);
  for (const e of room.equipment) {
    assert(rectInside(e.rect, poly), `${e.tag} inside the L-shaped room`);
    if (e.pad) assert(rectInside(e.pad, poly), `${e.tag} pad inside the L-shaped room`);
  }
  assertPiping(room, 'auto');
  const prs = room.checks.filter((c) => /^PR-/.test(c.id));
  for (const id of ['PR-INSIDE', 'PR-CLEAR-PUMP', 'PR-CLEAR-CTRL', 'PR-CTRL-SPRAY', 'PR-SUCT-STRAIGHT', 'PR-SUCT-REDUCER', 'PR-OVERLAP', 'PR-DOOR', 'PR-ROUTE', 'PR-TANK-WALL']) {
    assert(!!check(prs, id), `check ${id} present`);
  }
  const bad = prs.filter((c) => c.status === 'fail');
  assert(bad.length === 0, `no PR check fails in the fitted L-room: ${bad.map((c) => `${c.id}: ${c.detail}`).join(' | ')}`);
  assert(prs.every((c) => c.reference.length > 0 || c.id === 'PR-ROUTE'), 'PR checks cite their clause');
  // suction from the tank wall: every SUC pipe starts in the tank wall edge
  for (const q of room.pipes.filter((x) => x.service === 'suction')) {
    assert(q.points[0][0] <= 1 && q.points[0][0] >= -room.wallThicknessMm - 1, `${q.id} starts in the tank wall`);
  }
  // the level overlay draws the polygon and the equipment inside it
  const prims = pumpRoomOverlay(lp.p, design(lp.p));
  assert(prims.length > 20 && prims.every((x) => x.levelId === lp.gf), 'overlay on the pump-room level');
  const roomPrim = prims.find((x) => x.kind === 'polygon' && x.points && x.points.length === 12);
  assert(!!roomPrim, 'overlay draws the 6-corner room outline');
  const eqPrims = prims.filter((x) => x.layer === 'FP-EQUIP' && x.kind === 'polygon');
  assert(eqPrims.length >= 5 && eqPrims.every((x) => flatToPts(x.points!).every(([x0, y0]) => insideOrWithin(x0, y0, L_ROOM, 2))), 'equipment overlay inside the L-room on the level');
  console.log('✓ L-shaped room: fitted, inside, routed, NFPA checks pass');
}

// 3. Drag + rotate FP-2: trim moves with it, re-piped
{
  const p = setEquipmentOverride(lp.p, 'FP-2', { dxMm: 0, dyMm: 600, rotDeg: 180 });
  assert(p.pumpRoom.overrides['FP-2'].dyMm === 600, 'override stored');
  const room = design(p).room;
  assert(room.customized.includes('FP-2') && room.customized.length === 1, 'FP-2 marked customized');
  const a = eq(auto, 'FP-2'), b = eq(room, 'FP-2');
  const [ax, ay] = centre(a.rect), [bx, by] = centre(b.rect);
  assert(near(bx, ax, 1) && near(by, ay + 600, 1), `FP-2 moved 600 mm along y (${bx},${by})`);
  assert(near(b.rect.w, a.rect.w, 1) && near(b.rect.h, a.rect.h, 1), '180° keeps the footprint size');
  assert(b.suctionNozzle!.x > b.dischargeNozzle!.x, 'rotated 180°: suction nozzle now on the east side');
  for (const t of ['FP-1', 'JP-1', 'FPC-1', 'FPC-2']) {
    const r0 = eq(auto, t).rect, r1 = eq(room, t).rect;
    assert(near(r0.x, r1.x, 1) && near(r0.y, r1.y, 1), `${t} not moved`);
  }
  // suction: ends at the nozzle with ≥ 10 × OD straight (NFPA 20 §4.14.6.3.1), reducer + OS&Y on that straight run
  const suc = pipe(room, 'SUC-FP-2');
  const last = suc.points[suc.points.length - 1];
  assert(near(last[0], b.suctionNozzle!.x, 1) && near(last[1], b.suctionNozzle!.y, 1), 'SUC-FP-2 ends at the moved suction nozzle');
  const prev = suc.points[suc.points.length - 2];
  const straight = Math.hypot(last[0] - prev[0], last[1] - prev[1]);
  const od = outsideDiameterMm(b.suctionNozzle!.sizeIn);
  assert(straight >= 10 * od - 1, `straight suction ${straight.toFixed(0)} ≥ 10 × OD ${(10 * od).toFixed(0)}`);
  const onLast = room.valves.filter((v) => v.service === 'suction' && onSeg([v.x, v.y], prev, last, 1));
  assert(onLast.some((v) => v.kind === 'eccentric-reducer'), 'eccentric reducer on the final straight run');
  const osy = room.valves.filter((v) => v.service === 'suction' && v.kind === 'os&y-gate' && suc.points.some((_, i) => i + 1 < suc.points.length && onSeg([v.x, v.y], suc.points[i], suc.points[i + 1], 1)));
  assert(osy.length === 1 && Math.hypot(osy[0].x - last[0], osy[0].y - last[1]) >= 10 * od - 1, 'suction OS&Y on SUC-FP-2, 10 × OD or more from the nozzle');
  // discharge: from the moved nozzle to the header
  const dis = pipe(room, 'DIS-FP-2');
  assert(near(dis.points[0][0], b.dischargeNozzle!.x, 1) && near(dis.points[0][1], b.dischargeNozzle!.y, 1), 'DIS-FP-2 starts at the moved discharge nozzle');
  const end = dis.points[dis.points.length - 1];
  const headers = room.pipes.filter((x) => /^HDR-/.test(x.id));
  assert(headers.some((h) => h.points.some((_, i) => i + 1 < h.points.length && onSeg(end, h.points[i], h.points[i + 1], 1))), 'DIS-FP-2 ends on the discharge header');
  const chk = room.valves.filter((v) => v.service === 'discharge' && v.kind === 'check' && dis.points.some((_, i) => i + 1 < dis.points.length && onSeg([v.x, v.y], dis.points[i], dis.points[i + 1], 1)));
  assert(chk.length === 1, 'discharge check valve moved with FP-2');
  assertPiping(room, 'dragged');
  for (const id of ['PR-ROUTE', 'PR-SUCT-STRAIGHT', 'PR-SUCT-REDUCER', 'PR-INSIDE']) assert(fails(room.checks, id).length === 0, `${id} passes after the drag`);
  // penetrations follow the routes onto the outline
  for (const pen of room.penetrations) assert(boundaryDist(pen.x, pen.y, ptsToFlat(room.outline!)) <= room.wallThicknessMm + 1, `${pen.tag} on a wall of the outline`);
  console.log('✓ drag + rotate: trim attached, suction straight run kept, re-piped');

  // 7. Reset: no overrides = auto layout
  const r = design(resetEquipmentOverrides(p)).room;
  assert(r.customized.length === 0, 'reset: nothing customized');
  assert(JSON.stringify(r.pipes) === JSON.stringify(auto.pipes) && JSON.stringify(r.equipment) === JSON.stringify(auto.equipment), 'reset = auto layout');
  const one = setEquipmentOverride(p, 'FP-2', null);
  assert(!('FP-2' in one.pumpRoom.overrides), 'override removed for one item');
  console.log('✓ reset');
}

// 4. A pump dragged into a controller working space fails PR-CLEAR-CTRL there (NFPA 70 §110.26)
{
  const fp2 = eq(auto, 'FP-2').rect, fpc = eq(auto, 'FPC-1').rect;
  const p = setEquipmentOverride(lp.p, 'FP-2', { dxMm: fpc.x - 700 - fp2.x, dyMm: fpc.y - fp2.y, rotDeg: 0 });
  const room = design(p).room;
  const f = fails(room.checks, 'PR-CLEAR-CTRL');
  assert(f.length >= 1, 'PR-CLEAR-CTRL fails');
  const loc = f[0].location!;
  assert(!!loc && loc.x >= fpc.x - 1000 - 1 && loc.x <= fpc.x + 1 && loc.y >= fpc.y - 400 && loc.y <= fpc.y + fpc.h + 400, `failure located in FPC-1's working space (${loc?.x},${loc?.y})`);
  assert(/110\.26/.test(f[0].reference), 'cites NFPA 70 §110.26');
  console.log('✓ controller working space violation located');
}

// 5. Too small: outline kept, violations listed with locations
{
  const { p: p0, gf } = project();
  let p = setPumpRoomPolygon(p0, gf, rect(10000, 0, 4000, 3000));
  p = setTankPolygon(p, rect(0, 0, 9600, 3000));
  p = updateTank(p, { availableHeightM: 6 });
  const room = design(p).room;
  assert(room.lengthMm === 4000 && room.widthMm === 3000, `room kept at 4 × 3 m (${room.lengthMm} × ${room.widthMm})`);
  assert(near(Math.abs(polygonArea(ptsToFlat(room.outline!))), 12e6, 10), 'outline = the drawn polygon');
  const bad = room.checks.filter((c) => /^PR-(INSIDE|CLEAR-PUMP|CLEAR-CTRL|OVERLAP)$/.test(c.id) && c.status === 'fail');
  assert(bad.length >= 1 && bad.every((c) => !!c.location), 'violations listed, each with a location');
  assert(!room.fit.fits && /not grown|kept/i.test((room.checks.find((c) => c.id === 'room-fit')?.detail ?? '') + room.fit.governing.join(' ')), 'room-fit says the outline is kept');
  console.log('✓ too small: outline kept, violations located');
}

// 6. Own pump room drawing + 2-point alignment; tank polygon area reaches the engine
{
  const { p: p0, gf } = project();
  let p = setPumpRoomDrawing(p0, mmDrawing('PumpRoom.dxf', [wall([0, 0, 8000, 0, 8000, 10000, 5000, 10000, 5000, 14000, 0, 14000, 0, 0]), text(500, 500, 'PUMP ROOM')]));
  assert(p.pumpRoom.drawing!.fileName === 'PumpRoom.dxf', 'pump room drawing stored');
  // pump-room drawing (0,0)→(1000,0) maps to level (50000,20000)→(50000,21000): +90° and a shift
  p = setPumpRoomAlignment(p, { from: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], to: [{ x: 50000, y: 20000 }, { x: 50000, y: 21000 }] });
  const ROOM = [0, 0, 8000, 0, 8000, 10000, 5000, 10000, 5000, 14000, 0, 14000];
  const TANK = rect(-9600 - 400, 0, 9600, 14000); // west of the room, 0.4 m gap
  p = setPumpRoomPolygon(p, gf, ROOM);
  p = setTankPolygon(p, TANK);
  assert(p.tank!.levelId === gf && p.tank!.onPumpRoomDrawing === true, 'tank on the pump room drawing, pump room level');
  const map = (x: number, y: number): P2 => [50000 - y, 20000 + x];
  const mapped = ptsToFlat(flatToPts(ROOM).map(([x, y]) => map(x, y)));
  const rc = rectCorners(p.pumpRoom.rect!, 0.001);
  assert(flatToPts(mapped).every(([x, y]) => insideOrWithin(x, y, rc, 1)), 'derived rect (level coords) holds the mapped polygon');
  assert(near(Math.abs(polygonArea(rc)), 8000 * 14000, 100), 'derived rect = bounding rect along the tank wall');
  // imprecise picks (1.5 m apart on the level vs 1 m on the pump room drawing) rotate and shift, never resize the room
  const sloppy = setPumpRoomAlignment(p, { from: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], to: [{ x: 50000, y: 20000 }, { x: 50000, y: 21500 }] });
  assert(near(Math.abs(polygonArea(rectCorners(sloppy.pumpRoom.rect!, 0.001))), 8000 * 14000, 100), 'alignment scale comes from the drawing units, not the picks');
  const input = treeToFireInput(p);
  assert(near(input.givenTank!.footprintAreaM2!, 9.6 * 14, 0.01), `tank plan area from the polygon (${input.givenTank!.footprintAreaM2})`);
  const res = design(p);
  const prims = pumpRoomOverlay(p, res);
  const eqPrims = prims.filter((x) => x.layer === 'FP-EQUIP' && x.kind === 'polygon');
  assert(eqPrims.length >= 5 && eqPrims.every((x) => flatToPts(x.points!).every(([x0, y0]) => insideOrWithin(x0, y0, mapped, 2))), 'equipment drawn on the level inside the mapped room');
  console.log('✓ own drawing, 2-point alignment, tank polygon area');

  // 8. Outputs: FP-101 polygon walls, PumpRoom-model.dxf in the package
  const dwg = generateFireDrawings(res);
  const sh = dwg.sheets.find((s) => s.number === 'FP-101')!;
  const w = sh.paperWidthMm * sh.scale, h = sh.paperHeightMm * sh.scale;
  const walls = dwg.entities.filter(
    (e) => e.kind === 'polyline' && e.layer === 'FP-WALL' && e.points.length >= 6 && e.points.every(([x, y]) => x >= sh.originX && x <= sh.originX + w && y >= sh.originY && y <= sh.originY + h)
  );
  assert(walls.length >= 1, 'FP-101 draws the L-shaped walls as polylines');
  const files = buildExportPackage(p, res, {});
  const f = files.find((x) => /PumpRoom-model\.dxf$/.test(x.name));
  assert(!!f, `package has PumpRoom-model.dxf (${files.map((x) => x.name).join(', ')})`);
  const dir = mkdtempSync(join(tmpdir(), 'sp9-'));
  const fn = join(dir, 'pr.dxf');
  writeFileSync(fn, f!.data);
  const out = execFileSync('python3', ['-I', '-c', `
import sys, ezdxf
doc = ezdxf.readfile(sys.argv[1])
a = doc.audit()
msp = doc.modelspace()
print(len(a.errors), len([e for e in msp if e.dxf.layer.startswith('A-BKGD')]), len([e for e in msp if e.dxftype()=='INSERT']))
`, fn]).toString().trim().split(' ').map(Number);
  assert(out[0] === 0, `PumpRoom-model.dxf audits clean (${out[0]} errors)`);
  assert(out[1] >= 1 && out[2] >= 5, `background and symbol inserts present (${out[1]}, ${out[2]})`);
  console.log('✓ outputs: FP-101 polygon walls, PumpRoom-model.dxf');
}

// ── Zone control valve assembly (spec §7) ──────────────────────────────────────────────────────────────────────
const S = TRIM_SPACING;
const INLINE = new Set(['control-valve', 'prv', 'check-valve', 'flow-switch']);
const VALVES = new Set(['control-valve', 'prv', 'check-valve']);
function interiorBends(a: ZoneAssembly): number[] {
  const out: number[] = [];
  let s = 0;
  for (let i = 1; i < a.path.length; i++) {
    s += (Math.hypot(a.path[i][0] - a.path[i - 1][0], a.path[i][1] - a.path[i - 1][1]) * a.metresPerUnit) * 1000;
    if (i < a.path.length - 1) out.push(s);
  }
  return out;
}
function assertAssembly(a: ZoneAssembly, prv: boolean, label: string, stair: number[]): void {
  const by = (k: AssemblyItem['kind']) => a.items.filter((i) => i.kind === k);
  const one = (k: AssemblyItem['kind']) => {
    const l = by(k);
    assert(l.length === 1, `${label}: one ${k} (${l.length})`);
    return l[0];
  };
  const zcv = one('control-valve'), ts = one('tamper-switch'), cv = one('check-valve'), fs = one('flow-switch'), itd = one('test-drain');
  // order along the flow (sMm from the riser)
  assert(zcv.sMm < cv.sMm && cv.sMm < fs.sMm && fs.sMm < itd.sMm, `${label}: ZCV < CV < FS < ITD along the flow`);
  assert(near(ts.x, zcv.x, 1e-6) && near(ts.y, zcv.y, 1e-6), `${label}: tamper switch on the ZCV`);
  // the floor branch leaves the assembly downstream of the check valve and the flow switch (the ZCV isolates the floor,
  // the FS sees its flow); the path ends there
  const fc = a.feedConnection!;
  assert(!!fc && fc.sMm > fs.sMm && fc.sMm > cv.sMm, `${label}: floor connection downstream of CV and FS`);
  const pe = a.path[a.path.length - 1];
  assert(Math.hypot(pe[0] - fc.x, pe[1] - fc.y) * a.metresPerUnit <= 0.001, `${label}: assembly path ends at the floor connection`);
  const pgs = by('pressure-gauge');
  if (prv) {
    const v = one('prv'), rv = one('relief-valve');
    assert(zcv.sMm < v.sMm && v.sMm < cv.sMm, `${label}: ZCV, then PRV, then CV (indicating valve on the PRV inlet)`);
    assert(pgs.length === 3, `${label}: gauges on the PRV inlet, outlet and system side (${pgs.length})`);
    assert(pgs.some((g) => g.sMm > zcv.sMm && g.sMm < v.sMm) && pgs.some((g) => g.sMm > v.sMm), `${label}: gauge each side of the PRV`);
    assert(rv.sMm > v.sMm && rv.branch, `${label}: relief valve on a branch downstream of the PRV`);
  } else {
    assert(by('prv').length === 0 && by('relief-valve').length === 0, `${label}: no PRV / relief valve`);
    assert(pgs.length === 1 && pgs[0].sMm > cv.sMm, `${label}: system gauge downstream of the check valve`);
  }
  assert(itd.branch && pgs.every((g) => g.branch), `${label}: gauges and ITD on branches`);
  // spacing (spec §7.2, values from standards/trimSpacing.ts)
  const inl = a.items.filter((i) => INLINE.has(i.kind)).sort((x, y) => x.sMm - y.sMm);
  for (let i = 0; i + 1 < inl.length; i++) {
    const gap = inl[i + 1].sMm - inl[i].sMm - (inl[i].lengthMm + inl[i + 1].lengthMm) / 2;
    const need = outsideDiameterMm(Math.max(inl[i].sizeIn, inl[i + 1].sizeIn)) + S.bodyGapMm.value;
    assert(gap >= need - 0.5, `${label}: ${inl[i].tag} → ${inl[i + 1].tag} clear gap ${gap.toFixed(0)} ≥ ${need.toFixed(0)} mm`);
  }
  for (const v of a.items.filter((i) => VALVES.has(i.kind) || i.kind === 'test-drain')) {
    assert(Math.abs(fs.sMm - v.sMm) >= S.fsFromValveMm.value - 0.5, `${label}: FS ${Math.abs(fs.sMm - v.sMm).toFixed(0)} mm from ${v.tag} ≥ ${S.fsFromValveMm.value}`);
  }
  const fitNeed = Math.max(S.fsFromFittingMinMm.value, S.fsFromFittingDiameters.value * fs.sizeIn * 25.4);
  for (const sb of interiorBends(a)) assert(Math.abs(fs.sMm - sb) >= fitNeed - 0.5, `${label}: FS ${Math.abs(fs.sMm - sb).toFixed(0)} mm from a bend ≥ ${fitNeed.toFixed(0)}`);
  assert(itd.sMm - fs.sMm >= S.itdAfterFsMm.value - 0.5, `${label}: ITD ≥ ${S.itdAfterFsMm.value} mm downstream of FS`);
  for (const g of pgs) for (const v of a.items.filter((i) => VALVES.has(i.kind))) {
    assert(Math.abs(g.sMm - v.sMm) >= S.gaugeFromValveMm.value - 0.5, `${label}: ${g.tag} ≥ ${S.gaugeFromValveMm.value} mm from ${v.tag}`);
  }
  // positions: inside the stair (or within 0.3 m of it) and NFPA references on every item
  for (const i of a.items) {
    assert(insideOrWithin(i.x, i.y, stair, 0.3 / a.metresPerUnit), `${label}: ${i.tag} in the stair`);
    assert(/NFPA/.test(i.reference), `${label}: ${i.tag} cites NFPA`);
  }
  // own checks all pass
  const bad = a.checks.filter((c) => c.status === 'fail');
  assert(bad.length === 0, `${label}: ZCV checks pass: ${bad.map((c) => `${c.id}: ${c.detail}`).join(' | ')}`);
  for (const id of ['ZCV-ORDER', 'ZCV-CHECK', 'ZCV-SPACING', 'ZCV-ACCESS', 'ZCV-DRAIN', 'ZCV-VIEWS']) assert(!!check(a.checks, id), `${label}: ${id} present`);
}
const symsByTag = (p: FireProject, levelId: Id) =>
  new Map(floorPipingOverlay(p, levelId).filter((o) => o.kind === 'symbol' && o.attrs?.TAG).map((o) => [o.attrs!.TAG, o.center!]));

// 9. Zoned tower (no PRV): order, spacing, one model for the plan view, assembly loss in the floor demand
{
  let t6 = buildTower(6, 4).project;
  t6 = setProjectFinished(t6, true);
  const stair = rect(25000, 0, 4000, 6000);
  for (const l of t6.levels.filter((x) => !x.typicalOf && x.generated.floorPiping)) {
    for (const s of l.generated.floorPiping!.systems) {
      const a = zoneValveAssembly(t6, l.id, s.systemId);
      assertAssembly(a, false, `T6 ${l.name}`, stair);
      const fv = s.nodes.find((n) => n.kind === 'fcva')!;
      assert(Math.hypot(a.path[0][0] - fv.x, a.path[0][1] - fv.y) * a.metresPerUnit <= 0.3, `T6 ${l.name}: assembly starts at the riser`);
      const tags = symsByTag(t6, l.id);
      for (const i of a.items.filter((x) => x.kind !== 'tamper-switch')) {
        const c = tags.get(i.tag);
        assert(!!c && Math.hypot(c.x - i.x, c.y - i.y) * a.metresPerUnit <= 0.001, `T6 ${l.name}: ${i.tag} drawn at its model position`);
      }
      assert((s.calc as { assemblyLossPsi?: number }).assemblyLossPsi! > 0, `T6 ${l.name}: assembly friction loss in the floor demand`);
    }
  }
  const all = allZoneAssemblyChecks(t6);
  assert(all.length >= 6 && all.every((c) => c.status !== 'fail'), 'project-wide ZCV checks pass on the zoned tower');
  // FP-201 draws the same order: OS&Y + TS, check valve, flow switch, ITD (no PRV)
  const res = designFireProtectionSystem(treeToFireInput(t6));
  const dwg = generateFireDrawings(res, { systemRiser: systemRiserSheetData(t6) });
  assert(dwg.entities.some((e) => e.kind === 'insert' && e.block === 'FP-VLV-CHK' && /^CV-/.test(e.attrs.TAG ?? '')), 'FP-201: floor check valves drawn (CV-xx)');
  console.log('✓ zone control assembly, zoned tower: order, spacing, plan view = model, assembly loss');
}

// 10. PRV floors on the 30-storey tower: ZCV, gauge, PRV, gauge, CV, FS, gauge, ITD + relief valve
{
  let t30 = buildTower(30, 4).project;
  t30 = setProjectFinished(t30, true);
  const sr = t30.generated.riser!;
  const prvLevels = new Set(sr.floorValves.filter((f) => f.prv).map((f) => f.levelId));
  assert(prvLevels.size > 0, 'tower 30 has PRV floors');
  const stair = rect(25000, 0, 4000, 6000);
  let nPrv = 0, nPlain = 0;
  for (const l of t30.levels.filter((x) => x.generated.floorPiping || x.typicalOf)) {
    const owner = l.typicalOf ? t30.levels.find((o) => o.id === l.typicalOf)! : l;
    for (const s of owner.generated.floorPiping?.systems ?? []) {
      const a = zoneValveAssembly(t30, l.id, s.systemId);
      const hasPrv = prvLevels.has(l.id);
      assertAssembly(a, hasPrv, `T30 ${l.name}`, stair);
      hasPrv ? nPrv++ : nPlain++;
    }
  }
  assert(nPrv > 0 && nPlain > 0, `both PRV and plain floors checked (${nPrv}, ${nPlain})`);
  console.log(`✓ zone control assembly, 30 storeys: ${nPrv} PRV floors and ${nPlain} plain floors in NFPA order`);
}

// 11. Shallow stair (0.9 m): the assembly bends, spacing kept; a wrong order fails ZCV-ORDER
{
  let p = createFireProject({ name: 'Shallow' });
  const ids: Id[] = [];
  for (let i = 0; i < 2; i++) {
    const r = addLevel(p, { name: i === 0 ? 'Ground Floor' : 'Level 1', elevationM: i * 4, floorToFloorM: 4 });
    p = r.project;
    ids.push(r.id);
  }
  const rf = addLevel(p, { name: 'Roof', elevationM: 8, floorToFloorM: 0, isRoof: true });
  p = rf.project;
  const stair = rect(25000, 0, 900, 6000);
  for (const id of [...ids, rf.id]) {
    p = setDrawing(p, id, mmDrawing('x.dxf', [wall(rect(0, 0, 30000, 24000)), text(1, 1, 'X')]));
    p = addRoom(p, id, { polygon: rect(0, 0, 20000, 20000), roomTypeId: id === rf.id ? 'mechanical' : 'office' }).project;
    p = addStairArea(p, id, { polygon: stair, tag: 'ST-1', servesRoof: true }).project;
    p = addSystem(p, id, { kind: 'sprinkler', systemType: 'wet' }).project;
    p = addSystem(p, id, { kind: 'standpipe' }).project;
  }
  for (const id of [...ids, rf.id]) p = setFloorFinished(p, id, true);
  p = setProjectFinished(p, true);
  const l1 = p.levels.find((l) => l.id === ids[1])!;
  const s = l1.generated.floorPiping!.systems[0];
  const a = zoneValveAssembly(p, l1.id, s.systemId);
  assert(a.path.length >= 3, `shallow stair: the assembly bends (${a.path.length} path points)`);
  assertAssembly(a, false, 'shallow', stair);

  // hand-built wrong order: FS moved behind the ITD
  const itd = a.items.find((i) => i.kind === 'test-drain')!;
  const bad: ZoneAssembly = { ...a, items: a.items.map((i) => (i.kind === 'flow-switch' ? { ...i, sMm: itd.sMm + 400 } : i)) };
  const c = zoneAssemblyChecks(bad, { prvRequired: false, combinedRiser: true });
  assert(c.some((k) => k.id === 'ZCV-ORDER' && k.status === 'fail' && !!k.location), 'FS behind the ITD fails ZCV-ORDER, with a location');
  const early: ZoneAssembly = { ...a, feedConnection: { ...a.feedConnection!, sMm: 0 } };
  assert(zoneAssemblyChecks(early, { prvRequired: false, combinedRiser: true }).some((k) => k.id === 'ZCV-ORDER' && k.status === 'fail'), 'floor connection upstream of the ZCV fails ZCV-ORDER');
  const noCv: ZoneAssembly = { ...a, items: a.items.filter((i) => i.kind !== 'check-valve') };
  assert(zoneAssemblyChecks(noCv, { prvRequired: false, combinedRiser: true }).some((k) => k.id === 'ZCV-CHECK' && k.status === 'fail'), 'missing check valve fails ZCV-CHECK');
  console.log('✓ shallow stair bends with spacing kept; wrong order and missing check valve caught');
}

console.log('firePumpRoomEditor: all assertions passed');
