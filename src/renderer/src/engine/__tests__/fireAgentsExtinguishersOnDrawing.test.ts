/**
 * Sub-project 10 — FM-200 / CO2 and portable extinguishers on the drawing
 * (spec docs/superpowers/specs/2026-12-06-fire-agents-extinguishers-on-drawing-design.md).
 */
import { designAgentRoom, freshOwnerAgents, liveAgentDesigns, projectAgentDesigns } from '../fireProtection/agent/agentDesign';
import { agentOverlay } from '../fireProtection/agent/agentOverlay';
import { extinguisherCoverage, extinguisherOverlay, levelExtinguishers } from '../fireProtection/floor/extinguisherLayout';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { levelModelDrawing } from '../fireProtection/export/levelModelDxf';
import { writeIfc } from '../fireProtection/export/ifcWriter';
import { pointInPolygon } from '../fireProtection/project/levelGeometry';
import {
  addAgentEnclosure,
  addExtinguisher,
  addLevel,
  addRoom,
  addSystem,
  assignAgentToRoom,
  createFireProject,
  deleteExtinguisher,
  moveAgentNozzle,
  moveExtinguisher,
  resetAgentLayout,
  resetExtinguishers,
  setAgentCylinder,
  setDrawing
} from '../fireProtection/project/fireProjectModel';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import type { AgentRoomDesign } from '../fireProtection/agent/agentTypes';
import { assert, mmDrawing, rect, text, wall } from './fireProjectFixture';

const FT = 0.3048;
const chk = (d: AgentRoomDesign, id: string) => d.checks.find((c) => c.id === id);
const pts = (flat: number[]): [number, number][] => {
  const o: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i], flat[i + 1]]);
  return o;
};
/** Distance from (x, y) to the polygon boundary (drawing units). */
function edgeDist(x: number, y: number, poly: number[]): number {
  const p = pts(poly);
  let best = Infinity;
  for (let i = 0; i < p.length; i++) {
    const [ax, ay] = p[i];
    const [bx, by] = p[(i + 1) % p.length];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** One unfinished level (drawing in mm, 100 × 80 m outline) with the given rooms. */
function level(rooms: { poly: number[]; type: string }[]): { p: FireProject; lid: Id; rids: Id[] } {
  let p = createFireProject({ name: 'SP10' });
  const l = addLevel(p, { name: 'L1', elevationM: 0, floorToFloorM: 4 });
  p = setDrawing(l.project, l.id, mmDrawing('L1.dxf', [wall(rect(0, 0, 100000, 80000)), text(1, 1, 'X')]));
  const rids: Id[] = [];
  for (const r of rooms) {
    const a = addRoom(p, l.id, { polygon: r.poly, roomTypeId: r.type });
    p = a.project;
    rids.push(a.id);
  }
  return { p, lid: l.id, rids };
}
const lvl = (p: FireProject, lid: Id) => p.levels.find((l) => l.id === lid)!;

// 1. Live agent design: no Finish gate
{
  const { p: p0, lid, rids } = level([{ poly: rect(0, 0, 10000, 6000), type: 'office' }, { poly: rect(12000, 0, 8000, 6000), type: 'office' }]);
  assert(lvl(p0, lid).status !== 'finished', 'level is open');
  assert((freshOwnerAgents(p0, lid) ?? []).length === 0, 'no agent rooms yet');
  const p = assignAgentToRoom(p0, lid, rids[0], 'clean-agent-fm200');
  const room = lvl(p, lid).rooms.find((r) => r.id === rids[0])!;
  assert(room.protection === 'clean-agent-fm200' && room.protectionOverridden, 'protection set and marked overridden');
  const sys = lvl(p, lid).systems.filter((s) => s.kind === 'fm200');
  assert(sys.length === 1 && room.systemId === sys[0].id, 'FM-200 system created and assigned');
  const live = liveAgentDesigns(p, lid);
  assert(live.length === 1 && live[0].roomId === rids[0], 'live design for the room');
  const fresh = freshOwnerAgents(p, lid);
  assert(!!fresh && fresh.length === 1, 'freshOwnerAgents is live (no Finish gate)');
  assert(live[0].nozzles.length > 0 && live[0].nozzles.every((n) => pointInPolygon(n.x, n.y, room.polygon)), 'nozzles inside the room');
  assert(projectAgentDesigns(p).length === 1, 'projectAgentDesigns is live');
  assert(agentOverlay(p, lid).some((o) => o.kind === 'symbol' && o.block === 'FP-EQ-AGENT-NOZ'), 'nozzle symbols on the level overlay');
  assert(agentOverlay(p, lid).some((o) => o.kind === 'symbol' && o.block === 'FP-EQ-AGENT-CYL' && !!o.attrs?.TAG), 'cylinder symbol with a TAG');
  console.log('✓ live agent design without Finish floor');
}

// 2. Tool API: the CO2 system is created once and reused
{
  const { p: p0, lid, rids } = level([{ poly: rect(0, 0, 8000, 6000), type: 'generator' }, { poly: rect(10000, 0, 6000, 6000), type: 'generator' }]);
  let p = assignAgentToRoom(p0, lid, rids[0], 'co2');
  p = assignAgentToRoom(p, lid, rids[1], 'co2');
  const co2 = lvl(p, lid).systems.filter((s) => s.kind === 'co2');
  assert(co2.length === 1, `one CO2 system (${co2.length})`);
  assert(lvl(p, lid).rooms.every((r) => r.protection === 'co2' && r.systemId === co2[0].id), 'both rooms on it');
  assert(liveAgentDesigns(p, lid).every((d) => d.agent === 'co2'), 'CO2 designs');
  // an existing system is reused, not duplicated
  const { p: q0, lid: ql, rids: qr } = level([{ poly: rect(0, 0, 8000, 6000), type: 'office' }]);
  const withSys = addSystem(q0, ql, { kind: 'fm200', name: 'FM-200 A' });
  const q = assignAgentToRoom(withSys.project, ql, qr[0], 'clean-agent-fm200');
  assert(lvl(q, ql).systems.filter((s) => s.kind === 'fm200').length === 1 && lvl(q, ql).rooms[0].systemId === withSys.id, 'existing FM-200 system reused');
  // CO2 in an occupied office: protection set, the occupancy check fails (NFPA 12 §4.3), nothing silently swapped
  const occ = assignAgentToRoom(q0, ql, qr[0], 'co2');
  const od = liveAgentDesigns(occ, ql)[0];
  assert(od.agent === 'co2' && od.checks.some((c) => c.id === 'co2-occupancy' && c.status === 'fail'), 'CO2 occupied → fail');
  console.log('✓ assignAgentToRoom');
}

// 3. Draw an enclosure
{
  const { p: p0, lid } = level([]);
  const poly = [20000, 20000, 28000, 20000, 28000, 24000, 24000, 24000, 24000, 27000, 20000, 27000]; // L-shaped
  const a = addAgentEnclosure(p0, lid, poly, 'clean-agent-fm200');
  const r = lvl(a.project, lid).rooms.find((x) => x.id === a.id)!;
  assert(!!r && r.protection === 'clean-agent-fm200' && r.protectionOverridden && /FM-200 enclosure/.test(r.name), `enclosure room "${r?.name}"`);
  assert(!!r.systemId && lvl(a.project, lid).systems.some((s) => s.id === r.systemId && s.kind === 'fm200'), 'assigned to an FM-200 system');
  const d = liveAgentDesigns(a.project, lid);
  assert(d.length === 1 && d[0].nozzles.every((n) => pointInPolygon(n.x, n.y, poly)), 'designed live, nozzles inside the L');
  const c = addAgentEnclosure(p0, lid, rect(40000, 0, 6000, 5000), 'co2');
  const rc = lvl(c.project, lid).rooms.find((x) => x.id === c.id)!;
  assert(rc.protection === 'co2' && /CO2 enclosure/.test(rc.name), 'CO2 enclosure');
  console.log('✓ addAgentEnclosure');
}

// 4. Cylinder drag
{
  const { p: p0, lid, rids } = level([{ poly: rect(0, 0, 10000, 8000), type: 'office' }, { poly: rect(10000, 0, 4000, 8000), type: 'office' }]);
  const p = assignAgentToRoom(p0, lid, rids[0], 'clean-agent-fm200');
  const base = liveAgentDesigns(p, lid)[0];
  assert(chk(base, 'agent-cylinder-location')?.status === 'pass', 'automatic bank location passes');
  const moved = setAgentCylinder(p, lid, rids[0], { x: 9000, y: 7000 });
  const d = liveAgentDesigns(moved, lid)[0];
  assert(d.cylinderAt.x === 9000 && d.cylinderAt.y === 7000, 'bank at the dragged point');
  assert(d.pipes.some((s) => s.x1 === 9000 && s.y1 === 7000), 'trunk starts at the bank');
  assert(lvl(moved, lid).rooms[0].agentOverrides?.cylinderAt?.x === 9000, 'stored in agentOverrides.cylinderAt');
  const next = liveAgentDesigns(setAgentCylinder(p, lid, rids[0], { x: 12000, y: 4000 }), lid)[0];
  assert(chk(next, 'agent-cylinder-location')?.status === 'pass', 'bank in the neighbouring room passes');
  const out = liveAgentDesigns(setAgentCylinder(p, lid, rids[0], { x: 30000, y: 30000 }), lid)[0];
  const oc = chk(out, 'agent-cylinder-location');
  assert(oc?.status === 'fail' && !!oc.location && /NFPA 2001/.test(oc.reference), 'outside every room → fail, located, NFPA 2001');
  console.log('✓ cylinder drag');
}

// 5. Nozzle drag and reset
{
  const { p: p0, lid, rids } = level([{ poly: rect(0, 0, 20000, 10000), type: 'office' }]);
  const p = assignAgentToRoom(p0, lid, rids[0], 'clean-agent-fm200');
  const base = liveAgentDesigns(p, lid)[0];
  assert(chk(base, 'agent-nozzle-coverage')?.status === 'pass' && chk(base, 'agent-nozzle-inside')?.status === 'pass', 'automatic grid covers the room');
  // pile every nozzle into one corner → coverage fails
  let bad = p;
  const nPts = base.nozzles.filter((n) => n.tier === 1).length;
  assert(nPts >= 2, `several grid points (${nPts})`);
  for (let i = 0; i < nPts; i++) bad = moveAgentNozzle(bad, lid, rids[0], i, { x: 500 + i * 10, y: 500 });
  const d = liveAgentDesigns(bad, lid)[0];
  assert(d.nozzles.filter((n) => n.tier === 1).every((n) => n.x < 600 && n.y === 500), 'nozzles moved');
  const cov = chk(d, 'agent-nozzle-coverage');
  assert(cov?.status === 'fail' && !!cov.location && cov.location.x > 10000, `coverage fails at the far end (${JSON.stringify(cov?.location)})`);
  assert(d.pipes.some((s) => (s.x2 === 500 && s.y2 === 500) || (s.x2 === 510 && s.y2 === 500)), 'pipes re-routed to the moved nozzles');
  const outside = liveAgentDesigns(moveAgentNozzle(p, lid, rids[0], 0, { x: -2000, y: 500 }), lid)[0];
  assert(chk(outside, 'agent-nozzle-inside')?.status === 'fail', 'nozzle outside the enclosure → fail');
  const reset = liveAgentDesigns(resetAgentLayout(bad, lid, rids[0]), lid)[0];
  assert(chk(reset, 'agent-nozzle-coverage')?.status === 'pass' && JSON.stringify(reset.nozzles) === JSON.stringify(base.nozzles), 'reset restores the automatic layout');
  const back = parseFireProjectFile(serializeFireProject(bad));
  assert(JSON.stringify(lvl(back, lid).rooms[0].agentOverrides?.nozzleMoves) === JSON.stringify(lvl(bad, lid).rooms[0].agentOverrides?.nozzleMoves), 'nozzle moves round-trip');
  void designAgentRoom;
  console.log('✓ nozzle drag / reset');
}

// U-shaped corridor: two 30 m arms 2 m wide, 2 m apart (not walkable), joined at the east end.
const U = [0, 0, 32000, 0, 32000, 6000, 0, 6000, 0, 4000, 30000, 4000, 30000, 2000, 0, 2000];

/** Adds the extinguishers system to the level. */
const withFe = (p: FireProject, lid: Id) => addSystem(p, lid, { kind: 'extinguishers' }).project;

// 6. Auto-placement on polygons with walking distance
{
  const { p: p0, lid, rids } = level([{ poly: U, type: 'corridor' }, { poly: rect(0, 10000, 20000, 15000), type: 'office' }]);
  const p = withFe(p0, lid);
  assert(lvl(p, lid).extinguisherLayout == null, 'layout automatic (not stored)');
  const units = levelExtinguishers(p, lid);
  assert(units.length >= 2 && units.every((u) => !u.manual), `auto units (${units.length})`);
  for (const u of units) {
    const r = lvl(p, lid).rooms.find((x) => x.id === u.roomId);
    assert(!!r && pointInPolygon(u.x, u.y, r.polygon), `${u.tag} inside its room`);
    assert(edgeDist(u.x, u.y, r!.polygon) <= 200, `${u.tag} wall-mounted (${edgeDist(u.x, u.y, r!.polygon).toFixed(0)} mm)`);
  }
  assert(new Set(units.map((u) => u.tag)).size === units.length && units.every((u) => /^FE-L1-\d{2}$/.test(u.tag)), 'unique tags FE-L1-nn');
  const cov = extinguisherCoverage(p, lid);
  const walk = cov.checks.find((c) => c.id === 'fe-walk-travel');
  assert(walk?.status === 'pass' && cov.gaps.length === 0, `walking travel covered (worst ${cov.worstFt.toFixed(1)} ft)`);
  assert(cov.worstFt <= 75 + 1e-6, 'worst ≤ 75 ft (NFPA 10 Table 6.2.1.1)');
  assert(units.some((u) => u.roomId === rids[0]) && units.some((u) => u.roomId === rids[1]), 'units in both rooms');
  console.log(`✓ auto placement: ${units.length} units, worst walk ${cov.worstFt.toFixed(1)} ft`);
}

// 7. Walking distance, not straight line: one unit at the west end of the south arm leaves the north arm uncovered
{
  const { p: p0, lid } = level([{ poly: U, type: 'corridor' }]);
  let p = withFe(p0, lid);
  const auto = levelExtinguishers(p, lid);
  const keep = addExtinguisher(p, lid, { x: 300, y: 1000 });
  p = keep.project;
  for (const u of auto) p = deleteExtinguisher(p, lid, u.id);
  const units = levelExtinguishers(p, lid);
  assert(units.length === 1 && units[0].manual, 'one manual unit left');
  assert(units[0].x <= 200, `snapped to the west wall (${units[0].x})`);
  const cov = extinguisherCoverage(p, lid);
  const walk = cov.checks.find((c) => c.id === 'fe-walk-travel')!;
  assert(walk.status === 'fail' && !!walk.location, 'walking travel fails');
  assert(walk.location!.y > 4000, `gap in the north arm (${JSON.stringify(walk.location)})`);
  // the north arm's west end is 4 m in a straight line but ~60 m of walking away
  assert(cov.gaps.some((g) => g.x <= 1000 && g.y >= 4000 && g.y + g.h <= 6000 + 1), 'red gap at the north-west end');
  assert(cov.worstFt * FT > 50, `worst walk > 50 m (${(cov.worstFt * FT).toFixed(1)} m)`);
  console.log('✓ walking distance');
}

// 8. Area rule in a large open room
{
  const { p: p0, lid, rids } = level([{ poly: rect(0, 0, 60000, 60000), type: 'office' }]);
  const p = withFe(p0, lid);
  const units = levelExtinguishers(p, lid).filter((u) => u.roomId === rids[0]);
  const areaFt2 = 3600 / (FT * FT);
  assert(units.length >= Math.ceil(areaFt2 / 11250), `≥ ${Math.ceil(areaFt2 / 11250)} units for ${areaFt2.toFixed(0)} ft² (${units.length})`);
  const cov = extinguisherCoverage(p, lid);
  assert(cov.checks.find((c) => c.id === 'fe-walk-travel')?.status === 'pass', 'travel passes');
  assert(cov.checks.find((c) => c.id === 'fe-area-per-unit')?.status === 'pass', 'area per unit passes');
  console.log(`✓ area rule: ${units.length} units`);
}

// 9. Edit: delete → gap; add back → pass; move; reset
{
  const { p: p0, lid } = level([{ poly: rect(0, 0, 60000, 2000), type: 'corridor' }]);
  let p = withFe(p0, lid);
  const auto = levelExtinguishers(p, lid);
  assert(extinguisherCoverage(p, lid).checks.find((c) => c.id === 'fe-walk-travel')?.status === 'pass', 'auto passes');
  const east = auto.reduce((a, b) => (b.x > a.x ? b : a));
  p = deleteExtinguisher(p, lid, east.id);
  const stored = lvl(p, lid).extinguisherLayout;
  assert(!!stored && stored.units.length === auto.length - 1, 'delete materialises the layout');
  const f = extinguisherCoverage(p, lid).checks.find((c) => c.id === 'fe-walk-travel')!;
  assert(f.status === 'fail' && f.location!.x > 45000, `gap at the east end (${JSON.stringify(f.location)})`);
  const add = addExtinguisher(p, lid, { x: 59000, y: 1500 });
  p = add.project;
  const added = levelExtinguishers(p, lid).find((u) => u.id === add.id)!;
  assert(added.manual && Math.abs(added.y - 1850) <= 1, `snapped to the north wall, inset 0.15 m (${added.y})`);
  assert(extinguisherCoverage(p, lid).checks.find((c) => c.id === 'fe-walk-travel')?.status === 'pass', 'added back → pass');
  p = moveExtinguisher(p, lid, add.id, { x: 58000, y: 300 });
  const mv = levelExtinguishers(p, lid).find((u) => u.id === add.id)!;
  assert(Math.abs(mv.y - 150) <= 1 && Math.abs(mv.x - 58000) <= 1, `moved and snapped to the south wall (${mv.x}, ${mv.y})`);
  const back = parseFireProjectFile(serializeFireProject(p));
  assert(JSON.stringify(lvl(back, lid).extinguisherLayout) === JSON.stringify(lvl(p, lid).extinguisherLayout), 'layout round-trips');
  p = resetExtinguishers(p, lid);
  assert(lvl(p, lid).extinguisherLayout == null && levelExtinguishers(p, lid).length === auto.length, 'reset → automatic');
  // a stored unit outside every room is flagged
  const odd = addExtinguisher(withFe(p0, lid), lid, { x: 90000, y: 70000 });
  const oddU = levelExtinguishers(odd.project, lid).find((u) => u.id === odd.id)!;
  assert(oddU.roomId === null && extinguisherCoverage(odd.project, lid).checks.some((c) => c.id === 'fe-outside-room' && c.status === 'fail'), 'unit outside every room → fail');
  console.log('✓ add / move / delete / reset');
}

// 10. Outputs
{
  const { p: p0, lid, rids } = level([
    { poly: [0, 0, 20000, 0, 20000, 12000, 10000, 12000, 10000, 6000, 0, 6000], type: 'office' }, // L-shaped office
    { poly: rect(22000, 0, 8000, 6000), type: 'office' }
  ]);
  let p = withFe(p0, lid);
  p = assignAgentToRoom(p, lid, rids[1], 'clean-agent-fm200');
  const units = levelExtinguishers(p, lid);
  const ov = extinguisherOverlay(p, lid);
  assert(ov.filter((o) => o.kind === 'symbol' && o.block === 'FP-EQ-EXT').length === units.length, 'one FE symbol per unit on the overlay');

  const dxf = levelModelDrawing(p, lid, { background: false });
  const ins = dxf.entities.filter((e) => e.kind === 'insert') as { kind: 'insert'; block: string; attrs: Record<string, string> }[];
  const feTags = ins.filter((e) => e.block === 'FP-EQ-EXT').map((e) => e.attrs.TAG).sort();
  assert(JSON.stringify(feTags) === JSON.stringify(units.map((u) => u.tag).sort()), `level DXF FE blocks with TAG attribs (${feTags.length})`);
  assert(ins.some((e) => e.block === 'FP-EQ-AGENT-NOZ') && ins.some((e) => e.block === 'FP-EQ-AGENT-CYL'), 'level DXF agent blocks');

  const input = treeToFireInput(p);
  const zone = input.extinguishers!.zones.find((z) => z.name === lvl(p, lid).rooms[0].name)!;
  assert(!!zone.polygonM && zone.polygonM.length === 12, 'zone carries the real room polygon (m)');
  const res = designFireProtectionSystem(input);
  const placed = res.extinguishers!.zones.flatMap((z) => z.extinguishers);
  assert(JSON.stringify(placed.map((e) => e.tag).sort()) === JSON.stringify(units.map((u) => u.tag).sort()), 'design result uses the layout tags');
  assert(res.extinguishers!.zones.find((z) => z.zoneName === zone.name)!.count === units.filter((u) => u.roomId === rids[0]).length, 'zone count = layout units');

  const dwg = generateFireDrawings(res, { agentSchedule: projectAgentDesigns(p) });
  const inSheet = (no: string) => {
    const sh = dwg.sheets.find((s) => s.number === no)!;
    const w = sh.paperWidthMm * sh.scale, h = sh.paperHeightMm * sh.scale;
    return (x: number, y: number) => x >= sh.originX && x <= sh.originX + w && y >= sh.originY && y <= sh.originY + h;
  };
  assert(!!dwg.sheets.find((s) => s.number === 'FP-108'), 'FP-108 present');
  const in108 = inSheet('FP-108');
  assert(dwg.entities.some((e) => e.kind === 'polyline' && e.closed && e.points.length === 6 && e.points.every(([x, y]) => in108(x, y))), 'FP-108 draws the L-shaped room polygon');
  assert(!!dwg.sheets.find((s) => s.number === 'FP-302'), 'FP-302 gaseous suppression plans present');
  const in302 = inSheet('FP-302');
  assert(dwg.entities.some((e) => e.kind === 'insert' && e.block === 'FP-EQ-AGENT-NOZ' && in302(e.x, e.y)), 'FP-302 shows nozzles');

  const ifc = writeIfc(p, res, { timestamp: '2026-12-06T00:00:00' });
  const feIfc = (ifc.match(/'PortableFireExtinguisher'/g) ?? []).length;
  assert(feIfc === units.length, `IFC extinguishers (${feIfc} / ${units.length})`);
  assert(/NFPA 10-2022/.test(ifc), 'IFC Pset cites NFPA 10-2022');
  console.log('✓ outputs: DXF blocks, FP-108 polygons, FP-302, IFC');
}

console.log('fireAgentsExtinguishersOnDrawing: all passed');
