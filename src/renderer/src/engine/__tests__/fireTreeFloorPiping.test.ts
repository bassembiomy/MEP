/**
 * Acceptance tests — sub-project 3: Floor finished generates the floor piping and the real floor demand feeds the pump.
 * Run: npx tsx <file>
 */
import { floorFinishedHook, generateFloorPiping } from '../fireProtection/floor/floorPiping';
import { registerFloorFinishedHook, setFloorFinished, addSystem, updateRoom } from '../fireProtection/project/fireProjectModel';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import type { FireProject, Id, Level } from '../fireProtection/project/fireProjectTypes';
import { assert, buildFixture } from './fireProjectFixture';

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const lvl = (p: FireProject, id: Id): Level => p.levels.find((l) => l.id === id)!;

const unregister = registerFloorFinishedHook(floorFinishedHook);
const { project, ids } = buildFixture();

// 1. Finishing a floor generates its piping
let p = setFloorFinished(project, ids.gf, true);
{
  const fp = lvl(p, ids.gf).generated.floorPiping!;
  const st1 = lvl(p, ids.gf).stairAreas.find((s) => s.tag === 'ST-1')!;
  assert(fp && fp.version === 1 && fp.riser.stairId === st1.id && fp.systems.length === 1, 'piping generated for the one wet system at ST-1');
  const s = fp.systems[0];
  assert(s.calc.passes && s.calc.pressureAtFvPsi <= 60 && s.calc.targetPsi === 60, `passes the 60 psi default (${s.calc.pressureAtFvPsi.toFixed(1)} psi)`);
  assert(s.remoteArea.headIds.length > 0 && s.calc.flowingHeads === s.remoteArea.headIds.length, 'remote area flows');
  const chk = s.checks.find((c) => c.id === 'floor-hydraulics')!;
  assert(chk.status === 'pass' && /NFPA 13/.test(chk.reference), 'floor-hydraulics check cites NFPA 13');
  assert(lvl(p, ids.gf).riser === null, 'auto riser stays auto on the level');
  console.log(`✓ GF generated (${s.calc.flowAtFvGpm.toFixed(0)} gpm @ ${s.calc.pressureAtFvPsi.toFixed(1)} psi at FV)`);
}

// 2. Partial project → floorDemand partial, larger of synthetic / real governs
{
  const input = treeToFireInput(p);
  assert(input.floorDemand?.partial === true && input.floorDemand.cases.length === 1, 'one fresh case, partial');
  const c = input.floorDemand!.cases[0];
  assert(c.levelName === 'Ground Floor' && near(c.fvElevationM, 0 + 2.7, 1e-9), 'GF case at FV elevation 2.7 m');
  const r = designFireProtectionSystem(input);
  const synthetic = designFireProtectionSystem({ ...input, floorDemand: undefined }).demand.sprinkler.pressureAtPumpDischargePsi;
  assert(r.demand.sprinkler.pressureAtPumpDischargePsi >= synthetic - 1e-9, 'partial: never below the synthetic demand');
  console.log('✓ partial project');
}

// 3. All floors finished → the governing real floor demand drives the pump
{
  for (const id of [ids.b1, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
  const input = treeToFireInput(p);
  assert(input.floorDemand?.partial === false, 'complete');
  const names = input.floorDemand!.cases.map((c) => c.levelName).sort();
  assert(JSON.stringify(names) === JSON.stringify(['B1', 'Ground Floor', 'Level 1', 'Level 2', 'Level 3', 'Roof']), `a case per sprinklered level incl. covered: ${names}`);
  const l3 = input.floorDemand!.cases.find((c) => c.levelName === 'Level 3')!;
  const l1 = input.floorDemand!.cases.find((c) => c.levelName === 'Level 1')!;
  assert(near(l3.fvElevationM - l1.fvElevationM, 7.0, 1e-9) && near(l3.pressureAtFvPsi, l1.pressureAtFvPsi, 1e-9), 'covered level: owner numbers at its own elevation');
  const r = designFireProtectionSystem(input);
  const sp = r.demand.sprinkler;
  assert(sp.source === 'floor-piping' && !!sp.governingCase, `source floor-piping, governing ${sp.governingCase}`);
  const gov = input.floorDemand!.cases.find((c) => sp.governingCase!.startsWith(c.levelName))!;
  assert(!!gov && near(sp.sprinklerFlowGpm, gov.flowGpm, 1e-6), 'flow = governing floor flow');
  assert(sp.pressureAtPumpDischargePsi > gov.pressureAtFvPsi, 'pump pressure adds elevation and riser friction');
  assert(sp.rows.length > gov.rows.length, 'rows continue past FV (riser / feed main)');
  console.log(`✓ governing floor ${sp.governingCase}: ${sp.sprinklerFlowGpm.toFixed(0)} gpm @ ${sp.pressureAtPumpDischargePsi.toFixed(1)} psi at the pump`);
}

// 4. Reopen → stale, excluded from the demand
{
  const q = setFloorFinished(p, ids.gf, false);
  assert(lvl(q, ids.gf).generated.stale, 'stale');
  const input = treeToFireInput(q);
  assert(input.floorDemand!.partial && !input.floorDemand!.cases.some((c) => c.levelName === 'Ground Floor'), 'stale level excluded, partial again');
  console.log('✓ reopen');
}

// 5. Two systems on one floor; impossible target fails the check
{
  let q = addSystem(project, ids.gf, { kind: 'sprinkler', systemType: 'dry' }).project;
  const dry = lvl(q, ids.gf).systems.filter((s) => s.kind === 'sprinkler')[1];
  q = updateRoom(q, ids.gf, lvl(q, ids.gf).rooms[2].id, { systemId: dry.id });
  const fp = generateFloorPiping(q, ids.gf);
  assert(fp.systems.length === 2, 'one network per sprinkler system');
  const [a, b] = fp.systems.map((s) => s.nodes.find((n) => n.kind === 'fcva')!);
  assert(near(Math.hypot(a.x - b.x, a.y - b.y), 400, 1), 'floor valves 0.4 m apart at the stair');

  q = { ...q, settings: { ...q.settings, floorValveTargetPsi: 5 } };
  const bad = generateFloorPiping(q, ids.gf).systems[0];
  const chk = bad.checks.find((c) => c.id === 'floor-hydraulics')!;
  assert(!bad.calc.passes && chk.status === 'fail' && /target|short/i.test(chk.detail), `fails with the shortfall: ${chk.detail}`);
  console.log('✓ two systems / impossible target');
}

// 6. Save / open keeps the generated piping
{
  const back = parseFireProjectFile(serializeFireProject(p));
  assert(JSON.stringify(lvl(back, ids.gf).generated.floorPiping) === JSON.stringify(lvl(p, ids.gf).generated.floorPiping), 'floor piping round-trips');
  console.log('✓ project file');
}

unregister();
console.log('\nAll tree floor piping tests passed.');
