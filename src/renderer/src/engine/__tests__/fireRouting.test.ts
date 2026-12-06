/**
 * Acceptance tests — sub-project 7: NFPA routing around obstacles (tree, mains in corridors), zone control valve
 * trim and the feed main with the FDC hookup.
 * Spec: docs/superpowers/specs/2026-12-05-fire-routing-obstacles-and-valve-hookups-design.md
 * Run: npx tsx <file>
 */
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { floorPipingOverlay } from '../fireProtection/floor/floorPipingOverlay';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { systemRiserSheetData } from '../fireProtection/drawing/sheetSystemRiser';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import {
  addLevel,
  addNoGoArea,
  addRoom,
  addStairArea,
  addSystem,
  createFireProject,
  registerFloorFinishedHook,
  registerProjectFinishedHook,
  removeNoGoArea,
  setDrawing,
  setFloorFinished,
  setProjectFinished,
  setPumpRoom,
  setRoutingSettings,
  setTank
} from '../fireProtection/project/fireProjectModel';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import type { DxfEntity } from '../../store/projectStore';
import { levelObstacles } from '../fireProtection/routing/obstacles';
import { upgradeGeneratedData } from '../fireProtection/project/upgradeGenerated';
import { FLOOR_PIPING_VERSION } from '../fireProtection/floor/floorTypes';
import { SYSTEM_RISER_VERSION } from '../fireProtection/riser/riserTypes';
import { feedMainOverlay } from '../fireProtection/routing/feedMainOverlay';
import { assert, buildFixture, mmDrawing, rect, text, wall } from './fireProjectFixture';

registerFloorFinishedHook(floorFinishedHook);
registerProjectFinishedHook(riserProjectFinishedHook);

type Pt = { x: number; y: number };
function inside(pt: Pt, poly: number[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length / 2 - 1; i < poly.length / 2; j = i++) {
    const xi = poly[2 * i], yi = poly[2 * i + 1], xj = poly[2 * j], yj = poly[2 * j + 1];
    if (yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Points every 50 units along a 2D segment, ends excluded. */
function samples(a: Pt, b: Pt): Pt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 50));
  const out: Pt[] = [];
  for (let k = 1; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  return out;
}
const column = (cx: number, cy: number): DxfEntity => ({
  type: 'LWPOLYLINE',
  layer: 'S-COLS',
  points: [cx - 200, cy - 200, cx + 200, cy - 200, cx + 200, cy + 200, cx - 200, cy + 200, cx - 200, cy - 200]
});

const CORRIDOR = rect(0, 9000, 36000, 2000);
const ELEC = rect(12000, 11000, 6000, 9000);
const LIFT = rect(18000, 11000, 4000, 9000);
const WEST_OFFICE = rect(0, 0, 18000, 9000);

/** One level 40 × 20 m: corridor along y 9–11 m with two columns on its centreline, offices, an electrical room, a lift, stair ST-1 at the east end. */
function floor(): { p: FireProject; id: Id; roofId: Id } {
  let p = createFireProject({ name: 'Routing', number: 'RT-1', designer: 'QA' });
  const a = addLevel(p, { name: 'Level 1', elevationM: 0, floorToFloorM: 4 });
  p = a.project;
  const rf = addLevel(p, { name: 'Roof', elevationM: 4, floorToFloorM: 0, isRoof: true });
  p = rf.project;
  const ents: DxfEntity[] = [wall(rect(0, 0, 40000, 20000)), text(1000, 1000, 'X'), column(9000, 10000), column(27000, 10000)];
  const d = mmDrawing('L1.dxf', ents);
  p = setDrawing(p, a.id, { ...d, layers: [...d.layers, { name: 'S-COLS', visible: true, count: 2 }] });
  p = setDrawing(p, rf.id, mmDrawing('R.dxf', [wall(rect(0, 0, 40000, 20000)), text(1000, 1000, 'R')]));
  const room = (poly: number[], roomTypeId: string, name?: string): void => {
    p = addRoom(p, a.id, { polygon: poly, roomTypeId, name }).project;
  };
  room(CORRIDOR, 'corridor', 'Corridor');
  room(WEST_OFFICE, 'office', 'West office');
  room(rect(18000, 0, 18000, 9000), 'office', 'East office');
  room(rect(0, 11000, 12000, 9000), 'office', 'NW office');
  room(ELEC, 'electrical', 'Elec');
  room(LIFT, 'lift', 'Lift');
  room(rect(22000, 11000, 14000, 9000), 'office', 'NE office');
  p = addStairArea(p, a.id, { polygon: rect(36000, 8000, 4000, 4000), tag: 'ST-1', servesRoof: true }).project;
  p = addSystem(p, a.id, { kind: 'sprinkler', systemType: 'wet' }).project;
  p = addSystem(p, a.id, { kind: 'standpipe' }).project;
  p = addRoom(p, rf.id, { polygon: rect(0, 0, 10000, 10000), roomTypeId: 'mechanical' }).project;
  p = addStairArea(p, rf.id, { polygon: rect(36000, 8000, 4000, 4000), tag: 'ST-1', servesRoof: true }).project;
  p = addSystem(p, rf.id, { kind: 'sprinkler', systemType: 'wet' }).project;
  p = setRoutingSettings(p, { obstacleLayers: ['S-COLS'] });
  return { p, id: a.id, roofId: rf.id };
}

// 1. Obstacles
{
  const { p, id } = floor();
  assert(p.routing.clearanceM === 0.15 && p.routing.obstacleLayers[0] === 'S-COLS', 'routing settings');
  const obs = levelObstacles(p, id);
  const kinds = (k: string) => obs.filter((o) => o.kind === k);
  assert(kinds('layer').length === 2 && kinds('layer').every((o) => o.hard), 'two columns from S-COLS');
  assert(kinds('electrical').length === 1 && kinds('electrical')[0].hard && /110\.26/.test(kinds('electrical')[0].reason), 'electrical room, NFPA 70 §110.26(E)');
  assert(kinds('lift').length === 1 && /A17\.1/.test(kinds('lift')[0].reason), 'lift hoistway, ASME A17.1');
  assert(kinds('stair').length === 1, 'stair');
  // grown by the clearance: a column 0.4 m → ≥ 0.7 m wide
  const c = kinds('layer')[0].polygon;
  const xs = c.filter((_, i) => i % 2 === 0);
  assert(Math.max(...xs) - Math.min(...xs) >= 700 - 1, 'obstacle grown by 0.15 m clearance');
  const ng = addNoGoArea(p, id, rect(5000, 2000, 2000, 2000), 'Duct bank');
  assert(levelObstacles(ng.project, id).some((o) => o.kind === 'no-go' && /Duct bank/.test(o.reason)), 'no-go area');
  assert(!levelObstacles(removeNoGoArea(ng.project, id, ng.id), id).some((o) => o.kind === 'no-go'), 'no-go removed');
  // round trip
  const rt = parseFireProjectFile(serializeFireProject(ng.project));
  assert(rt.routing.obstacleLayers[0] === 'S-COLS' && rt.levels.find((l) => l.id === id)!.noGoAreas.length === 1, 'project file round-trips routing and no-go areas');
  console.log(`✓ obstacles: ${obs.map((o) => o.kind).join(', ')}`);
}

// 2. Floor tree routed around the obstacles, mains in the corridor
{
  const { p: p0, id } = floor();
  const p = setFloorFinished(p0, id, true);
  const level = p.levels.find((l) => l.id === id)!;
  const fp = level.generated.floorPiping!;
  assert(!!fp && fp.systems.length === 1, 'floor piping generated');
  const sys = fp.systems[0];
  const node = new Map(sys.nodes.map((n) => [n.id, n]));
  const obs = levelObstacles(p, id);
  const stair = level.stairAreas[0].polygon;
  const heads = sys.nodes.filter((n) => n.kind === 'head');
  assert(heads.length > 30, `heads laid (${heads.length})`);
  const flat = sys.segments.filter((s) => s.role !== 'drop');
  // tree: connected, n − 1 segments
  assert(sys.segments.length === sys.nodes.length - 1, 'tree');
  // orthogonal
  for (const s of flat) {
    const a = node.get(s.from)!, b = node.get(s.to)!;
    assert(Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1, `segment ${s.id} orthogonal`);
  }
  // avoids every hard obstacle: the FV's own stair is allowed for the feed leg; a sprinklered electrical room only for
  // the branch piping that feeds its own heads (NFPA 70 §110.26(E) permits sprinkler protection of the dedicated space).
  const elecRoom = level.rooms.find((r) => r.name === 'Elec')!;
  const elecHeads = sys.nodes.filter((n) => n.kind === 'head' && n.roomId === elecRoom.id);
  assert(elecRoom.sprinklers.length > 0 && elecHeads.length === elecRoom.sprinklers.length, `electrical room heads piped (${elecHeads.length}/${elecRoom.sprinklers.length})`);
  const downstreamRooms = (segId: string): Set<string> => {
    const kids = new Map<string, string[]>();
    for (const q of sys.segments) kids.set(q.to, [...(kids.get(q.to) ?? []), q.from]);
    const seg = sys.segments.find((q) => q.id === segId)!;
    const out = new Set<string>();
    const stack = [seg.from];
    while (stack.length) {
      const n = node.get(stack.pop()!)!;
      if (n.kind === 'head' && n.roomId) out.add(n.roomId);
      stack.push(...(kids.get(n.id) ?? []));
    }
    return out;
  };
  for (const s of flat) {
    const a = node.get(s.from)!, b = node.get(s.to)!;
    for (const o of obs.filter((q) => q.hard)) {
      if (o.kind === 'stair' && (inside(a, stair) || inside(b, stair))) continue;
      if (o.kind === 'electrical') continue;
      assert(!samples(a, b).some((q) => inside(q, o.polygon)), `segment ${s.id} (${s.role}) crosses ${o.kind} ${o.id}`);
    }
    assert(!samples(a, b).some((q) => inside(q, LIFT)), `segment ${s.id} crosses the lift`);
    if (samples(a, b).some((q) => inside(q, ELEC))) {
      const rooms = downstreamRooms(s.id);
      assert(rooms.size === 1 && rooms.has(elecRoom.id), `segment ${s.id} in the electrical room only feeds its heads (no transit)`);
    }
  }
  // mains mostly in the corridor
  let inC = 0, all = 0;
  for (const s of flat.filter((q) => q.role === 'cross-main' || q.role === 'feed')) {
    const a = node.get(s.from)!, b = node.get(s.to)!;
    const pts = samples(a, b);
    all += pts.length;
    inC += pts.filter((q) => inside(q, CORRIDOR)).length;
  }
  assert(all > 0 && inC / all >= 0.6, `cross main ≥ 60 % in the corridor (${((100 * inC) / Math.max(1, all)).toFixed(0)} %)`);
  assert(sys.mainRoute.length > 0 && !('spine' in sys), 'mainRoute replaces spine');
  // every head reaches FV
  const parent = new Map(sys.segments.map((s) => [s.from, s.to]));
  for (const h of heads) {
    let cur = h.id, k = 0;
    while (cur !== 'FV' && k++ < 10000) cur = parent.get(cur)!;
    assert(cur === 'FV', `head ${h.id} connected to FV`);
  }
  const route = sys.checks.find((c) => c.id === 'floor-route')!;
  assert(route.status === 'pass' && /corridor/i.test(route.detail), `floor-route pass: ${route.detail}`);
  const ob = sys.checks.find((c) => c.id === 'floor-obstacles')!;
  assert(ob.status === 'pass' && /110\.26/.test(ob.detail + ob.reference) && /A17\.1/.test(ob.detail + ob.reference), 'floor-obstacles cites NFPA 70 and ASME A17.1');
  assert(sys.calc.passes, 'floor hydraulics pass on the routed tree');
  // zone control valve trim in the stair, in NFPA order
  assert(sys.trim.map((t) => t.kind).join(',') === 'control-valve,tamper-switch,check-valve,flow-switch,pressure-gauge,test-drain', `trim order: ${sys.trim.map((t) => t.kind).join(',')}`);
  assert(sys.trim[0].tag === 'ZCV-L1' && sys.trim[2].tag === 'CV-L1' && sys.trim[3].tag === 'FS-L1' && sys.trim[5].tag === 'TD-L1', 'trim tags');
  assert(sys.trim.every((t) => inside(t, stair)), 'trim inside the stair');
  assert(sys.trim.every((t) => /NFPA 13/.test(t.reference)), 'trim cites NFPA 13');
  const ov = floorPipingOverlay(p, id).filter((o) => o.kind === 'symbol').map((o) => o.attrs?.TAG ?? '');
  assert(['ZCV-L1', 'FS-L1', 'TD-L1'].every((t) => ov.includes(t)), 'trim tags on the plan (symbol TAG attributes)');
  console.log(`✓ routed tree: ${heads.length} heads, ${flat.length} pipes, ${((100 * inC) / all).toFixed(0)} % of the mains in the corridor`);
}

// 3. A room closed off by no-go areas → floor-route fail naming it
{
  const { p: p0, id } = floor();
  let p = addNoGoArea(p0, id, rect(0, 8500, 18500, 1000), 'North strip').project;
  p = addNoGoArea(p, id, rect(17500, 0, 1000, 9500), 'East strip').project;
  p = setFloorFinished(p, id, true);
  const sys = p.levels.find((l) => l.id === id)!.generated.floorPiping!.systems[0];
  const c = sys.checks.find((x) => x.id === 'floor-route')!;
  assert(c.status === 'fail' && /West office/.test(c.detail), `unreachable room reported: ${c.status} ${c.detail}`);
  console.log('✓ unreachable room reported');
}

// 4. Feed main, FDC hookup, FP-202
{
  const { project, ids } = buildFixture();
  let p: FireProject = project;
  p = setPumpRoom(p, ids.gf, { origin: { x: 10000, y: -15000 }, angleRad: 0, lengthM: 8, widthM: 15 });
  p = setTank(p, ids.gf, { origin: { x: 0, y: -15000 }, angleRad: 0, lengthM: 9.6, widthM: 15 });
  for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
  p = setProjectFinished(p, true);
  const sr = p.generated.riser!;
  const fm = sr.feedMain!;
  assert(!!fm && fm.levelId === ids.gf, 'feed main on the pump room level');
  assert(fm.segments.some((s) => s.role === 'main') && fm.segments.some((s) => s.role === 'fdc'), 'main and FDC line');
  assert(fm.sizeIn >= 4 && fm.segments.filter((s) => s.role === 'main').every((s) => s.sizeIn === fm.sizeIn), 'main ≥ 4"');
  const stacksHere = sr.standpipes.filter((s) => s.levelIds.includes(ids.gf));
  assert(fm.valves.filter((v) => v.kind === 'riser-isolation').length === stacksHere.length, 'one riser isolation valve per standpipe');
  const fdcLine = fm.segments.find((s) => s.role === 'fdc')!;
  const onLine = (v: { x: number; y: number }) => {
    for (let i = 0; i + 3 < fdcLine.points.length; i += 2) {
      const a = { x: fdcLine.points[i], y: fdcLine.points[i + 1] }, b = { x: fdcLine.points[i + 2], y: fdcLine.points[i + 3] };
      if (v.x >= Math.min(a.x, b.x) - 1 && v.x <= Math.max(a.x, b.x) + 1 && v.y >= Math.min(a.y, b.y) - 1 && v.y <= Math.max(a.y, b.y) + 1) return true;
    }
    return false;
  };
  const chk = fm.valves.find((v) => v.kind === 'check')!, drip = fm.valves.find((v) => v.kind === 'ball-drip')!;
  assert(!!chk && !!drip && onLine(chk) && onLine(drip), 'check valve and ball drip on the FDC line');
  const dist = (v: { x: number; y: number }) => Math.hypot(v.x - fm.fdc.x, v.y - fm.fdc.y);
  assert(dist(drip) < dist(chk), 'ball drip between the FDC and the check valve');
  assert(!fm.valves.some((v) => (v.kind === 'riser-isolation' || v.kind === 'zone-isolation') && onLine(v)), 'no shutoff valve on the FDC line');
  assert(fm.fdc.inlets >= 2 && !fm.fdc.manual, 'automatic FDC with ≥ 2 inlets');
  const ids2 = new Set(fm.checks.map((c) => c.id));
  for (const k of ['feed-route', 'feed-riser-valves', 'fdc-hookup', 'feed-friction']) assert(ids2.has(k), `check ${k}`);
  assert(fm.checks.find((c) => c.id === 'feed-route')!.status === 'pass', 'feed route pass');
  assert(/NFPA 14/.test(fm.checks.find((c) => c.id === 'fdc-hookup')!.reference), 'FDC hookup cites NFPA 14');
  assert(fm.lengthToFarthestRiserM > 0, 'feed length');
  const ov = feedMainOverlay(p, ids.gf);
  assert(ov.some((o) => o.layer === 'FP-FEED') && ov.some((o) => o.kind === 'symbol' && o.block === 'FP-DEV-FDC-WALL' && o.attrs?.TAG === 'FDC'), 'feed main and FDC drawn on GF');
  assert(feedMainOverlay(p, ids.l1).length === 0, 'nothing on other levels');
  const dwg = generateFireDrawings(designFireProtectionSystem(treeToFireInput(p)), { systemRiser: systemRiserSheetData(p) });
  const sh = dwg.sheets.find((s) => s.number === 'FP-202');
  assert(!!sh && /ZONE CONTROL VALVE/.test(sh.title), 'FP-202 detail sheet');
  const texts = dwg.entities.filter((e) => e.kind === 'text' && e.x >= sh!.originX && e.x <= sh!.originX + sh!.paperWidthMm * sh!.scale).map((e) => (e as { text: string }).text);
  for (const t of [/TAMPER/i, /FLOW SWITCH/i, /SIGHT GLASS/i, /BALL DRIP/i, /CHECK VALVE/i, /FDC/]) assert(texts.some((x) => t.test(x)), `FP-202 shows ${t}`);
  const dxfText = writeDxf(dwg);
  assert(/FDC \d x 2-1\/2"/.test(dxfText) && !/FDC \d x 21\/2/.test(dxfText), 'mixed-number sizes written as 2-1/2" in the DXF');
  console.log(`✓ feed main: ${fm.segments.length} runs, ${fm.valves.length} valves, ${fm.lengthToFarthestRiserM.toFixed(1)} m to the farthest riser`);

  // Without a pump room: no feed main, warn
  const f2 = buildFixture();
  let q: FireProject = f2.project;
  for (const id of [f2.ids.b1, f2.ids.gf, f2.ids.l1, f2.ids.roof]) q = setFloorFinished(q, id, true);
  q = setProjectFinished(q, true);
  assert(q.generated.riser!.feedMain === null && q.generated.riser!.checks.find((c) => c.id === 'feed-route')!.status === 'warn', 'no pump room → feed-route warn');
}

// 5. Files saved before this sub-project: outdated generated data is rebuilt on open
{
  const { project, ids } = buildFixture();
  let p: FireProject = project;
  for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
  p = setProjectFinished(p, true);
  // Simulate an old file: version-1 floor piping with a spine and no trim, a version-1 riser without a feed main
  const old = JSON.parse(serializeFireProject(p));
  for (const l of old.levels) {
    const fp = l.generated?.floorPiping;
    if (!fp) continue;
    fp.version = 1;
    for (const s of fp.systems) { s.spine = { x1: 0, y1: 0, x2: 1, y2: 0 }; delete s.mainRoute; delete s.trim; }
  }
  old.generated.riser.version = 1;
  delete old.generated.riser.feedMain;
  const q = upgradeGeneratedData(parseFireProjectFile(JSON.stringify(old)));
  const l1 = q.levels.find((l) => l.id === ids.l1)!;
  const fp = l1.generated.floorPiping!;
  assert(fp.version === FLOOR_PIPING_VERSION && fp.systems.every((s) => Array.isArray(s.mainRoute) && s.trim.length >= 6), 'old floor piping regenerated with routes and trim');
  assert(q.generated.riser!.version === SYSTEM_RISER_VERSION && q.generated.riser!.feedMain !== undefined, 'old system riser regenerated');
  assert(floorPipingOverlay(q, ids.l1).some((e) => e.layer === 'FP-VALVE'), 'trim drawn after the upgrade');
  // Current data is left as it is (same object)
  assert(upgradeGeneratedData(p) === p, 'current data untouched');
  console.log('✓ outdated generated data rebuilt on open');
}

console.log('fireRouting: all assertions passed');
