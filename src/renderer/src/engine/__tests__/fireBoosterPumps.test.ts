/**
 * Acceptance tests — sub-project 4 addendum: series booster pump sets (duty + standby) in the pump room, with the
 * recommended hookups (NFPA 20-2019 series fire pump units, NFPA 14-2019 §7.9).
 * Run: npx tsx <file>
 */
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { buildFireCalcReport } from '../fireProtection/report';
import {
  registerFloorFinishedHook,
  registerProjectFinishedHook,
  setFloorFinished,
  setProjectFinished
} from '../fireProtection/project/fireProjectModel';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import type { FireProject } from '../fireProtection/project/fireProjectTypes';
import { CHURN_RATIO } from '../fireProtection/riser/riserTypes';
import { assert, buildFixture, buildTower } from './fireProjectFixture';

registerFloorFinishedHook(floorFinishedHook);
registerProjectFinishedHook(riserProjectFinishedHook);

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const ceil5 = (v: number) => Math.ceil(v / 5 - 1e-9) * 5;

function finishedTower(arrangement: FireProject['settings']['arrangement']): FireProject {
  const t = buildTower(6, 4);
  const p0: FireProject = { ...t.project, settings: { ...t.project.settings, arrangement } };
  const p = setProjectFinished(p0, true);
  assert(p.status === 'finished' && p.generated.riser !== null && !p.generated.stale, 'tower finished with a fresh riser');
  return p;
}

// 1. Input: one booster zone per zone above the first, taken from the riser
const p = finishedTower('electric+electric');
const sr = p.generated.riser!;
assert(sr.zones.length === 2, `tower6 zoned in two (${sr.zones.length})`);
const input = treeToFireInput(p);
const bz = input.boosterZones ?? [];
assert(bz.length === 1 && bz[0].zoneIndex === 2 && bz[0].zoneName === sr.zones[1].name, 'one booster zone: zone 2');
assert(bz[0].ratedNetPressurePsi === sr.zones[1].pump.ratedNetPressurePsi, 'rated net from the riser zone pump');
assert(bz[0].netBelowPsi === sr.zones[0].pump.ratedNetPressurePsi && bz[0].churnBelowPsi === sr.zones[0].pump.churnPressurePsi, 'Σ net / churn below');
assert(bz[0].levelNames.length === sr.zones[1].levelIds.length, 'level names of the zone');

// 2. Selection: duty + standby electric boosters, jockey, setpoints, suction
const r = designFireProtectionSystem(input);
assert(r.boosters.length === 1, `one booster set (${r.boosters.length})`);
assert(input.mainZoneDemandPsi === sr.zones[0].demandPsiAtPump, 'main pumps sized for the low zone');
assert(r.pumps.mainPumps.every((x) => x.ratedNetPressurePsi === sr.zones[0].pump.ratedNetPressurePsi), `main pump net = FP-1 zone net (${r.pumps.mainPumps[0].ratedNetPressurePsi} vs ${sr.zones[0].pump.ratedNetPressurePsi})`);
const fails = r.checks.filter((c) => c.status === 'fail');
assert(fails.length === 0, `zoned tower has no failing checks: ${fails.map((c) => `${c.id}: ${c.detail}`).join(' | ')}`);
const b = r.boosters[0];
assert(b.pumps.length === 2 && b.pumps[0].tag === 'BP-2A' && b.pumps[0].role === 'duty' && b.pumps[1].tag === 'BP-2B' && b.pumps[1].role === 'standby', 'BP-2A duty, BP-2B standby');
assert(b.pumps.every((x) => x.driver === 'electric'), 'booster pumps are electric');
assert(b.pumps.every((x) => x.ratedNetPressurePsi === bz[0].ratedNetPressurePsi && x.ratedFlowGpm === bz[0].ratedFlowGpm), 'rated flow / net from the zone');
assert(b.pumps.every((x) => near(x.churnPressurePsi, CHURN_RATIO * x.ratedNetPressurePsi, 0.6)), 'churn 120 % of net');
assert(b.pumps.every((x) => x.pressureAt150Psi >= 0.65 * x.ratedNetPressurePsi - 0.5), '≥ 65 % at 150 % flow');
assert(b.pumps[0].controller.tag === 'BPC-2A' && b.pumps[1].controller.tag === 'BPC-2B', 'controllers BPC-2A / BPC-2B');
assert(b.pumps.every((x) => x.sizes.suctionIn !== 3.5), 'no 3½" suction');
assert(b.jockey.tag === 'JP-Z2' && b.jockey.controller.tag === 'JPC-Z2', 'zone jockey JP-Z2 / JPC-Z2');
const minStatic = Math.max(0, r.pumps.setpoints.jockeyStopPsi - Math.round(r.pumps.mainPumps[0].churnPressurePsi));
const churnTo2 = bz[0].churnBelowPsi + b.pumps[0].churnPressurePsi;
assert(near(b.setpoints.jockeyStopPsi, Math.round(churnTo2 + minStatic), 1), `jockey stop = Σ churn + min static (${b.setpoints.jockeyStopPsi})`);
assert(b.setpoints.jockeyStartPsi === b.setpoints.jockeyStopPsi - 10, 'jockey start = stop − 10');
assert(b.setpoints.dutyStartPsi === b.setpoints.jockeyStartPsi - 5, 'BP-2A start = start − 5');
assert(b.setpoints.standbyStartPsi === b.setpoints.jockeyStartPsi - 15, 'BP-2B start = start − 15');
assert(b.jockey.ratedNetPressurePsi === ceil5(b.setpoints.jockeyStopPsi - (bz[0].churnBelowPsi + minStatic) + 10), 'zone jockey net');
assert(near(b.suctionPressureAtRatedPsi, r.pumps.suctionPressureAtRatedPsi + bz[0].netBelowPsi, 0.6), 'suction at rated = s100 + Σ net below');
assert(near(b.suctionPressureAt150Psi, r.pumps.suctionPressureMinPsi + 0.7 * bz[0].netBelowPsi, 0.6) && b.suctionPressureAt150Psi >= 0, 'suction at 150 % ≥ 0');
assert(near(b.maxSuctionStaticPsi, r.pumps.maxStaticSuctionPsi + bz[0].churnBelowPsi, 0.6), 'max suction static');
assert(near(b.maxDischargeStaticPsi, b.maxSuctionStaticPsi + b.pumps[0].churnPressurePsi, 0.6), 'max discharge static');
assert(b.bypassSizeIn >= b.pumps[0].sizes.dischargeIn && b.zoneMainSizeIn >= b.pumps[0].sizes.dischargeIn, 'bypass / zone main ≥ discharge');

// 3. Booster checks
const bIds = new Set(b.checks.map((c) => c.id));
for (const id of ['booster-sets', 'booster-suction', 'booster-bypass', 'booster-sequence', 'booster-test', 'booster-pressure-rating', 'booster-power'])
  assert(bIds.has(id), `check ${id}`);
assert(b.checks.every((c) => /NFPA/.test(c.reference ?? c.detail)), 'every booster check cites NFPA');
assert(b.checks.find((c) => c.id === 'booster-suction')!.status === 'pass', 'suction pass');
assert(b.checks.find((c) => c.id === 'booster-power')!.status === 'pass', 'electric main set → power pass');
assert(r.checks.some((c) => c.id === 'booster-sets'), 'booster checks merged into result.checks');

// 4. Pump room: booster rows, headers, bypass, test, sensing, drains
const room = r.room;
const tags = new Set(room.equipment.map((e) => e.tag));
for (const t of ['BP-2A', 'BP-2B', 'BPC-2A', 'BPC-2B', 'JP-Z2', 'JPC-Z2']) assert(tags.has(t), `equipment ${t}`);
const byp = room.pipes.find((x) => x.id === 'BYP-Z2');
assert(!!byp && byp.sizeIn === b.bypassSizeIn, 'bypass BYP-Z2');
const onPipe = (pts: [number, number][], x: number, y: number) =>
  pts.slice(1).some(([x2, y2], i) => {
    const [x1, y1] = pts[i];
    return x >= Math.min(x1, x2) - 1 && x <= Math.max(x1, x2) + 1 && y >= Math.min(y1, y2) - 1 && y <= Math.max(y1, y2) + 1;
  });
assert(room.valves.some((v) => v.kind === 'check' && onPipe(byp!.points, v.x, v.y)), 'check valve on the bypass');
assert(room.valves.filter((v) => v.kind === 'os&y-gate' && onPipe(byp!.points, v.x, v.y)).length >= 2, 'two OS&Y on the bypass');
assert(room.pipes.some((x) => x.id === 'TST-Z2' && x.service === 'test'), 'zone test loop TST-Z2');
assert(room.zoneOutlets.length === 1 && room.zoneOutlets[0].zoneIndex === 2 && room.zoneOutlets[0].sizeIn === b.zoneMainSizeIn, 'zone 2 outlet');
assert(room.sensingLines.length === room.equipment.filter((e) => e.kind === 'controller' && /^(FPC|BPC|JPC)/.test(e.tag)).length, 'one sensing line per controller, jockeys included (NFPA 20 §4.32)');
for (const id of ['equipment-clearance', 'sensing-lines', 'pump-drains', 'room-working-space']) {
  const c = room.checks.find((x) => x.id === id);
  assert(!!c && c.status === 'pass', `room check ${id} passes with boosters (${c?.status}: ${c?.detail})`);
}
const noBoost = designFireProtectionSystem({ ...input, boosterZones: undefined });
assert(noBoost.boosters.length === 0 && noBoost.room.zoneOutlets.length === 0, 'no boosters without booster zones');
assert(room.widthMm > noBoost.room.widthMm, `room wider with boosters (${room.widthMm} > ${noBoost.room.widthMm})`);

// 5. Riser check now passes and names the set
const space = sr.checks.find((c) => c.id === 'sys-booster-space')!;
assert(space.status === 'pass' && /BP-2A/.test(space.detail), `sys-booster-space pass: ${space.detail}`);

// 6. Diesel in the main set → booster power warn
const rd = designFireProtectionSystem(treeToFireInput(finishedTower('electric+diesel')));
assert(rd.boosters[0].checks.find((c) => c.id === 'booster-power')!.status === 'warn', 'diesel main set → booster power warn');

// 7. Single-zone project: no boosters
{
  const { project, ids } = buildFixture();
  let q = project;
  for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) q = setFloorFinished(q, id, true);
  q = setProjectFinished(q, true);
  const qi = treeToFireInput(q);
  assert(!qi.boosterZones || qi.boosterZones.length === 0, 'single zone → no booster zones');
  assert(designFireProtectionSystem(qi).boosters.length === 0, 'single zone → no booster sets');
}

// 8. Drawings name the boosters
const dwg = generateFireDrawings(r);
const texts = dwg.entities.filter((e) => e.kind === 'text').map((e) => (e as { text: string }).text);
assert(texts.some((t) => /BP-2A/.test(t)) && texts.some((t) => /BP-2B/.test(t)), 'BP-2A / BP-2B on the drawings');
assert(texts.some((t) => /BYP-Z2|BYPASS/i.test(t)), 'bypass drawn and labelled');
const sheetTexts = (num: string): string[] => {
  const sh = dwg.sheets.find((x) => x.number === num)!;
  const w = sh.paperWidthMm * sh.scale, h = sh.paperHeightMm * sh.scale;
  return dwg.entities
    .filter((e) => e.kind === 'text')
    .map((e) => e as { x: number; y: number; text: string })
    .filter((e) => e.x >= sh.originX && e.x <= sh.originX + w && e.y >= sh.originY && e.y <= sh.originY + h)
    .map((e) => e.text);
};
for (const num of ['FP-101', 'FP-104', 'FP-105'])
  assert(sheetTexts(num).some((t) => /BP-2A/.test(t)) && sheetTexts(num).some((t) => /BP-2B/.test(t)), `${num} shows BP-2A / BP-2B`);
assert(sheetTexts('FP-104').some((t) => /BYPASS|BYP-Z2/i.test(t)) && sheetTexts('FP-104').some((t) => /JP-Z2/.test(t)), 'FP-104 schematic: bypass and zone jockey');
assert(sheetTexts('FP-105').filter((t) => /BP-2|JP-Z2/.test(t)).length >= 3 && sheetTexts('FP-105').some((t) => /BP-2A/.test(t) && /START/i.test(t)), 'FP-105: booster pump schedule and BP-2A start setpoint');
const rep = buildFireCalcReport(r);
assert(/BOOSTER PUMP SETS/.test(rep) && /BP-2A/.test(rep) && /BP-2B/.test(rep) && /JP-Z2/.test(rep) && /booster-bypass/.test(rep), 'calc report has a booster section with its checks');
assert(!/BOOSTER PUMP SETS/i.test(buildFireCalcReport(noBoost)), 'no booster section without boosters');

console.log(`✓ boosters: ${b.pumps.map((x) => `${x.tag} ${x.ratedFlowGpm} gpm @ ${x.ratedNetPressurePsi} psi`).join(', ')}; ${b.jockey.tag}; room ${room.lengthMm} × ${room.widthMm} mm`);
console.log('fireBoosterPumps: all assertions passed');
