/**
 * Acceptance tests — sub-project 4: system riser, standpipes, floor valves and the whole-system pressure check
 * (single zone → pressure zones with series boosters → PRVs only as the last resort).
 * Run: npx tsx <file>
 */
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { generateSystemRiser, riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { riserPlanOverlay } from '../fireProtection/riser/riserPlanOverlay';
import { systemRiserSheetData } from '../fireProtection/drawing/sheetSystemRiser';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { designFireProtectionSystem, systemDemandFor } from '../fireProtection/fireProtectionEngine';
import {
  addLevel,
  addRoom,
  addStairArea,
  addSystem,
  createFireProject,
  makeTypical,
  registerFloorFinishedHook,
  registerProjectFinishedHook,
  setDrawing,
  setFloorFinished,
  setProjectFinished
} from '../fireProtection/project/fireProjectModel';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import { CHURN_RATIO, ELEMENT_STATIC_LIMIT_PSI, MAX_ZONE_HEIGHT_FT, type SystemRiser } from '../fireProtection/riser/riserTypes';
import { assert, buildFixture, mmDrawing, rect, text, wall } from './fireProjectFixture';

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const ceil5 = (v: number) => Math.ceil(v / 5 - 1e-9) * 5;
const FT = 3.28084;

const unFloor = registerFloorFinishedHook(floorFinishedHook);

/** Every level finished (owners; covered levels follow their owner). */
function finishedFixture(): { p: FireProject; ids: ReturnType<typeof buildFixture>['ids'] } {
  const { project, ids } = buildFixture();
  let p = project;
  for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
  return { p, ids };
}

/** n storeys of ftf m (GF, L1 typical for L2…L(n−1)), roof at n·ftf; office 20 × 20 m, stair ST-1 serving the roof. */
function tower(n: number, ftf: number): { p: FireProject; levelIds: Id[]; roofId: Id } {
  let p = createFireProject({ name: 'Tower', number: 'T-1', designer: 'QA' });
  const levelIds: Id[] = [];
  for (let i = 0; i < n; i++) {
    const r = addLevel(p, { name: i === 0 ? 'Ground Floor' : `Level ${i}`, elevationM: i * ftf, floorToFloorM: ftf });
    p = r.project;
    levelIds.push(r.id);
  }
  const rf = addLevel(p, { name: 'Roof', elevationM: n * ftf, floorToFloorM: 0, isRoof: true });
  p = rf.project;
  for (const id of [levelIds[0], levelIds[1], rf.id]) {
    p = setDrawing(p, id, mmDrawing('x.dxf', [wall(rect(0, 0, 30000, 24000)), text(1, 1, 'X')]));
    p = addRoom(p, id, { polygon: rect(0, 0, 20000, 20000), roomTypeId: id === rf.id ? 'mechanical' : 'office' }).project;
    p = addStairArea(p, id, { polygon: rect(25000, 0, 4000, 6000), tag: 'ST-1', servesRoof: true }).project;
    p = addSystem(p, id, { kind: 'sprinkler', systemType: 'wet' }).project;
    p = addSystem(p, id, { kind: 'standpipe' }).project;
  }
  if (n > 2) p = makeTypical(p, levelIds[1], levelIds.slice(2));
  for (const id of [levelIds[0], levelIds[1], rf.id]) p = setFloorFinished(p, id, true);
  return { p, levelIds: [...levelIds, rf.id], roofId: rf.id };
}

/** Invariants every SystemRiser must hold. */
function assertInvariants(p: FireProject, sr: SystemRiser, label: string): void {
  const all = sr.zones.flatMap((z) => z.levelIds);
  const sorted = [...p.levels].sort((a, b) => a.elevationM - b.elevationM).map((l) => l.id);
  assert(JSON.stringify(all) === JSON.stringify(sorted), `${label}: zones partition the levels bottom-up`);
  assert(sr.steps.length === 3 && sr.steps.map((s) => s.step).join() === '1,2,3', `${label}: three steps`);
  assert(sr.zones.every((z, i) => z.index === i + 1 && z.expressRiser === i > 0), `${label}: zone index / express riser`);
  let sumNet = 0;
  let sumChurn = 0;
  for (const z of sr.zones) {
    const exp = z.index === 1 ? ceil5(z.demandPsiAtPump - sr.suction.at100Psi) : Math.max(5, ceil5(z.demandPsiAtPump - sr.suction.at100Psi - sumNet));
    assert(z.pump.ratedNetPressurePsi === exp, `${label}: ${z.name} pump net ${z.pump.ratedNetPressurePsi} = ${exp}`);
    assert(near(z.pump.churnPressurePsi, CHURN_RATIO * z.pump.ratedNetPressurePsi, 1e-9), `${label}: churn 120 %`);
    assert(z.pump.tag === (z.index === 1 ? 'FP-1' : `BP-${z.index}`), `${label}: pump tag ${z.pump.tag}`);
    assert(z.pump.inSeriesWith === (z.index === 1 ? null : sr.zones[z.index - 2].pump.tag), `${label}: series chain`);
    sumNet += z.pump.ratedNetPressurePsi;
    sumChurn += z.pump.churnPressurePsi;
    assert(near(z.maxStaticPsi, sr.suction.maxStaticPsi + sumChurn, 1e-6), `${label}: ${z.name} discharge static`);
    for (const e of z.elements) {
      const s = sr.suction.maxStaticPsi + sumChurn - 0.433 * (e.elevationM - sr.pumpCLElevationM) * FT;
      assert(near(e.staticPsi, s, 1e-6), `${label}: ${e.levelName} ${e.kind} ${e.tag} static ${e.staticPsi.toFixed(2)} = ${s.toFixed(2)}`);
      assert(e.limitPsi === ELEMENT_STATIC_LIMIT_PSI, `${label}: limit 175`);
      assert((e.prv !== null) === (e.staticPsi > e.limitPsi + 1e-9), `${label}: PRV exactly where static > 175 (${e.levelName} ${e.kind})`);
      assert(z.levelIds.includes(e.levelId), `${label}: element in its zone`);
    }
    const els = z.elements.map((e) => e.elevationM);
    const h = els.length >= 2 ? (Math.max(...els) - Math.min(...els)) * FT : 0;
    assert(near(z.heightFt, h, 1e-6), `${label}: zone height`);
  }
  const ids = new Set(sr.checks.map((c) => c.id));
  for (const id of ['sys-strategy', 'sys-hose-static', 'sys-sprinkler-static', 'sys-max-pressure', 'sys-component-rating', 'sys-zone-height', 'sys-zone-demand', 'sys-fcva', 'sys-drain-riser']) {
    assert(ids.has(id), `${label}: check ${id}`);
  }
  assert(sr.checks.every((c) => /NFPA/.test(c.reference) && c.detail.length > 10), `${label}: checks cite NFPA`);
  assert(sr.checks.find((c) => c.id === 'sys-zone-demand')!.status === 'pass', `${label}: every zone demand met`);
  assert(ids.has('sys-booster-space') === sr.zones.length > 1, `${label}: booster-space check only when zoned`);
  const anyOutletPrv = sr.zones.some((z) => z.elements.some((e) => e.kind !== 'floor-valve' && e.prv));
  assert(sr.drainRiser.sizeIn === (anyOutletPrv ? 3 : 2) && sr.mainDrainIn === 2, `${label}: drain riser ${sr.drainRiser.sizeIn}"`);
}

// 0. systemDemandFor = the demand half of designFireProtectionSystem
{
  const { p } = finishedFixture();
  const input = treeToFireInput(p);
  const full = designFireProtectionSystem(input);
  const half = systemDemandFor(input);
  assert(JSON.stringify(half.demand) === JSON.stringify(full.demand), 'same demand');
  assert(half.standpipe !== null && half.standpipe.pressureAtPumpDischargePsi === full.standpipe!.pressureAtPumpDischargePsi, 'same standpipe hydraulics');
  console.log('✓ systemDemandFor');
}

// 1. Fixture (B1 … Roof, 18 m): one zone, no PRVs; elements match the engine's own outlet statics
{
  const { p, ids } = finishedFixture();
  const sr = generateSystemRiser(p);
  const r = designFireProtectionSystem(treeToFireInput(p));
  assertInvariants(p, sr, 'fixture');
  assert(sr.version === 2 && sr.strategy === 'single-zone' && sr.zones.length === 1 && sr.zones[0].name === 'Single zone', `single zone (${sr.strategy})`);
  assert(sr.steps[0].outcome === 'solved' && sr.steps[1].outcome === 'skipped' && sr.steps[2].outcome === 'skipped', 'step 1 solved, 2 and 3 skipped');
  const z = sr.zones[0];
  assert(z.pump.ratedNetPressurePsi === r.pumps.mainPumps[0].ratedNetPressurePsi && near(z.pump.ratedFlowGpm, r.pumps.mainPumps[0].ratedFlowGpm, 1e-9), 'zone pump = the selected fire pump');
  assert(near(sr.pumpCLElevationM, r.standpipe!.pumpCLElevationM, 1e-9) && near(sr.suction.maxStaticPsi, r.pumps.maxStaticSuctionPsi, 1e-9), 'same pump CL / suction');
  const hose = z.elements.filter((e) => e.kind === 'hose-outlet');
  const engineOutlets = r.standpipe!.risers.flatMap((x) => x.outlets.filter((o) => !o.isRoofOutlet).map((o) => ({ tag: x.tag, o })));
  assert(hose.length === engineOutlets.length && hose.length === 10, `hose outlets: ST-1 / ST-2 × 5 levels (${hose.length})`);
  for (const { tag, o } of engineOutlets) {
    const e = hose.find((h) => h.tag === tag && h.levelId === o.floorId)!;
    assert(!!e && near(e.staticPsi, o.staticPsi, 1e-6) && near(e.elevationM, o.elevationM, 1e-9), `${tag} ${o.floorName} = engine static ${o.staticPsi.toFixed(1)}`);
  }
  const roofOut = z.elements.filter((e) => e.kind === 'roof-outlet');
  assert(roofOut.length === 1 && roofOut[0].tag === 'ST-1' && roofOut[0].levelId === ids.roof, 'roof outlet on ST-1');
  const fvs = z.elements.filter((e) => e.kind === 'floor-valve');
  assert(fvs.length === 6 && sr.floorValves.length === 6, 'a floor valve per sprinklered level (incl. covered L2, L3)');
  assert(z.elements.every((e) => e.prv === null), 'no PRVs');
  for (const fv of sr.floorValves) {
    const td = fv.feedSizeIn <= 2 ? 0.75 : fv.feedSizeIn < 4 ? 1.25 : 2;
    assert(fv.testAndDrainIn === td && fv.testOrificeK === 5.6 && fv.zoneIndex === 1 && fv.prv === null, `${fv.levelName} FCVA T&D ${fv.testAndDrainIn}" for ${fv.feedSizeIn}" feed`);
  }
  assert(sr.standpipes.map((s) => s.tag).join() === 'ST-1,ST-2' && sr.standpipes[0].servesRoof && sr.standpipes[0].levelIds.includes(ids.roof), 'two standpipes, ST-1 to the roof');
  assert(sr.drainRiser.stairTag === 'ST-1', 'drain riser in the floor riser stair');
  assert(sr.fdc !== null && sr.fdc.inlets >= 2, 'FDC carried over');
  console.log(`✓ fixture: single zone, FP-1 ${z.pump.ratedNetPressurePsi} psi, max static ${Math.max(...z.elements.map((e) => e.staticPsi)).toFixed(1)} psi`);
}

// 2. Six-storey tower: one zone would put 184 psi on the GF outlet → two zones with a series booster, no PRVs
{
  const t = tower(6, 4);
  const { levelIds, roofId } = t;
  const sr = generateSystemRiser(t.p);
  const p: FireProject = { ...t.p, generated: { riser: sr, stale: false } };
  assertInvariants(p, sr, 'tower6');
  assert(sr.strategy === 'zoned' && sr.zones.length === 2, `zoned in two (${sr.strategy}, ${sr.zones.length})`);
  assert(sr.steps[0].outcome === 'not-enough' && /175/.test(sr.steps[0].detail) && sr.steps[1].outcome === 'solved' && sr.steps[2].outcome === 'skipped', 'step 1 not enough, step 2 solved');
  assert(sr.zones[0].name === 'Low zone' && sr.zones[1].name === 'High zone', 'Low / High zone');
  assert(sr.zones.every((z) => z.elements.every((e) => e.staticPsi <= 175 && e.prv === null)), 'every element ≤ 175 psi without PRVs');
  assert(sr.zones.every((z) => z.heightFt <= MAX_ZONE_HEIGHT_FT), 'zones ≤ 275 ft');
  assert(sr.zones[1].levelIds.includes(roofId) && sr.zones[0].levelIds[0] === levelIds[0], 'GF low, roof high');
  // Greedy: the low zone is as tall as possible — one more level would exceed 175 psi at its bottom outlet
  const z1 = sr.zones[0];
  const nextLevel = sr.zones[1].levelIds[0];
  const nextElev = p.levels.find((l) => l.id === nextLevel)!.elevationM;
  assert(z1.topElevationM < nextElev, 'zones are stacked');
  assert(sr.checks.find((c) => c.id === 'sys-booster-space')!.status === 'pass' && /BP-2A/.test(sr.checks.find((c) => c.id === 'sys-booster-space')!.detail), 'booster sets placed in the pump room');
  assert(sr.checks.find((c) => c.id === 'sys-strategy')!.status === 'pass' && /zone/i.test(sr.checks.find((c) => c.id === 'sys-strategy')!.detail), 'strategy explained');
  console.log(`✓ tower 6: ${sr.zones.map((z) => `${z.name} ${z.levelIds.length} levels ${z.pump.tag} ${z.pump.ratedNetPressurePsi} psi`).join(' / ')}`);

  // Plan overlay: low-zone level shows the high zone's express riser; a high-zone level shows its own zone
  const lo = riserPlanOverlay(p, levelIds[1]);
  const loText = lo.filter((o) => o.kind === 'text').map((o) => o.text ?? '');
  assert(lo.some((o) => o.layer === 'FP-STANDPIPE' && o.kind === 'symbol' && /^FP-RISER-/.test(o.block ?? '') && !o.dashed) && lo.some((o) => o.block === 'FP-VLV-HOSE25'), 'standpipe riser symbol and hose valve');
  assert(loText.some((t) => /SP ST-1/.test(t) && /Low zone/.test(t)), `riser tag names the low zone: ${loText.join(' | ')}`);
  assert(lo.some((o) => o.layer === 'FP-STANDPIPE' && o.kind === 'symbol' && o.dashed) && loText.some((t) => /XR BP-2/.test(t)), 'express riser of the high zone');
  const hiLevel = sr.zones[1].levelIds.find((id) => id !== roofId)!;
  const hi = riserPlanOverlay(p, hiLevel);
  const hiText = hi.filter((o) => o.kind === 'text').map((o) => o.text ?? '');
  assert(hiText.some((t) => /High zone/.test(t)) && !hiText.some((t) => /XR/.test(t)), 'high zone level: own riser, no express riser');
  assert(lo.some((o) => o.layer === 'FP-PIPE-DRAIN' && o.kind === 'line') && loText.some((t) => /T&D/.test(t)), 'FCVA test & drain to the drain riser');
  const roofTexts = riserPlanOverlay(p, roofId).filter((o) => o.kind === 'text').map((o) => o.text ?? '');
  assert(roofTexts.some((t) => /ROOF OUTLET/i.test(t)), 'roof outlet on the roof plan');
}

// 3. Thirty-storey tower: even four zones leave outlets above 175 psi → PRVs, the fewest found
{
  const { p } = tower(30, 4);
  const sr = generateSystemRiser(p);
  assertInvariants(p, sr, 'tower30');
  assert(sr.strategy === 'prv', `PRVs as the last resort (${sr.strategy})`);
  assert(sr.steps[0].outcome === 'not-enough' && sr.steps[1].outcome === 'not-enough' && sr.steps[2].outcome === 'solved', 'steps 1 and 2 not enough');
  const prvs = sr.zones.flatMap((z) => z.elements.filter((e) => e.prv));
  assert(prvs.length > 0 && prvs.every((e) => e.prv!.setPsi === (e.kind === 'floor-valve' ? 165 : 175) && e.prv!.reason.length > 5), 'PRVs set 175 (outlets) / 165 (floor valves)');
  assert(sr.zones.length >= 2, 'zoning still used to reduce PRVs');
  assert(sr.drainRiser.sizeIn === 3, '3" drain riser with outlet PRVs');
  const names = new Set(prvs.map((e) => e.levelName));
  assert([...names].every((n) => sr.steps[2].detail.includes(n)), 'step 3 names the levels with PRVs');
  const floorPrv = sr.floorValves.filter((f) => f.prv);
  assert(floorPrv.every((f) => f.prv!.setPsi === 165 && /relief/i.test(f.prv!.reason)), 'floor PRVs need a relief valve (NFPA 13 §16.11)');
  const maxP = sr.checks.find((c) => c.id === 'sys-max-pressure')!;
  assert(maxP.status === (Math.max(...sr.zones.map((z) => z.maxStaticPsi)) > 350 ? 'fail' : 'pass'), 'max pressure check');
  console.log(`✓ tower 30: ${sr.zones.length} zones, ${prvs.length} PRVs`);
}

// 4. Project finished hook writes / stales the riser, file round trip, drawings
{
  const unProj = registerProjectFinishedHook(riserProjectFinishedHook);
  let { p } = finishedFixture();
  p = setProjectFinished(p, true);
  assert(p.generated.riser !== null && p.generated.riser.version === 2 && !p.generated.stale, 'riser generated on Project finished');
  const back = parseFireProjectFile(serializeFireProject(p));
  assert(JSON.stringify(back.generated.riser) === JSON.stringify(p.generated.riser), 'riser round-trips');

  const data = systemRiserSheetData(p);
  assert(data !== null, 'sheet data for a fresh riser');
  const dwg = generateFireDrawings(designFireProtectionSystem(treeToFireInput(p)), { systemRiser: data });
  const sh = dwg.sheets.find((s) => s.number === 'FP-201');
  assert(!!sh && /RISER/i.test(sh.title), 'FP-201 system riser diagram');

  const q = setProjectFinished(p, false);
  assert(q.generated.stale && systemRiserSheetData(q) === null, 'reopened: stale, no sheet');
  assert(riserPlanOverlay(q, q.levels[1].id).every((o) => o.layer !== 'FP-STANDPIPE'), 'stale riser not drawn');
  unProj();
  console.log('✓ project finished hook, file, FP-201');
}

// 5. Floor control valve PRV trim on the plan: PRV, relief valve and both gauges (spec §4, NFPA 13 §16.11)
{
  const { p } = tower(30, 4);
  const sr = generateSystemRiser(p);
  const fresh: FireProject = { ...p, status: 'finished', generated: { riser: sr, stale: false } };
  const fv = sr.floorValves.find((f) => f.prv);
  assert(!!fv, 'tower 30 has a floor valve with a PRV');
  const syms = riserPlanOverlay(fresh, fv!.levelId).filter((o) => o.kind === 'symbol');
  const prvSym = syms.find((o) => o.block === 'FP-VLV-PRV');
  assert(!!prvSym && /^PRV-\S+$/.test(prvSym.attrs?.TAG ?? '') && /165/.test(prvSym.attrs?.REMARKS ?? ''), `PRV symbol with its tag and set pressure on the plan (${syms.map((o) => o.block).join(' | ')})`);
  assert(syms.some((o) => o.block === 'FP-VLV-RLF' && /^RV-\S+$/.test(o.attrs?.TAG ?? '')), 'relief valve symbol on the plan');
  assert(syms.filter((o) => o.block === 'FP-DEV-PG' && /^PG-\S+-(IN|OUT)$/.test(o.attrs?.TAG ?? '')).length === 2, 'inlet and outlet gauges on the plan');
  const noPrv = sr.floorValves.find((f) => !f.prv);
  if (noPrv) assert(!riserPlanOverlay(fresh, noPrv.levelId).some((o) => o.block === 'FP-VLV-PRV'), 'no PRV symbol where the floor valve has none');
  console.log('✓ floor valve PRV trim on the plan');
}

unFloor();
console.log('\nAll system riser tests passed.');
