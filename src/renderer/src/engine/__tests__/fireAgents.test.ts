/**
 * Acceptance tests — sub-project 5: FM-200 (NFPA 2001-2018) and CO2 (NFPA 12-2018) total flooding per room.
 * Run: npx tsx <file>
 */
import { agentFloorFinishedHook, altitudeFactor, designAgentRoom, hfc227eaSpecificVolume, projectAgentDesigns } from '../fireProtection/agent/agentDesign';
import { agentOverlay } from '../fireProtection/agent/agentOverlay';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { sprinklerPlanData } from '../fireProtection/drawing/sheetSprinklerPlan';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { pointInPolygon } from '../fireProtection/project/levelGeometry';
import {
  addLevel,
  addRoom,
  addSystem,
  createFireProject,
  registerFloorFinishedHook,
  setDrawing,
  setFloorFinished,
  updateRoom,
  type RoomPatch
} from '../fireProtection/project/fireProjectModel';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import type { AgentRoomDesign } from '../fireProtection/agent/agentTypes';
import { assert, buildFixture, mmDrawing, rect, text, wall } from './fireProjectFixture';

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const up1 = (v: number) => Math.ceil(v * 10 - 1e-9) / 10;
const CF = 1 - (0.04 * (300 * 0.3048)) / 305; // project default site elevation 300 ft = 91.44 m
const ids = (d: AgentRoomDesign) => new Set(d.checks.map((c) => c.id));
const chk = (d: AgentRoomDesign, id: string) => d.checks.find((c) => c.id === id)!;

// 1. Tables
{
  assert(altitudeFactor(0) === 1 && near(altitudeFactor(305), 0.96, 1e-12) && near(altitudeFactor(-920), 1.11, 1e-12), 'altitude table points');
  assert(near(altitudeFactor(152.5), 0.98, 1e-12) && near(altitudeFactor(5000), 0.66, 1e-12) && near(altitudeFactor(-2000), 1.11, 1e-12), 'interpolated / clamped');
  assert(near(hfc227eaSpecificVolume(20), 0.13716, 1e-12), 'S = 0.1269 + 0.000513 T');
  console.log('✓ tables');
}

// 2. Fixture server room on Level 1 (10 × 20 × 3.0 m, data centre → Class C, FM-200)
{
  const { project, ids: lv } = buildFixture();
  const l1 = project.levels.find((l) => l.id === lv.l1)!;
  const room = l1.rooms[1];
  const d = designAgentRoom(project, lv.l1, room.id);
  assert(d.agent === 'fm200' && d.fireClass === 'C' && d.co2Hazard === null && d.normallyOccupied, 'FM-200, Class C, occupied');
  assert(near(d.areaM2, 200, 1e-6) && near(d.heightM, 3.0, 1e-9) && near(d.volumeM3, 600, 1e-6), 'V = 600 m³');
  assert(near(d.designConcentrationPct, 7.02, 1e-9), 'Class C = 5.2 × 1.35 = 7.02 %');
  assert(near(d.altitudeFactor, CF, 1e-9) && near(d.specificVolumeM3Kg!, 0.13716, 1e-12), 'CF and S(20 °C)');
  const W = up1((CF * 600) / 0.13716 * (7.02 / 92.98));
  assert(near(d.agentMassKg, W, 1e-9) && near(W, 326.4, 1e-9), `W = ${d.agentMassKg} kg (hand 326.4)`);
  assert(d.cylinders.count === 2 && d.cylinders.sizeL === 180 && near(d.cylinders.fillKgEach, 163.2, 1e-9), `2 × 180 L at 163.2 kg (${d.cylinders.label})`);
  assert(near(d.cylinders.fillDensityKgL, 163.2 / 180, 1e-9) && near(d.suppliedMassKg, 326.4, 1e-9), 'fill density 0.907 kg/L');
  const x = (326.4 / CF) * (0.1269 + 0.000513 * 30) / 600;
  assert(near(d.maxConcentrationPct, (100 * x) / (1 + x), 1e-6) && d.noaelPct === 9 && d.loaelPct === 10.5, `Cmax at 30 °C ${d.maxConcentrationPct.toFixed(2)} %`);
  assert(chk(d, 'agent-concentration-safety').status === 'pass', 'below NOAEL');

  assert(d.nozzles.length === 6 && d.nozzles.every((n) => n.tier === 1 && near(n.elevM, 2.7, 1e-9)), `6 nozzles, one tier at 2.7 m (${d.nozzles.length})`);
  assert(d.nozzles.every((n) => pointInPolygon(n.x, n.y, room.polygon)), 'nozzles inside the room');
  const xs = [...new Set(d.nozzles.map((n) => Math.round(n.x)))].sort((a, b) => a - b);
  const ys = [...new Set(d.nozzles.map((n) => Math.round(n.y)))].sort((a, b) => a - b);
  assert(xs.length === 2 && ys.length === 3 && near(xs[0], 32500, 1) && near(ys[0], 3333.3, 1), `grid 2 × 3 centred (${xs} / ${ys})`);
  assert(d.dischargeTimeS === 10 && d.flowUnit === 'kg/s' && near(d.nozzleFlow, 326.4 / 10 / 6, 1e-9), 'FM-200 10 s');
  assert(pointInPolygon(d.cylinderAt.x, d.cylinderAt.y, room.polygon), 'cylinders inside the room');
  // estimated pipes: the segment at the cylinders carries the whole flow, sizes from the table
  const TABLE: [number, number][] = [[0.5, 1.2], [0.75, 2.3], [1, 3.6], [1.25, 6.4], [1.5, 8.6], [2, 14.1], [2.5, 20.4], [3, 31.8], [4, 54.5]];
  const sizeFor = (q: number) => TABLE.find(([, m]) => q <= m + 1e-9)![0];
  assert(d.pipes.length >= 6 && d.pipes.every((s) => s.sizeIn === sizeFor(s.flow)), 'pipe sizes from the estimating table');
  assert(d.pipes.some((s) => near(s.flow, 32.64, 1e-6) && near(s.x1, d.cylinderAt.x, 1e-6) && near(s.y1, d.cylinderAt.y, 1e-6)), 'trunk from the cylinders carries 32.6 kg/s');
  for (const id of ['agent-quantity', 'agent-concentration-safety', 'agent-cylinders', 'agent-nozzles', 'agent-discharge', 'agent-enclosure', 'agent-flow-calc']) {
    assert(ids(d).has(id), `check ${id}`);
  }
  assert(chk(d, 'agent-flow-calc').status === 'warn' && /listed/i.test(chk(d, 'agent-flow-calc').detail), 'verify with the listed flow calc');
  assert(d.checks.every((c) => /NFPA 2001/.test(c.reference)), 'FM-200 checks cite NFPA 2001');
  console.log(`✓ server room: ${d.agentMassKg} kg, ${d.cylinders.label}, Cmax ${d.maxConcentrationPct.toFixed(2)} %`);
}

/** One level with a drawing and the given rooms; returns project, level id and room ids. */
function level(rooms: { poly: number[]; type: string; patch?: RoomPatch }[], systems: ('fm200' | 'co2')[]): { p: FireProject; lid: Id; rids: Id[] } {
  let p = createFireProject({ name: 'A' });
  const l = addLevel(p, { name: 'L', elevationM: 0, floorToFloorM: 4.5 });
  p = setDrawing(l.project, l.id, mmDrawing('L.dxf', [wall(rect(0, 0, 40000, 30000)), text(1, 1, 'X')]));
  for (const s of systems) p = addSystem(p, l.id, { kind: s }).project;
  const rids: Id[] = [];
  for (const r of rooms) {
    const a = addRoom(p, l.id, { polygon: r.poly, roomTypeId: r.type });
    p = a.project;
    if (r.patch) p = updateRoom(p, l.id, a.id, r.patch);
    rids.push(a.id);
  }
  return { p, lid: l.id, rids };
}

// 3. FM-200 class A (archive) and concentration overrides
{
  const { p, lid, rids } = level([{ poly: rect(0, 0, 10000, 6000), type: 'archive' }], ['fm200']);
  const d = designAgentRoom(p, lid, rids[0]);
  assert(d.fireClass === 'A' && near(d.designConcentrationPct, 6.24, 1e-9), 'Class A = 5.2 × 1.2 = 6.24 %');
  const low = updateRoom(p, lid, rids[0], { agentOverrides: { designConcentrationPct: 5 } });
  assert(near(designAgentRoom(low, lid, rids[0]).designConcentrationPct, 6.24, 1e-9), 'override never below the minimum');
  const hi = updateRoom(p, lid, rids[0], { agentOverrides: { designConcentrationPct: 8 } });
  assert(near(designAgentRoom(hi, lid, rids[0]).designConcentrationPct, 8, 1e-9), 'override raises it');
  const cls = updateRoom(p, lid, rids[0], { agentOverrides: { fireClass: 'B' } });
  assert(near(designAgentRoom(cls, lid, rids[0]).designConcentrationPct, 8.71, 1e-9), 'Class B = 6.7 × 1.3 = 8.71 %');
  // above LOAEL: fail when occupied, warn when not
  const over = updateRoom(p, lid, rids[0], { agentOverrides: { designConcentrationPct: 11 } });
  assert(chk(designAgentRoom(over, lid, rids[0]), 'agent-concentration-safety').status === 'fail', '> LOAEL occupied → fail');
  const overU = updateRoom(p, lid, rids[0], { agentOverrides: { designConcentrationPct: 11, normallyOccupied: false } });
  assert(chk(designAgentRoom(overU, lid, rids[0]), 'agent-concentration-safety').status === 'warn', '> LOAEL unoccupied → warn');
  const mid = updateRoom(p, lid, rids[0], { agentOverrides: { designConcentrationPct: 9.5 } });
  const m = designAgentRoom(mid, lid, rids[0]);
  assert(m.maxConcentrationPct > 9 && m.maxConcentrationPct <= 10.5 && chk(m, 'agent-concentration-safety').status === 'warn', 'NOAEL < Cmax ≤ LOAEL → warn (5 min egress)');
  console.log('✓ FM-200 classes and overrides');
}

// 4. CO2: generator (surface, unoccupied), electrical room (deep-seated), occupied office (fails)
{
  const { p, lid, rids } = level(
    [
      { poly: rect(0, 0, 8000, 6000), type: 'generator' },
      { poly: rect(10000, 0, 5000, 5000), type: 'electrical', patch: { protection: 'co2' } },
      { poly: rect(20000, 0, 6000, 5000), type: 'office', patch: { protection: 'co2' } }
    ],
    ['co2']
  );
  const g = designAgentRoom(p, lid, rids[0]);
  assert(g.agent === 'co2' && g.co2Hazard === 'surface' && !g.normallyOccupied && near(g.volumeM3, 192, 1e-6), 'generator 8 × 6 × 4 m surface fire');
  assert(near(g.designConcentrationPct, 34, 1e-9) && g.volumeFactorKgM3 === 0.8 && g.minQuantityKg === 113.5 && g.materialConversionFactor === 1, 'Table 5.3.3(b): 0.80 kg/m³, min 113.5 kg, MCF 1');
  assert(near(g.agentMassKg, up1(CF * 192 * 0.8), 1e-9), `W = ${g.agentMassKg} kg (hand ${up1(CF * 153.6)})`);
  assert(g.cylinders.count === 4 && g.cylinders.fillKgEach === 45.4 && near(g.suppliedMassKg, 181.6, 1e-9) && g.reserveCylinders === 4, '4 × 45.4 kg, reserve 4');
  assert(g.dischargeTimeS === 60 && g.flowUnit === 'kg/min' && g.nozzles.length === 2 && near(g.nozzleFlow, 181.6 / 2, 1e-9), 'surface: 1 min, 2 nozzles');
  assert(chk(g, 'co2-occupancy').status === 'pass' && /lockout/i.test(chk(g, 'co2-occupancy').detail) && /20 s/.test(chk(g, 'co2-occupancy').detail) && /odor/i.test(chk(g, 'co2-occupancy').detail), 'unoccupied: lockout, 20 s delay, odorizer listed');
  assert(g.checks.every((c) => /NFPA 12/.test(c.reference)), 'CO2 checks cite NFPA 12');

  const e = designAgentRoom(p, lid, rids[1]);
  assert(e.co2Hazard === 'dry-electrical' && near(e.designConcentrationPct, 50, 1e-9) && near(e.volumeM3, 87.5, 1e-6), 'dry electrical 50 %');
  assert(e.volumeFactorKgM3 === 1.33 && e.minQuantityKg === 91 && near(e.agentMassKg, up1(CF * Math.max(87.5 * 1.33, 91)), 1e-9), 'V > 56.6 m³: 1.33 kg/m³, min 91 kg');
  assert(e.dischargeTimeS === 420, 'deep-seated: design concentration within 7 min');
  const rate = (e.suppliedMassKg * Math.log(1 / 0.7)) / Math.log(100 / 50) / 2;
  assert(near(e.nozzleFlow * e.nozzles.length, rate, 1e-6), '30 % within 2 min sets the rate');

  const o = designAgentRoom(p, lid, rids[2]);
  const occ = chk(o, 'co2-occupancy');
  assert(o.normallyOccupied && occ.status === 'fail' && /FM-200|clean agent/i.test(occ.detail), `occupied office → fail, suggests clean agent: ${occ.detail}`);
  console.log(`✓ CO2: generator ${g.agentMassKg} kg, electrical ${e.agentMassKg} kg, office fails`);
}

// 5. Floor finished hook, covered levels, overlay, file, schedule sheet
{
  const unA = registerFloorFinishedHook(agentFloorFinishedHook);
  const unF = registerFloorFinishedHook(floorFinishedHook);
  const { project, ids: lv } = buildFixture();
  let p = setFloorFinished(project, lv.l1, true);
  const l1 = p.levels.find((l) => l.id === lv.l1)!;
  assert(l1.generated.agents?.length === 1 && l1.generated.agents[0].roomId === l1.rooms[1].id && !!l1.generated.floorPiping, 'agents and piping both generated');
  assert(p.levels.find((l) => l.id === lv.l2)!.generated.agents === null, 'covered level holds nothing itself');
  const all = projectAgentDesigns(p);
  assert(all.length === 3 && new Set(all.map((d) => d.levelId)).size === 3 && all.every((d) => d.agentMassKg === all[0].agentMassKg), 'one design per level incl. covered L2, L3');

  const ov = agentOverlay(p, lv.l2);
  assert(ov.filter((o) => o.layer === 'FP-AGENT' && o.kind === 'symbol' && o.block === 'FP-EQ-AGENT-NOZ').length === 6, 'six nozzle symbols drawn on covered L2');
  assert(ov.some((o) => o.kind === 'text' && /FM-200/.test(o.text ?? '') && /180 L/.test(o.text ?? '')), 'label with agent and cylinders');
  assert(ov.some((o) => o.layer === 'FP-AGENT' && o.kind === 'line'), 'estimated pipes drawn');
  const plan = sprinklerPlanData(p).find((d) => d.levelId === lv.l1)!;
  assert(plan.overlay.some((o) => o.layer === 'FP-AGENT'), 'plan sheet includes the agent layer');

  const back = parseFireProjectFile(serializeFireProject(p));
  assert(JSON.stringify(back.levels.find((l) => l.id === lv.l1)!.generated.agents) === JSON.stringify(l1.generated.agents), 'agents round-trip');
  const old = JSON.parse(serializeFireProject(project)) as { levels: { generated: Record<string, unknown> }[] };
  for (const l of old.levels) delete l.generated.agents;
  assert(parseFireProjectFile(JSON.stringify(old)).levels.every((l) => l.generated.agents === null), 'older files open with agents: null');

  const dwg = generateFireDrawings(designFireProtectionSystem(treeToFireInput(p)), { sprinklerPlans: sprinklerPlanData(p), agentSchedule: all });
  assert(dwg.sheets.some((s) => s.number === 'FP-301' && /GASEOUS/i.test(s.title)), 'FP-301 gaseous suppression schedule');

  p = setFloorFinished(p, lv.l1, false);
  assert(projectAgentDesigns(p).length === 3 && agentOverlay(p, lv.l1).some((o) => o.layer === 'FP-AGENT'), 'reopened: designs stay live (no Finish gate), still drawn');
  unA();
  unF();
  console.log('✓ hook, overlay, file, FP-301');
}

console.log('\nAll gaseous agent tests passed.');
