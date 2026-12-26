/** The program's own functions against published worked examples. The table is printed in the calculation report. */
import { enthalpy, pressureAt, rhOf, saturatedW, specificVolume, wFromRh, wFromWetBulb, dewPoint } from '../psychro';
import { frictionPaPerM } from '../chilledWater/chwDesign';
import { conductionGain, gainToLoad } from '../hourlyLoad';
import { CLEAR_SKY, irradiationParts } from '../loadCalc';
import { doorForce, stairLeakage } from '../smoke/smokeControl';

export interface VerificationRow { item: string; published: number; program: number; unit: string; /** Allowed difference: the reading accuracy of the published value. */ tolerance: number; source: string; ok: boolean }
const ASHRAE = 'ASHRAE Handbook Fundamentals 2001 SI, chapter 6';
const NIST = 'NIST Handbook 141';

const RTS = 'ASHRAE, Principles of HVAC 9th ed., RTS supplement (2021), single room example';
/** Hours 0 to 23. Outdoor air °F; sun on the west wall Btu/h·ft²; gains of its window Btu/h: direct sun, then the rest. */
const T = [75, 73.8, 73, 72.4, 71.8, 71.4, 71.8, 73.2, 76.7, 80.5, 83.9, 87, 89, 90.6, 91.6, 91.6, 90.4, 88.8, 86.8, 83.7, 81.5, 79.7, 77.9, 76.5];
const WEST = [0, 0, 0, 0, 0, 0, 3.7, 15.3, 26.2, 35.8, 43.5, 49.4, 56.5, 104.7, 155.2, 189.3, 200.3, 183.3, 134.6, 52.6, 0, 0, 0, 0];
const BEAM = T.map((_, h) => [302, 1234, 2126, 2670, 2656, 2080, 865][h - 13] ?? 0);
const REST = [2, -25, -45, -58, -72, -81, -19, 191, 444, 686, 890, 1055, 1208, 1333, 1406, 1400, 1294, 1094, 811, 444, 150, 108, 67, 34];
/** The office of the example at 15:00. Both windows are in the shade of the overhang then; 26 % of the lights and 30 % of the roof go to the return air. */
function officeLoad(): number {
  const at = (gain: number[], kind: Parameters<typeof gainToLoad>[1]): number => gainToLoad(gain, kind, 'medium')[15];
  const on = (from: number, to: number, v: number): number[] => T.map((_, h) => (h >= from && h < to ? v : 0));
  // clock time to solar time of the example: 44 minutes
  const sun = (azimuth: number | null): { beam: number; diffuse: number }[] => T.map((_, h) => irradiationParts(azimuth, CLEAR_SKY[1], h - 0.735, 33.64));
  const wall = (azimuth: number, ua: number, mass: 'light' | 'medium'): number => at(conductionGain(sun(azimuth).map((v, h) => T[h] + 0.3 * (v.beam + v.diffuse)), ua, 75, 'wall', mass), 'wall');
  const roof = at(conductionGain(sun(null).map((v, h) => T[h] + 0.15 * (v.beam + v.diffuse) - 7), 130 * 0.032, 75, 'roof', 'light'), 'roof');
  const window = (azimuth: number): number => at(sun(azimuth).map((v, h) => v.diffuse * 40 * 0.41 * 0.79 + 0.56 * 40 * (T[h] - 75)), 'glass');
  return at(on(9, 18, 250), 'people') + 0.74 * at(on(7, 19, 375), 'lighting') + at(on(9, 18, 443), 'equipment') + 0.7 * roof
    + wall(-30, 0.077 * 60, 'light') + wall(60, 0.077 * 60, 'light') + wall(-30, 0.08 * 60, 'medium') + wall(60, 0.08 * 40, 'medium') + window(-30) + window(60);
}

export function verification(): VerificationRow[] {
  const rows: VerificationRow[] = [];
  const add = (item: string, published: number, program: number, unit: string, tolerance: number, source: string): void => {
    rows.push({ item, published, program, unit, tolerance, source, ok: Math.abs(program - published) <= tolerance });
  };
  const w = wFromWetBulb(40, 20);
  const e1 = `${ASHRAE}, example 1`;
  add('Humidity ratio at 40 °C dry bulb, 20 °C wet bulb', 6.5, w * 1000, 'g/kg', 0.1, e1);
  add('Enthalpy of that air', 56.7, enthalpy(40, w), 'kJ/kg', 0.3, e1);
  add('Its relative humidity', 14, rhOf(40, w), '%', 0.6, e1);
  add('Its dew point', 7, dewPoint(w), '°C', 0.6, e1);
  add('Its specific volume', 0.896, specificVolume(40, w), 'm³/kg', 0.002, e1);
  // example 3: condensate leaves at the coil temperature, hw = 42.11 kJ/kg
  const w1 = wFromRh(30, 50);
  const w2 = saturatedW(10);
  add('Cooling coil, 5 m³/s from 30 °C 50 % to saturated 10 °C', 197, (5 / specificVolume(30, w1)) * (enthalpy(30, w1) - enthalpy(10, w2) - (w1 - w2) * 42.11), 'kW', 2, `${ASHRAE}, example 3`);
  add('Air pressure at 1500 m', 84.54, pressureAt(1500), 'kPa', 0.05, `${ASHRAE}, chart 6`);
  add('Air pressure at 2250 m', 77.04, pressureAt(2250), 'kPa', 0.05, `${ASHRAE}, chart 7`);
  // section 4.5.2: 20 storeys, areas from the example, -10 °C outside, 21 °C inside, 20 Pa at the bottom
  const s = stairLeakage({ storeys: 20, heightM: 66, stairM2: 0.03, facadeM2: 0.118, outdoorC: -10, indoorC: 21, startPa: 20 });
  add('20 storey stair, pressure at the top', 106, s.endPa, 'Pa', 2, `${NIST}, 4.5.2`);
  add('20 storey stair, leakage flow', 3.9, s.m3s, 'm³/s', 0.1, `${NIST}, 4.5.2`);
  add('Force to open a 0.91 x 2.13 m door at 62 Pa', 110, doorForce(0.91, 2.13, 0.076, 62, 44), 'N', 2, `${NIST}, 2.4`);
  // the west and the south side of an office with 4 in brick or spandrel walls, July, 15:00
  const lamps = gainToLoad(T.map((_, h) => (h >= 7 && h < 19 ? 375 : 0)), 'lighting', 'medium');
  add('Cooling load of 110 W of lights at 15:00', 355, lamps[15], 'Btu/h', 5, RTS);
  const wall = gainToLoad(conductionGain(T.map((t, h) => t + 0.3 * WEST[h]), 0.077 * 60, 75, 'wall', 'light'), 'wall', 'medium');
  add('Cooling load of the west spandrel wall at 15:00', 241, wall[15], 'Btu/h', 5, `${RTS}, table 20`);
  const glass = (h: number): number => gainToLoad(BEAM, 'sun', 'medium')[h] + gainToLoad(REST, 'glass', 'medium')[h];
  add('Cooling load of the west window at 15:00', 2666, glass(15), 'Btu/h', 15, `${RTS}, table 22`);
  add('Cooling load of the west window at 17:00', 3168, glass(17), 'Btu/h', 15, `${RTS}, table 22`);
  add('Whole office, sensible, with the sun of this program', 3724, officeLoad(), 'Btu/h', 190, `${RTS}, table 25`);
  const feet = (gpm: number, id: number): number => frictionPaPerM(gpm * 6.30902e-5, id, 15.6) / 97.9;
  add('Friction of 400 US gpm in 6 in steel pipe', 1.09, feet(400, 154.1), 'ft/100 ft', 0.03, 'Published schedule 40 friction table, 0.00015 ft roughness, 60 °F');
  add('Friction of 100 US gpm in 4 in steel pipe', 0.62, feet(100, 102.3), 'ft/100 ft', 0.03, 'Published schedule 40 friction table, 0.00015 ft roughness, 60 °F');
  return rows;
}
