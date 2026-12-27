/**
 * Code tables. Units inside this file are those of the codes (inch, gpm, psi).
 * IPC 2021: Tables E103.3(2), E103.3(3), 604.3, 709.1, 710.1(1), 710.1(2), 906.1, 606.5.4, 606.5.7.
 * UPC 2021: Tables 610.3, 702.1, 703.2; Chart A 103.1 is read from the same Hunter curve.
 */
import type { CodeId, FixtureType, Occupancy, PlSettings } from './plTypes';

export type TableSet = 'IPC' | 'UPC';
export interface CodeProfile { id: CodeId; title: string; short: string; tables: TableSet | null; note: string }

export const CODES: Record<CodeId, CodeProfile> = {
  IPC: { id: 'IPC', title: 'International Plumbing Code (IPC 2021)', short: 'IPC 2021', tables: 'IPC', note: '' },
  UPC: { id: 'UPC', title: 'Uniform Plumbing Code (UPC 2021)', short: 'UPC 2021', tables: 'UPC', note: '' },
  SBC: { id: 'SBC', title: 'Saudi Plumbing Code (SBC 701)', short: 'SBC 701', tables: 'IPC', note: 'SBC 701 follows the structure of the IPC: fixture unit and pipe tables are those of the IPC. Check them against the edition in force.' },
  UAE: { id: 'UAE', title: 'UAE codes (Dubai / Abu Dhabi)', short: 'UAE', tables: null, note: 'Not checked against the text of the UAE codes. Confirm storage, materials and drainage rules with the authority of the emirate.' },
  ECP: { id: 'ECP', title: 'Egyptian Code (ECP 301)', short: 'ECP 301', tables: null, note: 'Not checked against the text of ECP 301. The values must be compared with the Egyptian code before approval.' }
};

export const tableSet = (code: CodeId, s: Pick<PlSettings, 'tables'>): TableSet => CODES[code].tables ?? s.tables;

/** Text for the sheets: which code and which tables. */
export const codeBasis = (code: CodeId, s: Pick<PlSettings, 'tables'>): string => {
  const t = tableSet(code, s);
  return code === t ? CODES[code].short : `${CODES[code].short}, TABLES OF ${CODES[t].short}`;
};

const CLAUSE = {
  pressure: ['§604.8', '§608.2'],
  flowPressure: ['Table 604.3', '§608.1'],
  wsfu: ['Table E103.3(2)', 'Table 610.3'],
  demand: ['Table E103.3(3)', 'Chart A 103.1'],
  dfu: ['Table 709.1', 'Table 702.1'],
  stack: ['Table 710.1(2)', 'Table 703.2'],
  drain: ['Table 710.1(1)', 'Table 703.2'],
  slope: ['Table 704.1', '§708.1'],
  vent: ['Table 906.1', 'Table 703.2'],
  storm: ['§1106', '§1101'],
  sump: ['§712', '§710'],
  oil: ['§1003.4', '§1017'],
  tank: ['§606.5', '§607'],
  hot: ['§607', '§501'],
  cleanout: ['§708', '§707'],
  relief: ['§908', '§907']
} as const;
export type ClauseKey = keyof typeof CLAUSE;
export function clause(code: CodeId, s: Pick<PlSettings, 'tables'>, key: ClauseKey): string {
  const t = tableSet(code, s);
  const c = CLAUSE[key][t === 'IPC' ? 0 : 1];
  return code === 'SBC' ? `SBC 701 (IPC ${c})` : `${t} ${c}`;
}

export interface FixtureDef {
  label: string;
  tag: string;
  /** [cold, hot, total] water supply fixture units, private and public. */
  ipc: [[number, number, number], [number, number, number]];
  upc: [[number, number, number], [number, number, number]];
  /** Drainage fixture units, private and public. */
  dfuIpc: [number, number];
  dfuUpc: [number, number];
  trapIn: number;
  supplyIn: number;
  /** Flow pressure at the outlet, psi. */
  psi: number;
  outletM: number;
  soil: boolean;
  /** Real size on the plan, m. */
  w: number;
  d: number;
}
const both = (t: number): [number, number, number] => [0.75 * t, 0.75 * t, t];
const cold = (t: number): [number, number, number] => [t, 0, t];
const none: [number, number, number] = [0, 0, 0];

export const FIXTURES: Record<FixtureType, FixtureDef> = {
  wc: { label: 'Water closet, flush tank', tag: 'WC', ipc: [cold(2.2), cold(5)], upc: [cold(2.5), cold(2.5)], dfuIpc: [3, 4], dfuUpc: [3, 4], trapIn: 4, supplyIn: 0.5, psi: 20, outletM: 1, soil: true, w: 0.38, d: 0.68 },
  wcv: { label: 'Water closet, flush valve', tag: 'WCV', ipc: [cold(6), cold(10)], upc: [cold(6), cold(10)], dfuIpc: [3, 4], dfuUpc: [3, 4], trapIn: 4, supplyIn: 1, psi: 35, outletM: 1, soil: true, w: 0.38, d: 0.62 },
  urinal: { label: 'Urinal, flush valve', tag: 'UR', ipc: [cold(5), cold(5)], upc: [cold(4), cold(4)], dfuIpc: [2, 4], dfuUpc: [2, 2], trapIn: 2, supplyIn: 0.75, psi: 25, outletM: 1.1, soil: true, w: 0.36, d: 0.34 },
  lav: { label: 'Lavatory', tag: 'LAV', ipc: [[0.5, 0.5, 0.7], [1.5, 1.5, 2]], upc: [both(1), both(1)], dfuIpc: [1, 1], dfuUpc: [1, 1], trapIn: 1.5, supplyIn: 0.5, psi: 8, outletM: 1, soil: false, w: 0.55, d: 0.45 },
  shower: { label: 'Shower', tag: 'SH', ipc: [[1, 1, 1.4], [3, 3, 4]], upc: [both(2), both(2)], dfuIpc: [2, 2], dfuUpc: [2, 2], trapIn: 2, supplyIn: 0.5, psi: 20, outletM: 2, soil: false, w: 0.9, d: 0.9 },
  bath: { label: 'Bathtub', tag: 'BT', ipc: [[1, 1, 1.4], [3, 3, 4]], upc: [both(4), both(4)], dfuIpc: [2, 2], dfuUpc: [2, 2], trapIn: 1.5, supplyIn: 0.5, psi: 20, outletM: 1, soil: false, w: 1.7, d: 0.75 },
  bidet: { label: 'Bidet', tag: 'BD', ipc: [[1.5, 1.5, 2], [1.5, 1.5, 2]], upc: [both(1), both(1)], dfuIpc: [1, 1], dfuUpc: [1, 1], trapIn: 1.5, supplyIn: 0.5, psi: 20, outletM: 0.6, soil: false, w: 0.36, d: 0.56 },
  sink: { label: 'Kitchen sink', tag: 'KS', ipc: [[1, 1, 1.4], [3, 3, 4]], upc: [both(1.5), both(1.5)], dfuIpc: [2, 2], dfuUpc: [2, 2], trapIn: 2, supplyIn: 0.5, psi: 8, outletM: 1.1, soil: false, w: 0.8, d: 0.5 },
  dw: { label: 'Dishwasher', tag: 'DW', ipc: [[0, 1.4, 1.4], [0, 1.4, 1.4]], upc: [[0, 1.5, 1.5], [0, 1.5, 1.5]], dfuIpc: [2, 2], dfuUpc: [2, 2], trapIn: 1.5, supplyIn: 0.5, psi: 8, outletM: 0.6, soil: false, w: 0.6, d: 0.6 },
  wm: { label: 'Clothes washer', tag: 'WM', ipc: [[1, 1, 1.4], [2.25, 2.25, 3]], upc: [both(4), both(4)], dfuIpc: [2, 3], dfuUpc: [3, 3], trapIn: 2, supplyIn: 0.5, psi: 8, outletM: 1.1, soil: false, w: 0.6, d: 0.6 },
  mop: { label: 'Service sink', tag: 'SS', ipc: [[2.25, 2.25, 3], [2.25, 2.25, 3]], upc: [both(1.5), both(3)], dfuIpc: [2, 2], dfuUpc: [3, 3], trapIn: 3, supplyIn: 0.75, psi: 8, outletM: 0.9, soil: false, w: 0.6, d: 0.6 },
  hose: { label: 'Hose bibb', tag: 'HB', ipc: [cold(2.5), cold(2.5)], upc: [cold(2.5), cold(2.5)], dfuIpc: [0, 0], dfuUpc: [0, 0], trapIn: 0, supplyIn: 0.75, psi: 8, outletM: 0.6, soil: false, w: 0.15, d: 0.15 },
  df: { label: 'Drinking fountain', tag: 'DF', ipc: [cold(0.25), cold(0.25)], upc: [cold(0.5), cold(0.5)], dfuIpc: [0.5, 0.5], dfuUpc: [0.5, 0.5], trapIn: 1.25, supplyIn: 0.5, psi: 8, outletM: 1, soil: false, w: 0.35, d: 0.35 },
  fd: { label: 'Floor drain', tag: 'FD', ipc: [none, none], upc: [none, none], dfuIpc: [2, 2], dfuUpc: [2, 2], trapIn: 2, supplyIn: 0, psi: 0, outletM: 0, soil: false, w: 0.15, d: 0.15 },
  heater: { label: 'Electric water heater', tag: 'EWH', ipc: [none, none], upc: [none, none], dfuIpc: [0, 0], dfuUpc: [0, 0], trapIn: 0, supplyIn: 0.5, psi: 8, outletM: 1.8, soil: false, w: 0.45, d: 0.45 },
  gd: { label: 'Garage drain', tag: 'GD', ipc: [none, none], upc: [none, none], dfuIpc: [0, 0], dfuUpc: [0, 0], trapIn: 4, supplyIn: 0, psi: 0, outletM: 0, soil: false, w: 0.3, d: 0.3 },
  rd: { label: 'Roof drain', tag: 'RD', ipc: [none, none], upc: [none, none], dfuIpc: [0, 0], dfuUpc: [0, 0], trapIn: 0, supplyIn: 0, psi: 0, outletM: 0, soil: false, w: 0.25, d: 0.25 }
};
export const FIXTURE_TYPES = Object.keys(FIXTURES) as FixtureType[];

export const wsfuOf = (t: FixtureType, pub: boolean, set: TableSet): [number, number, number] => FIXTURES[t][set === 'IPC' ? 'ipc' : 'upc'][pub ? 1 : 0];
export const dfuOf = (t: FixtureType, pub: boolean, set: TableSet): number => FIXTURES[t][set === 'IPC' ? 'dfuIpc' : 'dfuUpc'][pub ? 1 : 0];

const TANK: [number, number][] = [[0, 0], [1, 3], [2, 5], [3, 6.5], [4, 8], [5, 9.4], [6, 10.7], [7, 11.8], [8, 12.8], [9, 13.7], [10, 14.6], [12, 16], [14, 17], [16, 18], [18, 18.8], [20, 19.6], [25, 21.5], [30, 23.3], [35, 24.9], [40, 26.3], [45, 27.7], [50, 29.1], [60, 32], [70, 35], [80, 38], [90, 41], [100, 43.5], [120, 48], [140, 52.5], [160, 57], [180, 61], [200, 65], [225, 70], [250, 75], [275, 80], [300, 85], [400, 105], [500, 124], [750, 170], [1000, 208], [1250, 239], [1500, 269], [1750, 297], [2000, 325], [2500, 380], [3000, 433], [4000, 525], [5000, 593]];
const VALVE: [number, number][] = [[0, 0], [5, 15], [6, 17.4], [7, 19.8], [8, 22.2], [9, 24.6], [10, 27], [12, 28.6], [14, 30.2], [16, 31.8], [18, 33.4], [20, 35], [25, 38], [30, 42], [35, 44], [40, 46], [45, 48], [50, 50], [60, 54], [70, 58], [80, 61.2], [90, 64.3], [100, 67.5], [120, 73], [140, 77], [160, 81], [180, 85.5], [200, 90], [225, 95.5], [250, 101], [275, 104.5], [300, 108], [400, 127], [500, 143], [750, 177], [1000, 208]];

/** Hunter demand, gpm. */
export function demandGpm(units: number, flushValve: boolean): number {
  const t = flushValve && units < 1000 ? VALVE : TANK;
  if (units <= 0) return 0;
  const last = t[t.length - 1];
  if (units >= last[0]) return (last[1] * units) / last[0];
  const i = t.findIndex((r) => r[0] >= units);
  const [u0, q0] = t[i - 1];
  const [u1, q1] = t[i];
  return q0 + ((q1 - q0) * (units - u0)) / (u1 - u0);
}

// ── drainage ──
/** IPC 710.1(2): size, branch, one interval of a stack, stack up to 3 intervals, taller stack. */
const IPC_STACK = [[1.5, 3, 2, 4, 8], [2, 6, 6, 10, 24], [2.5, 12, 9, 20, 42], [3, 20, 20, 48, 72], [4, 160, 90, 240, 500], [5, 360, 200, 540, 1100], [6, 620, 350, 960, 1900], [8, 1400, 600, 2200, 3600], [10, 2500, 1000, 3800, 5600]];
/** IPC 710.1(1): size, units at 0.5, 1, 2, 4 % fall (1/16 to 1/2 inch per foot). */
const IPC_DRAIN = [[2, 0, 0, 21, 26], [2.5, 0, 0, 24, 31], [3, 0, 36, 42, 50], [4, 0, 180, 216, 250], [5, 0, 390, 480, 575], [6, 0, 700, 840, 1000], [8, 1400, 1600, 1920, 2300], [10, 2500, 2900, 3500, 4200], [12, 3900, 4600, 5600, 6700], [15, 7000, 8300, 10000, 12000]];
/** UPC 703.2: size, vertical, horizontal at 2 %. */
const UPC_DRAIN = [[1.5, 2, 1], [2, 16, 8], [2.5, 32, 14], [3, 48, 35], [4, 256, 216], [5, 600, 428], [6, 1380, 720], [8, 3600, 2640], [10, 5600, 4680], [12, 8400, 8200]];
/** UPC 703.2 vents: size, units, length in feet. */
const UPC_VENT = [[1.5, 8, 60], [2, 24, 120], [2.5, 48, 180], [3, 84, 212], [4, 256, 300], [5, 600, 390], [6, 1380, 510], [8, 3600, 750]];
/** IPC 906.1: stack size, units, then [vent size, developed length in feet] in rising order. */
const IPC_VENT: [number, number, [number, number][]][] = [
  [1.5, 8, [[1.5, 150]]], [2, 12, [[1.5, 75], [2, 200]]], [2, 20, [[1.5, 50], [2, 150]]], [2.5, 42, [[1.5, 30], [2, 100], [2.5, 300]]],
  [3, 10, [[1.5, 42], [2, 150], [2.5, 360], [3, 1040]]], [3, 21, [[1.5, 32], [2, 110], [2.5, 270], [3, 810]]], [3, 53, [[1.5, 27], [2, 94], [2.5, 230], [3, 680]]], [3, 102, [[1.5, 25], [2, 86], [2.5, 210], [3, 620]]],
  [4, 43, [[2, 35], [2.5, 85], [3, 250], [4, 980]]], [4, 140, [[2, 27], [2.5, 65], [3, 200], [4, 750]]], [4, 320, [[2, 23], [2.5, 55], [3, 170], [4, 640]]], [4, 540, [[2, 21], [2.5, 50], [3, 150], [4, 580]]],
  [5, 190, [[2.5, 28], [3, 82], [4, 320], [5, 990]]], [5, 490, [[2.5, 21], [3, 63], [4, 250], [5, 760]]], [5, 940, [[2.5, 18], [3, 53], [4, 210], [5, 670]]], [5, 1400, [[2.5, 16], [3, 49], [4, 190], [5, 590]]],
  [6, 500, [[3, 33], [4, 130], [5, 400], [6, 1000]]], [6, 1100, [[3, 26], [4, 100], [5, 310], [6, 780]]], [6, 2000, [[3, 22], [4, 84], [5, 260], [6, 660]]], [6, 2900, [[3, 20], [4, 77], [5, 240], [6, 600]]],
  [8, 1800, [[4, 31], [5, 95], [6, 240], [8, 940]]], [8, 3400, [[4, 24], [5, 73], [6, 190], [8, 729]]], [8, 5600, [[4, 20], [5, 62], [6, 160], [8, 610]]]
];

/** Least fall of a horizontal drain, %. */
export function minSlope(sizeIn: number, set: TableSet): number {
  if (set === 'UPC') return 2;
  return sizeIn <= 2.5 ? 2 : sizeIn <= 6 ? 1 : 0.5;
}

const pick = (rows: number[][], ok: (r: number[]) => boolean, minIn: number): number | null => rows.find((r) => r[0] >= minIn && ok(r))?.[0] ?? null;

export const branchDrainIn = (units: number, minIn: number, set: TableSet): number | null =>
  set === 'IPC' ? pick(IPC_STACK, (r) => r[1] >= units, minIn) : pick(UPC_DRAIN, (r) => r[2] >= units, minIn);

export function stackIn(units: number, perStorey: number, intervals: number, minIn: number, set: TableSet): number | null {
  if (set === 'UPC') return pick(UPC_DRAIN, (r) => r[1] >= units, minIn);
  return pick(IPC_STACK, (r) => r[intervals <= 3 ? 3 : 4] >= units && r[2] >= perStorey, minIn);
}

export function buildingDrainIn(units: number, slopePct: number, minIn: number, set: TableSet): number | null {
  if (set === 'UPC') return pick(UPC_DRAIN, (r) => r[0] >= 3 && (slopePct >= 2 ? r[2] : 0.8 * r[2]) >= units && (slopePct >= 2 || r[0] >= 4), minIn);
  const col = slopePct >= 4 ? 4 : slopePct >= 2 ? 3 : slopePct >= 1 ? 2 : 1;
  return pick(IPC_DRAIN, (r) => r[col] >= units && r[col] > 0, minIn);
}

export function ventIn(stackSize: number, units: number, lengthM: number, set: TableSet): number | null {
  const ft = lengthM / 0.3048;
  const half = stackSize / 2;
  if (set === 'UPC') return pick(UPC_VENT, (r) => r[1] >= units && r[2] >= ft, Math.max(half, 1.5));
  const row = IPC_VENT.find((r) => r[0] === stackSize && r[1] >= units);
  if (!row) return null;
  return row[2].find((v) => v[0] >= half && v[1] >= ft)?.[0] ?? null;
}

/** IPC 606.5.4: overflow size for the filling flow, gpm. */
export const overflowIn = (gpm: number): number => ([[50, 2], [150, 2.5], [200, 3], [400, 4], [700, 5], [1000, 6]].find((r) => gpm <= r[0]) ?? [0, 8])[1];
/** IPC 606.5.7: drain size for the tank volume, US gallons. */
export const tankDrainIn = (gal: number): number => ([[750, 1], [1500, 1.5], [3000, 2], [5000, 2.5], [7500, 3]].find((r) => gal <= r[0]) ?? [0, 4])[1];

/** Daily use, litres per person. Engineering defaults, not code values: the designer confirms them. */
export const LITRES: Record<Occupancy, number> = { residential: 250, hotel: 350, office: 50, hospital: 750, school: 50, mall: 25 };
export const PUBLIC: Record<Occupancy, boolean> = { residential: false, hotel: false, office: true, hospital: true, school: true, mall: true };

/** ASHRAE Handbook, HVAC Applications, service water heating: demand per fixture, US gal/h at 60 C, demand and storage factors. */
export const HOT_GPH: Record<Occupancy, Partial<Record<FixtureType, number>>> = {
  residential: { lav: 2, bath: 20, shower: 30, sink: 10, dw: 15, wm: 20, mop: 15 },
  hotel: { lav: 2, bath: 20, shower: 75, sink: 30, dw: 50, wm: 28, mop: 30 },
  office: { lav: 6, shower: 30, sink: 20, mop: 20 },
  hospital: { lav: 6, bath: 20, shower: 75, sink: 20, dw: 50, wm: 28, mop: 20 },
  school: { lav: 15, shower: 225, sink: 20, dw: 20, mop: 20 },
  mall: { lav: 6, sink: 20, mop: 20 }
};
export const HOT_FACTORS: Record<Occupancy, [number, number]> = { residential: [0.3, 1.25], hotel: [0.25, 0.8], office: [0.3, 2], hospital: [0.25, 0.6], school: [0.4, 1], mall: [0.3, 2] };
