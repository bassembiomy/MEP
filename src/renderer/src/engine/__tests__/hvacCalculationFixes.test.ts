/** HVAC calculation fixes. Spec: docs/superpowers/specs/2026-12-23-hvac-calc-fixes-and-drawing-engine-design.md (phase 1). */
import { calculateZoneLoad, humidityRatio, peakSolar, zoneLoadInIp } from '../loadCalc';
import { sizeDuct, sizeDuctConstantVelocity, sizeRoundDuct } from '../ductSizer';
import { sizeDuctAcoustically } from '../acousticDuctEngine';
import { calculateBranchBalancingSchedule, solveDirectedNetworkStaticPressure } from '../staticPressureCalc';
import { STANDARD_DIFFUSER_CATALOG, STANDARD_DUCT_TYPES } from '../hvacCatalogs';
import { convertZoneToUnits, pixelsPerFoot } from '../units';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { executeAirDistributionDesign } from '../airDistributionEngine';
import { generateMasterSchedules } from '../export/exportSchedules';
import { generateSystemCandidates } from '../systemDesigner';
import { validateSystemAirMassBalance } from '../validation/massBalanceValidator';
import { parseDxfText } from '../dxfParser';
import type { ProjectMetadata, Zone } from '../../store/projectStore';

function assert(c: boolean, m: string): void {
  if (!c) throw new Error(`Assertion failed: ${m}`);
}
const near = (a: number, b: number, tol: number, m: string): void => assert(Math.abs(a - b) <= tol * Math.max(1e-9, Math.abs(b)), `${m}: ${a} vs ${b}`);

const ip: ProjectMetadata = { name: 'T', location: 'Cairo', scale: 10, units: 'imperial', outdoorDb: 95, indoorDb: 75 };
const si: ProjectMetadata = { ...ip, units: 'metric', scale: 10 * 3.28084, outdoorDb: 35, indoorDb: (75 - 32) / 1.8 };
const zone = (o: Partial<Zone> = {}): Zone => ({
  id: 'z', name: 'Z', points: [0, 0, 400, 0, 400, 250, 0, 250], spaceTypeId: 'office', ceilingHeight: 10, occupants: 10, diffusers: [], ducts: [], ...o
});

/** Darcy friction of standard air in a galvanised round duct (Colebrook), in. w.g. / 100 ft. */
function darcy(cfm: number, dIn: number): number {
  const d = dIn / 12;
  const v = cfm / ((Math.PI * d * d) / 4);
  const re = (v / 60) * d / 1.6e-4;
  let f = 0.02;
  for (let i = 0; i < 30; i++) f = Math.pow(-2 * Math.log10(0.0003 / d / 3.7 + 2.51 / (re * Math.sqrt(f))), -2);
  return f * (100 / d) * Math.pow(v / 4005, 2);
}
const huebscher = (w: number, h: number): number => (1.3 * Math.pow(w * h, 0.625)) / Math.pow(w + h, 0.25);

// 1. the same room gives the same answer in both unit systems
{
  const a = calculateZoneLoad(zone(), ip);
  const b = calculateZoneLoad(zone({ ceilingHeight: 10 / 3.28084 }), si);
  near(b.totalLoad * 3.412, a.totalLoad, 0.005, 'metric total load');
  near(b.supplyCfm * 2.119, a.supplyCfm, 0.01, 'metric supply');
  near(b.vozCfm * 2.119, 110, 0.02, 'metric outdoor air = 5x10 + 0.06x1000 CFM');
  const c = zoneLoadInIp(b, 'metric');
  near(c.totalLoad, a.totalLoad, 0.005, 'IP view of a metric load');
  near(c.area, 1000, 0.005, 'IP area');
  console.log('✓ metric = imperial');
}
// 2. supply airflow comes from the room load, not from the outdoor-air load
{
  const cool = calculateZoneLoad(zone(), ip);
  assert(cool.roomSensibleLoad < cool.sensibleLoad, 'room load excludes outdoor air');
  near(cool.thermalCfm, cool.roomSensibleLoad / (1.08 * 20), 0.01, 'airflow from room sensible load');
}
// 3. glazing, roof, exterior sides, infiltration, humidity
{
  const none = calculateZoneLoad(zone(), ip);
  assert(none.assumptions.some((s) => /glaz/i.test(s)) && none.assumptions.some((s) => /perimeter/i.test(s)), 'missing envelope inputs are reported');
  const west = calculateZoneLoad(zone({ exteriorSides: ['west'], glazingRatio: 0.4 }), ip);
  // west wall 25 ft x 10 ft x 0.4 = 100 ft² of glass
  // Taken at the hour when glass, walls and roof together peak, so just below the peak of the glass alone.
  const glassPeak = peakSolar({ west: 100 }).incident * 0.4;
  assert(west.solarLoad <= glassPeak + 1 && west.solarLoad > glassPeak * 0.95, 'solar gain = area x irradiance x SHGC at the peak hour of the room');
  assert(peakSolar({ west: 1 }).incident > 180 && peakSolar({ west: 1 }).incident < 290, `west peak irradiance ${peakSolar({ west: 1 }).incident}`);
  assert(peakSolar({ north: 1 }).incident < 90, 'north glass is mostly diffuse');
  assert(peakSolar({ west: 1, east: 1 }).incident < peakSolar({ west: 1 }).incident + peakSolar({ east: 1 }).incident - 50, 'east and west do not peak together');
  assert(!west.assumptions.some((s) => /glaz|perimeter/i.test(s)), 'no envelope assumption once entered');
  const roofless = calculateZoneLoad(zone({ roofExposed: false }), ip);
  const roofLoad = none.roomSensibleLoad - roofless.roomSensibleLoad;
  // The sun adds to the air temperature difference: 0.1 x 1000 ft² x 20 °F is the shaded roof only.
  assert(roofLoad > 0.1 * 1000 * 20 * 2 && roofLoad < 0.1 * 1000 * 90, `sunlit roof ${roofLoad} Btu/h`);
  const insulated = calculateZoneLoad(zone(), { ...ip, building: { uRoof: 0.05, uWall: 0.1, uGlass: 0.3, mass: 'heavy', finish: 'light', dailyRange: 25 } });
  assert(insulated.roomSensibleLoad < none.roomSensibleLoad - roofLoad / 2, 'better construction lowers the load');
  assert(none.assumptions.some((s) => /U values/.test(s)) && !insulated.assumptions.some((s) => /U values/.test(s)), 'assumed U values are reported');
  const inf = calculateZoneLoad(zone({ infiltrationAch: 0.5 }), ip);
  near(inf.roomSensibleLoad - none.roomSensibleLoad, 1.08 * ((0.5 * 10000) / 60) * 20, 0.02, 'infiltration');
  near(humidityRatio(95, 75), 0.0141, 0.03, 'humidity ratio at 95/75 °F');
  const humid = calculateZoneLoad(zone(), { ...ip, outdoorWb: 82, indoorRh: 50 });
  assert(humid.latentLoad > none.latentLoad * 1.4, 'humid climate raises the latent load');
  const wc = calculateZoneLoad(zone({ spaceTypeId: 'toilet-public', exhaustFixtures: 4 }), ip);
  assert(wc.exhaustCfm >= 200 && wc.returnCfm === 0, `toilet exhaust ${wc.exhaustCfm}, return ${wc.returnCfm}`);
  console.log('✓ envelope, humidity, exhaust');
}
// 4. duct sizes respect the friction target
for (const q of [200, 400, 1000, 2000, 4000]) {
  const s = sizeDuct(q, 0.1, 10);
  const real = darcy(q, huebscher(s.widthIn, s.heightIn));
  assert(real <= 0.112, `sizeDuct ${q} CFM: real friction ${real.toFixed(3)}`);
  near(s.frictionRateInWgPer100Ft, real, 0.15, `sizeDuct ${q} reports the actual friction`);
  assert(s.aspectRatio <= 3.5 || s.heightIn >= 24, `aspect ratio ${s.aspectRatio}`);
  const r = sizeRoundDuct(q, 0.1);
  assert(darcy(q, r.diameterIn) <= 0.112, `round ${q} CFM`);
  const c = sizeDuctConstantVelocity(q, 1000, 10);
  near(c.frictionRateInWgPer100Ft, darcy(q, huebscher(c.widthIn, c.heightIn)), 0.15, `constant velocity ${q}`);
  const ac = sizeDuctAcoustically(q);
  near(ac.frictionRateInWgPer100Ft, darcy(q, huebscher(ac.widthIn, ac.heightIn)), 0.15, `acoustic ${q}`);
}
console.log('✓ duct friction');

// 5. static pressure along the real path
{
  const d = (id: string, type: 'trunk' | 'branch' | 'return', p: number[], cfm: number): Zone['ducts'][number] => ({ id, type, points: p, widthIn: 12, heightIn: 10, cfm, sizeLabel: '' });
  const ducts = [
    d('t1', 'trunk', [0, 0, 100, 0], 600),
    d('t2', 'trunk', [100, 0, 400, 0], 300),
    d('b1', 'branch', [100, 0, 100, 50], 300),
    d('b2', 'branch', [400, 0, 400, 50], 300)
  ];
  const difs = [
    { id: 'near', x: 100, y: 50, cfm: 300, size: '', type: 'supply' as const },
    { id: 'far', x: 400, y: 50, cfm: 300, size: '', type: 'supply' as const },
    { id: 'ret', x: 50, y: 90, cfm: 540, size: '', type: 'return' as const }
  ];
  const cp = solveDirectedNetworkStaticPressure(ducts, difs, STANDARD_DIFFUSER_CATALOG, STANDARD_DUCT_TYPES[0], 10);
  const used = cp.supplySegments.filter((s) => s.type === 'straight-duct').map((s) => s.id);
  assert(cp.terminalId === 'far', `critical terminal ${cp.terminalId}`);
  assert(used.join() === 'seg-duct-t1,seg-duct-t2,seg-duct-b2', `path ${used.join()}`);
  const t1 = cp.supplySegments.find((s) => s.id === 'seg-duct-t1')!;
  near(t1.deltaPInWg, (darcy(600, huebscher(12, 10)) * 10) / 100, 0.15, 'actual friction');
  const bal = calculateBranchBalancingSchedule(cp, difs);
  assert(bal.length === 2, 'return grille has no supply damper');
  const nearB = bal.find((b) => b.terminalId === 'near')!;
  const farB = bal.find((b) => b.terminalId === 'far')!;
  assert(nearB.branchResistanceInWg < farB.branchResistanceInWg && farB.pressureDeficitInWg === 0, 'balancing from real path losses');
  near(nearB.pressureDeficitInWg, farB.branchResistanceInWg - nearB.branchResistanceInWg, 0.02, 'damper takes up the difference');
  near(pixelsPerFoot(si), 10, 0.001, 'metric scale to px/ft');
  console.log('✓ static pressure path and balancing');
}
// 6. metric candidates are the same units as imperial ones; oversizing costs score
{
  const a = generateSystemCandidates(30000, 23000, 1000, 'office', 1000, true);
  const b = generateSystemCandidates(30000 / 3.412142, 23000 / 3.412142, 1000 / 2.118880, 'office', 1000 / 10.7639, false);
  assert(a.candidates.map((c) => c.id).join() === b.candidates.map((c) => c.id).join(), 'metric and imperial candidates agree');
  const small = generateSystemCandidates(12000, 9000, 420, 'office', 400, true);
  const best = small.bestOverall!;
  const ratio = (c: typeof best): number => (c.quantity * c.equipment.totalCapacityBtuPerHour) / 12000;
  const smallest = Math.min(...small.candidates.filter((c) => c.isValid).map(ratio));
  assert(ratio(best) < smallest * 1.2, `best unit ${best.equipment.model} is close to the smallest that fits (${smallest.toFixed(2)})`);
  const over = small.candidates.find((c) => (c.quantity * c.equipment.totalCapacityBtuPerHour) / 12000 > 1.5)!;
  assert(over.diagnostics.some((x) => x.code === 'WARN_OVERSIZED'), 'oversized unit is flagged');
}
// 7. air distribution works in feet for every scale and unit system
{
  const big = zone({ points: [0, 0, 500, 0, 500, 300, 0, 300], occupants: 20, systemType: 'concealed' });
  const A = designAirDistributionForZone(big, ip);
  const bigSi = { ...big, points: big.points.map((v) => v * 2), ceilingHeight: 10 / 3.28084 };
  const B = designAirDistributionForZone(bigSi, { ...si, scale: si.scale * 2 });
  const maxX = Math.max(...A.design.supplyTerminals.map((t) => t.position.x));
  assert(maxX <= 50, `terminals in feet (${maxX})`);
  assert(A.design.supplyTerminals.length === B.design.supplyTerminals.length, 'same design in metric');
  assert(A.payload.diffusers.every((q) => q.x >= 0 && q.x <= 500 && q.y >= 0 && q.y <= 300), 'applied positions in pixels');
  assert(Math.max(...A.payload.diffusers.map((q) => q.x)) > 100, 'applied positions scaled back');
  assert(A.payload.outdoorUnitPositions.every((q) => q.y > 300), 'outdoor units outside the room');
  // 50x30 ft office, 20 people: 5x20 + 0.06x1500 = 190 CFM
  near(A.design.outdoorAirSystem.designOutdoorAirCfm, 190, 0.02, 'outdoor air from the space type');
  console.log('✓ air distribution units and outdoor air');
}
// 8. schedules and validation report real states
{
  const des = executeAirDistributionDesign({ roomName: 'R', roomPolygon: [0, 0, 50, 0, 50, 30, 0, 30], roomAreaSqFt: 1500, sensibleLoadBtu: 100000, totalLoadBtu: 130000, requiredCfm: 4000, occupancyCount: 50 });
  const bad = { ...des, serviceZones: des.serviceZones.map((z, i) => (i === 0 ? { ...z, actualCapacityBtu: 1000, outdoorAirConnectionApproved: false } : z)) };
  const sch = generateMasterSchedules(bad);
  assert(sch.equipmentSchedule[0].status !== 'PASS', 'undersized unit is not PASS');
  assert(sch.outdoorAirSchedule[0].deliveredOaCfm === 0 && sch.outdoorAirSchedule[0].status !== 'PASS', 'unconnected unit gets no outdoor air');
  assert(sch.airDistributionSchedule[0].requiredCfm === 4000, 'required airflow is the design airflow');
  assert(validateSystemAirMassBalance(des.serviceZones, des.outdoorAirSystem).status === 'PASS', 'balanced design');
  assert(validateSystemAirMassBalance(des.serviceZones.map((z) => ({ ...z, returnCfm: z.supplyCfm + 200 })), des.outdoorAirSystem).status !== 'PASS', 'unbalanced design is reported');
  console.log('✓ schedules and validation');
}
// 9. unit toggle converts the zone inputs
{
  const z = convertZoneToUnits(zone({ manualCoolingOverride: 12000, manualCfmOverride: 400 }), 'metric');
  near(z.ceilingHeight, 3.05, 0.01, 'height');
  near(z.manualCoolingOverride!, 3517, 0.01, 'load override');
  near(z.manualCfmOverride!, 189, 0.01, 'flow override');
  near(convertZoneToUnits(z, 'imperial').ceilingHeight, 10, 0.01, 'round trip');
}
// 10. DXF with a leading blank line, stray blank lines and empty values
{
  const line = ['0', 'LINE', '8', 'A', '10', '0', '20', '0', '11', '5', '21', '5'];
  const body = ['0', 'SECTION', '2', 'ENTITIES', ...line, '0', 'TEXT', '8', 'A', '1', '', '10', '1', '20', '1', '40', '1', ...line, '0', 'ENDSEC', '0', 'EOF'];
  for (const pre of [[], [''], ['', '', '']]) assert(parseDxfText([...pre, ...body].join('\n')).entities.filter((e) => e.type === 'LINE' || e.points).length === 2, `${pre.length} leading blank lines`);
  console.log('✓ DXF pairing');
}
console.log('All HVAC calculation tests passed.');
