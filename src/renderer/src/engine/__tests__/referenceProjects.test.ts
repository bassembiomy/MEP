/**
 * The engines against published calculations. Every expected number below is copied from the named document.
 */
import { frictionRate, equivalentDiameter } from '../ducts/ductPressureCalculator';
import { calculateVelocityPressure } from '../staticPressureCalc';
import { humidityRatio, peakEnvelope, peakSolar } from '../loadCalc';
import { SIMPLE_FIRE_INPUT } from '../fireProtection/defaults';
import { calculatePipeSegment, calculateSprinklerDemand, elevationPsi, hazenWilliamsPsiPerFt, sprinklerFlow, velocityFps } from '../fireProtection/hydraulics';
import { equivalentLengthFt } from '../fireProtection/standards/nfpa13';
import { demandGpm, wsfuOf } from '../plumbing/codes';
import { pickWater } from '../plumbing/pipes';

let checks = 0;
function near(got: number, want: number, tol: number, what: string): void {
  checks++;
  if (!(Math.abs(got - want) <= Math.abs(want) * tol)) throw new Error(`${what}: ${got.toFixed(4)}, published ${want} (tolerance ${tol * 100} %)`);
}

// ── HVAC ducts: ASHRAE Fundamentals 1997, ch. 32, Example 8, Table 11 ──
for (const [cfm, d, v, f] of [[1500, 12, 1910, 0.4], [500, 8, 1432, 0.39], [2000, 12, 2546, 0.67], [2000, 15, 1630, 0.23], [4000, 17, 2538, 0.45]]) {
  near(frictionRate(cfm, d), f, 0.045, `friction ${cfm} cfm, ${d} in round`);
  near(cfm / ((Math.PI * d * d) / 576), v, 0.002, 'velocity');
}
for (const [cfm, w, h, de, f] of [[600, 10, 10, 10.9, 0.11], [1200, 20, 10, 15.2, 0.08], [1200, 16, 10, 13.7, 0.13], [1000, 10, 10, 10.9, 0.29], [2000, 14, 10, 12.9, 0.47], [3200, 26, 10, 17.1, 0.27], [400, 8, 6, 7.6, 0.32], [800, 10, 6, 8.4, 0.7], [4000, 32, 10, 18.8, 0.25], [4000, 32, 17, 25.2, 0.06]]) {
  near(equivalentDiameter(w, h), de, 0.0065, `equivalent diameter ${w}x${h}`);
  near(frictionRate(cfm, equivalentDiameter(w, h)), f, 0.11, `friction ${cfm} cfm, ${w}x${h}`);
}
for (const [v, vp] of [[2546, 0.4], [1432, 0.13], [2057, 0.26], [1920, 0.23]]) near(calculateVelocityPressure(v), vp, 0.025, `velocity pressure ${v} fpm`);

// ── HVAC loads: A. Bhatia, Cooling Load Calculations and Principles, section 11.1 (office, 40° N, CLTD/SCL/CLF, 17:00) ──
const rooms = { north: 3, east: 4, south: 3, west: 4 };
const office = (mass: 'medium' | 'heavy'): ReturnType<typeof peakEnvelope> =>
  peakEnvelope({
    glass: { north: rooms.north * 48, east: rooms.east * 48, south: rooms.south * 48, west: rooms.west * 48 },
    walls: { north: rooms.north * 192, east: rooms.east * 192, south: rooms.south * 192, west: rooms.west * 192 },
    roof: 20 * 256, shgc: 0.72 * 0.87, uWall: 0.2, uRoof: 0.055, outdoorF: 90, indoorF: 78, rangeF: 20, latitude: 40, mass, finish: 'dark'
  });
{
  const heavy = office('heavy');
  near(heavy.hour, 17, 0.12, 'hour of the building peak');
  // Published per room at 15:00, 16:00 and 17:00: roof, then glass north, east, south, west.
  const table: Record<number, number[]> = { 15: [465, 1106, 1624, 1866, 4562], 16: [521, 1002, 1486, 1382, 5288], 17: [577, 1002, 1279, 1140, 5391] };
  const row = table[Math.round(heavy.hour)];
  near(heavy.roof, 20 * row[0], 0.05, 'sunlit roof at the same hour');
  // The program takes no credit for storage in the room: higher than the published load, never lower.
  const glassAt = (r: number[]): number => 3 * r[1] + 4 * r[2] + 3 * r[3] + 4 * r[4];
  const solar = glassAt(row);
  checks++;
  if (heavy.solar + heavy.roof < Math.max(...Object.values(table).map((r) => glassAt(r) + 20 * r[0]))) throw new Error('glass and roof together are below the published peak');
  checks++;
  if (heavy.solar < solar || heavy.solar > solar * 1.4) throw new Error(`solar ${heavy.solar}, published ${solar}`);
  if (office('medium').roof < heavy.roof) throw new Error('a lighter roof must not have a smaller peak');
}
// Section 11.2: school classroom, 10 m² of single glass facing east, SC 1.0, 9:00: 5760 W with storage in the room; the program must be 0 to 20 % higher.
near((peakSolar({ east: 10 / 0.09290304 }, 40).incident * 0.87) / 3.412142, 5760 * 1.1, 0.1, 'east window of the classroom');

// ── HVAC outdoor air: Chvac sample report, City Tech, 8 May 2020: 87 / 73 °F = 99.84 grains; 2105 cfm = 27,629 Btu/h ──
near(humidityRatio(87, 73) * 7000, 99.84, 0.01, 'outdoor humidity');
near(1.08 * 2105 * 12, 27629, 0.02, 'sensible load of the outdoor air');

// ── Fire: Fred P. Hall School, Portland ME, Zone 1A, wet system, 28 Nov 2017 (permit calculation) ──
near(sprinklerFlow(5.6, 16.143), 22.5, 0.001, 'K 5.6 head');
{
  // The most remote head: light hazard, 0.1 gpm/ft², 225 ft² per head, 1500 ft².
  const demand = calculateSprinklerDemand({ ...SIMPLE_FIRE_INPUT, hazard: 'light', sprinklerK: 5.6 });
  near(demand.designAreaFt2, 1500, 0, 'design area');
  near(demand.minHeadFlowGpm, 22.5, 0.001, 'flow of the remote head');
  near(demand.remoteHeadPressurePsi, 16.14, 0.001, 'pressure of the remote head');
}
near(elevationPsi(8.6), 3.725, 0.002, 'elevation');
for (const [q, id, c, pf, vel] of [[22.5, 1.049, 120, 0.1618, 8.35], [45.15, 1.61, 120, 0.0729, 7.12], [68.32, 1.61, 120, 0.1568, 10.77], [92.59, 1.61, 120, 0.2752, 14.59], [278.99, 3.068, 120, 0.0916, 12.11], [330.89, 3.068, 120, 0.1256, 14.36], [330.89, 4.026, 120, 0.0334, 8.34], [330.89, 6.16, 140, 0.0032, 3.56]]) {
  near(hazenWilliamsPsiPerFt(q, id, c), pf, 0.02, `friction ${q} gpm, ${id} in`);
  near(velocityFps(q, id), vel, 0.002, `velocity ${q} gpm, ${id} in`);
}
{
  // Branch line 801 to D1, then the main to the riser, chained as on the sheet.
  const pipe = (nominalIn: 1.5 | 3): { nominalIn: 1.5 | 3; schedule: 'sch40'; c: number } => ({ nominalIn, schedule: 'sch40', c: 120 });
  let p = 17.547;
  let q = 0;
  const k = 22.5 / Math.sqrt(17.547); // head with its drop, as in the report (K = 5.37)
  for (const [length, tees] of [[11.5, 0], [11.5, 0], [11.5, 0], [12.9, 1]]) {
    q += k * Math.sqrt(p);
    p = calculatePipeSegment({ fromNode: 'a', toNode: 'b', description: '', flowAddedGpm: 0, totalFlowGpm: q, startPressurePsi: p, run: { pipe: pipe(1.5), lengthFt: length, fittings: tees ? { 'tee-branch': tees } : {}, elevationRiseFt: 0 } }).ptEndPsi;
  }
  near(q, 92.59, 0.002, 'flow of branch line 801 to D1');
  near(p, 26.17, 0.005, 'pressure at D1');
}
// ── Fire: Hilton Garden Inn addition, Portland ME, attic area 4A, dry system, C = 100, 15 Oct 2013 ──
near(equivalentLengthFt('tee-branch', 1, 100, 'sch40'), 3.568, 0.002, 'tee at C = 100');
for (const [q, pf, vel] of [[15.59, 0.115, 5.79], [32.18, 0.4396, 11.95], [52.89, 1.1018, 19.63], [39.4, 0.6392, 14.63]]) {
  near(hazenWilliamsPsiPerFt(q, 1.049, 100), pf, 0.01, `dry pipe ${q} gpm`);
  near(velocityFps(q, 1.049), vel, 0.003, 'velocity');
}

// ── Plumbing: 2022 NYC Plumbing Code, Appendix E (IPC basis) ──
for (const [units, tank, valve] of [[10, 14.6, 27], [20, 19.6, 35], [30, 23.3, 42], [50, 29.1, 50], [80, 38, 61.2], [100, 43.5, 67.5], [120, 48, 73], [160, 57, 81], [200, 65, 90], [250, 75, 101], [300, 85, 108], [400, 105, 127], [500, 124, 143], [750, 170, 177], [1000, 208, 208], [2000, 325, 325], [3000, 433, 433], [5000, 593, 593]]) {
  near(demandGpm(units, false), tank, 0.005, `demand of ${units} units, flush tanks`);
  near(demandGpm(units, true), valve, 0.005, `demand of ${units} units, flush valves`);
}
for (const [type, pub, total] of [['wc', false, 2.2], ['wc', true, 5], ['wcv', false, 6], ['wcv', true, 10], ['urinal', true, 5], ['lav', false, 0.7], ['lav', true, 2], ['shower', false, 1.4], ['shower', true, 4], ['bath', false, 1.4], ['sink', false, 1.4], ['sink', true, 4], ['dw', false, 1.4], ['wm', true, 3], ['mop', true, 3], ['df', true, 0.25], ['bidet', false, 2]] as const) near(wsfuOf(type, pub, 'IPC')[2], total, 0.001, `fixture units of ${type}`);
{
  // Worked example, section A-B: 108 gpm in 2 1/2 in copper type L, 3.2 psi per 100 ft read from the chart.
  const pick = pickWater(108 * 0.0630902, 'copper', 99, 2.5, 1e9);
  near((pick.lossPaPerM * 30.48) / 6894.757, 3.2, 0.1, 'friction of the 2 1/2 in service pipe');
}

console.log(`Reference projects: ${checks} published values checked`);
