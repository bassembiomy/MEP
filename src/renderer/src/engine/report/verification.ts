/** The program's own functions against published worked examples. The table is printed in the calculation report. */
import { enthalpy, pressureAt, rhOf, saturatedW, specificVolume, wFromRh, wFromWetBulb, dewPoint } from '../psychro';
import { doorForce, stairLeakage } from '../smoke/smokeControl';

export interface VerificationRow { item: string; published: number; program: number; unit: string; /** Allowed difference: the reading accuracy of the published value. */ tolerance: number; source: string; ok: boolean }
const ASHRAE = 'ASHRAE Handbook Fundamentals 2001 SI, chapter 6';
const NIST = 'NIST Handbook 141';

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
  return rows;
}
