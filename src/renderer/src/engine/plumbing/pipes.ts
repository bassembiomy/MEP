/** Pipe sizes, velocity and friction (Hazen-Williams), pumps. */
import { demandGpm } from './codes';
import type { PipePick, PlSettings, PumpSet } from './plTypes';

export const GPM = 0.0630902; // L/s
export const BAR_PER_M = 0.0980665;
export const flowOf = (units: number, flushValve: boolean): number => demandGpm(units, flushValve) * GPM;

/** Nominal inch, label, inside diameter in mm. PPR SDR 6 (PN 20), copper type L, galvanised steel schedule 40. */
const WATER: Record<PlSettings['pipe'], { c: number; rows: [number, string, number][] }> = {
  ppr: { c: 150, rows: [[0.5, '20', 13.2], [0.75, '25', 16.6], [1, '32', 21.2], [1.25, '40', 26.6], [1.5, '50', 33.2], [2, '63', 42], [2.5, '75', 50], [3, '90', 60], [4, '110', 73.2], [5, '125', 83.4], [6, '160', 106.8]] },
  copper: { c: 140, rows: [[0.5, '15', 13.8], [0.75, '22', 19.9], [1, '28', 26], [1.25, '35', 32.1], [1.5, '42', 38.2], [2, '54', 50.4], [2.5, '67', 62.6], [3, '80', 74.8], [4, '108', 99.2], [6, '159', 148.5]] },
  steel: { c: 120, rows: [[0.5, 'DN15', 15.8], [0.75, 'DN20', 20.9], [1, 'DN25', 26.6], [1.25, 'DN32', 35.1], [1.5, 'DN40', 40.9], [2, 'DN50', 52.5], [2.5, 'DN65', 62.7], [3, 'DN80', 77.9], [4, 'DN100', 102.3], [6, 'DN150', 154.1], [8, 'DN200', 202.7]] }
};
export const PIPE_NAMES: Record<PlSettings['pipe'], string> = { ppr: 'PPR PN 20 (outside dia.)', copper: 'Copper type L (outside dia.)', steel: 'Galvanised steel sch. 40' };
const prefix = (m: PlSettings['pipe'], label: string): string => (m === 'steel' ? label : `Ø${label}`);

/** Smallest pipe within the velocity and 400 Pa/m; the largest one when nothing fits. */
export function pickWater(flowLs: number, material: PlSettings['pipe'], vMax: number, minIn = 0.5, maxPa = 400): PipePick {
  const { c, rows } = WATER[material];
  let out: PipePick | null = null;
  for (const [sizeIn, label, id] of rows) {
    if (sizeIn < minIn) continue;
    const q = flowLs / 1000;
    const d = id / 1000;
    const velocity = (4 * q) / (Math.PI * d * d);
    const lossPaPerM = q > 0 ? (10.67 * q ** 1.852 * 9806.65) / (c ** 1.852 * d ** 4.8704) : 0;
    out = { sizeIn, label: prefix(material, label), idMm: id, velocity, lossPaPerM };
    if (velocity <= vMax && lossPaPerM <= maxPa) break;
  }
  return out!;
}

const DRAIN_MM: Record<number, number> = { 1.25: 40, 1.5: 50, 2: 63, 2.5: 75, 3: 90, 4: 110, 5: 125, 6: 160, 8: 200, 10: 250, 12: 315, 15: 400 };
/** uPVC drain by outside diameter. */
export const drainLabel = (sizeIn: number): string => `Ø${DRAIN_MM[sizeIn] ?? Math.round(sizeIn * 25.4)}`;
export const drainIdMm = (sizeIn: number): number => (DRAIN_MM[sizeIn] ?? sizeIn * 25.4) * 0.94;

/** Full-bore velocity of a drain, m/s (Manning, n = 0.011). */
export function drainVelocity(sizeIn: number, slopePct: number): number {
  const d = drainIdMm(sizeIn) / 1000;
  return (1 / 0.011) * (d / 4) ** (2 / 3) * Math.sqrt(slopePct / 100);
}

const KW = [0.37, 0.55, 0.75, 1.1, 1.5, 2.2, 3, 4, 5.5, 7.5, 11, 15, 18.5, 22, 30, 37, 45, 55, 75, 90, 110];

/** Duty and standby pumps: one, two or three duty pumps by flow. */
export function pumpSet(tag: string, service: string, flow: number, headM: number, o: { duty?: number; vessel?: boolean } = {}): PumpSet {
  const duty = o.duty ?? (flow <= 2 ? 1 : flow <= 12 ? 2 : 3);
  const flowEach = flow / duty;
  const eff = flowEach < 1 ? 0.45 : flowEach < 3 ? 0.55 : 0.65;
  const shaft = (9.80665 * flowEach * headM) / (1000 * eff);
  const motorKw = KW.find((k) => k >= 1.15 * shaft) ?? Math.ceil(1.15 * shaft);
  let vesselL = 0;
  if (o.vessel) {
    // draw-off of a fifth of one pump between 15 starts an hour, switching over 0.5 bar
    const draw = (0.2 * flowEach * 3600) / (4 * 15);
    const p = headM * BAR_PER_M;
    vesselL = [24, 60, 100, 200, 300, 500, 750, 1000].find((v) => v >= draw / (1 - (p + 1) / (p + 1.5))) ?? 1000;
  }
  return { tag, service, duty, standby: 1, flowEach, headM, motorKw, vesselL };
}
