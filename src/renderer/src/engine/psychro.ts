/** Moist air properties, SI, for any altitude. ASHRAE Handbook Fundamentals, Psychrometrics chapter: Hyland-Wexler saturation pressure and the perfect gas relations. */

export const SEA_LEVEL_KPA = 101.325;
/** Standard atmosphere pressure at an altitude in metres, kPa. */
export const pressureAt = (altitudeM: number): number => (altitudeM === 0 ? SEA_LEVEL_KPA : SEA_LEVEL_KPA * Math.pow(1 - 2.25577e-5 * altitudeM, 5.2559));
/** Air pressure, and so density, against sea level: the factor on 1.08 and 4840 of the sensible and latent heat equations. */
export const airFactor = (altitudeM: number | undefined): number => (altitudeM ? pressureAt(altitudeM) / SEA_LEVEL_KPA : 1);

/** Saturation pressure over water or ice, kPa. */
export function saturationKpa(tC: number): number {
  const T = tC + 273.15;
  const ln = tC >= 0
    ? -5.8002206e3 / T + 1.3914993 - 4.8640239e-2 * T + 4.1764768e-5 * T * T - 1.4452093e-8 * T ** 3 + 6.5459673 * Math.log(T)
    : -5.6745359e3 / T + 6.3925247 - 9.677843e-3 * T + 6.2215701e-7 * T * T + 2.0747825e-9 * T ** 3 - 9.484024e-13 * T ** 4 + 4.1635019 * Math.log(T);
  return Math.exp(ln) / 1000;
}
const ratioOf = (pw: number, p: number): number => (0.621945 * pw) / (p - pw);
/** Humidity ratio of saturated air, kg/kg. */
export const saturatedW = (tC: number, p = SEA_LEVEL_KPA): number => ratioOf(saturationKpa(tC), p);
export const wFromRh = (tC: number, rhPct: number, p = SEA_LEVEL_KPA): number => ratioOf(saturationKpa(tC) * (rhPct / 100), p);
export function wFromWetBulb(tC: number, wbC: number, p = SEA_LEVEL_KPA): number {
  const wb = Math.min(tC, wbC);
  return Math.max(0, ((2501 - 2.326 * wb) * saturatedW(wb, p) - 1.006 * (tC - wb)) / (2501 + 1.86 * tC - 4.186 * wb));
}
export const enthalpy = (tC: number, w: number): number => 1.006 * tC + w * (2501 + 1.86 * tC);
/** m³ per kg of dry air. */
export const specificVolume = (tC: number, w: number, p = SEA_LEVEL_KPA): number => (0.287042 * (tC + 273.15) * (1 + 1.607858 * w)) / p;
export const rhOf = (tC: number, w: number, p = SEA_LEVEL_KPA): number => (100 * ((p * w) / (0.621945 + w))) / saturationKpa(tC);
export function dewPoint(w: number, p = SEA_LEVEL_KPA): number {
  let lo = -40;
  let hi = 90;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (saturatedW(mid, p) < w) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
