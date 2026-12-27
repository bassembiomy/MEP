/**
 * Hour by hour cooling load of rooms and of the building, ASHRAE radiant time series (RTS) method. The heat that enters
 * at one hour becomes load over the next hours, and rooms with different exposures peak at different times: the plant is
 * sized for the largest sum at one hour. Rooms keep the peak of loadCalc.ts. Calculated in IP units.
 */
import type { ProjectMetadata, Zone } from '../store/projectStore';
import { AZIMUTH, CLEAR_SKY, FILM, type Mass, RANGE_SHARE, SIDES, SKY_LOSS, calculateZoneLoad, irradiationParts } from './loadCalc';
import { BTUH_PER_W } from './units';

/** Percent per hour. Principles of HVAC 9th ed., RTS supplement (ASHRAE 2021), tables 4, 5, 13 and 14. */
const pad = (r: number[]): number[] => [...r, ...Array(24 - r.length).fill(0)].map((v) => v / 100);
/** Conduction. Walls 1 (spandrel), 24 (8 in block) and 17 (heavy masonry); roofs 1 (metal), 14 (4 in) and 16 (8 in concrete). */
const WALL_CTS: Record<Mass, number[]> = {
  light: pad([18, 58, 20, 4]),
  medium: pad([1, 11, 21, 20, 15, 10, 7, 5, 3, 2, 2, 1, 1, 1]),
  heavy: pad([1, 1, 3, 6, 7, 8, 8, 8, 8, 7, 6, 6, 5, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1])
};
const ROOF_CTS: Record<Mass, number[]> = {
  light: pad([6, 45, 33, 11, 3, 1, 1]),
  medium: pad([1, 2, 8, 11, 11, 10, 9, 7, 6, 5, 5, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 1]),
  heavy: pad([2, 2, 3, 4, 5, 6, 6, 6, 6, 6, 6, 5, 5, 5, 4, 4, 4, 4, 3, 3, 3, 3, 3, 2])
};
/** Room storage, with carpet and 50 % glass. Direct sun falls on the floor, the rest on all surfaces. */
const SOLAR_RTS: Record<Mass, number[]> = {
  light: pad([55, 17, 9, 5, 3, 2, 2, 1, 1, 1, 1, 1, 1, 1]),
  medium: pad([54, 16, 8, 4, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
  heavy: pad([49, 12, 6, 4, 3, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
};
const OTHER_RTS: Record<Mass, number[]> = {
  light: pad([50, 18, 10, 6, 4, 3, 2, 1, 1, 1, 1, 1, 1, 1]),
  medium: pad([49, 17, 9, 5, 3, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
  heavy: pad([38, 9, 6, 4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1])
};
/** Radiant share of each gain; the rest is load at once. Walls, glass and lighting as in the ASHRAE example, people and roof 0.6. */
const RADIANT = { wall: 0.46, roof: 0.6, glass: 0.46, people: 0.6, lighting: 0.57, equipment: 0.3 };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const delayed = (gain: readonly number[], series: readonly number[]): number[] => HOURS.map((h) => series.reduce((a, c, n) => a + c * gain[(h - n + 24) % 24], 0));

/** Heat that comes through a wall or roof from its sol-air temperatures; index is the hour 0 to 23. */
export const conductionGain = (solAirF: readonly number[], ua: number, indoorF: number, kind: 'wall' | 'roof', mass: Mass): number[] => delayed(solAirF.map((t) => ua * (t - indoorF)), (kind === 'wall' ? WALL_CTS : ROOF_CTS)[mass]);
/** Cooling load of a heat gain. */
export function gainToLoad(gain: readonly number[], kind: keyof typeof RADIANT | 'sun', mass: Mass): number[] {
  if (kind === 'sun') return delayed(gain, SOLAR_RTS[mass]);
  const r = RADIANT[kind];
  const stored = delayed(gain, OTHER_RTS[mass]);
  return gain.map((q, h) => q * (1 - r) + stored[h] * r);
}

/** Hours in use and the share of people, lights and equipment that are on together in the building. */
export interface Operation { from: number; to: number; togetherPct: number }
export const DEFAULT_OPERATION: Operation = { from: 8, to: 18, togetherPct: 100 };
const inUse = (o: Operation) => (h: number): boolean => (o.from === o.to ? true : o.from < o.to ? h >= o.from && h < o.to : h >= o.from || h < o.to);

/** Coil load of a room for each month (June to September) and solar hour, Btu/h. */
export function roomProfile(z: Zone, p: ProjectMetadata): { coil: number[][]; room: number[][] } {
  const load = calculateZoneLoad(z, p);
  const ip = p.units === 'metric' ? BTUH_PER_W : 1;
  const o = p.operation ?? DEFAULT_OPERATION;
  const on = inUse(o);
  const q = load.parts;
  const e = load.envelope;
  const temp = HOURS.map((h) => e.outdoorF - RANGE_SHARE[(h + 23) % 24] * e.rangeF);
  const share = temp.map((t) => (e.outdoorF > e.indoorF ? Math.max(0, t - e.indoorF) / (e.outdoorF - e.indoorF) : 0));
  if (z.manualCoolingOverride !== undefined) {
    const flat = (v: number): number[][] => CLEAR_SKY.map(() => HOURS.map((h) => (on(h) ? v * ip : 0)));
    return { coil: flat(load.totalLoad), room: flat(load.roomSensibleLoad) };
  }
  const inside = o.togetherPct / 100;
  const gain = (v: number): number[] => HOURS.map((h) => (on(h) ? v * ip * inside : 0));
  const internal = (['people', 'lighting', 'equipment'] as const).map((k) => gainToLoad(gain(q[k]), k, e.mass));
  const film = FILM[e.finish];
  const room = CLEAR_SKY.map((m) => {
    const parts = [...internal, q.infiltration ? share.map((f) => f * q.infiltration * ip) : HOURS.map(() => 0)];
    const sun = (az: number | null): { beam: number; diffuse: number }[] => HOURS.map((h) => irradiationParts(az, m, h, e.latitude));
    for (const s of SIDES) {
      const w = e.walls[s] ?? 0;
      const g = e.glass[s] ?? 0;
      if (w + g <= 0) continue;
      const i = sun(AZIMUTH[s]);
      if (w > 0) parts.push(gainToLoad(conductionGain(i.map((v, h) => temp[h] + film * (v.beam + v.diffuse)), w * e.uWall, e.indoorF, 'wall', e.mass), 'wall', e.mass));
      if (g > 0) {
        parts.push(gainToLoad(i.map((v) => v.beam * g * e.shgc), 'sun', e.mass));
        parts.push(gainToLoad(i.map((v, h) => v.diffuse * g * e.shgc + g * e.uGlass * (temp[h] - e.indoorF)), 'glass', e.mass));
      }
    }
    if (e.roof > 0) parts.push(gainToLoad(conductionGain(sun(null).map((v, h) => temp[h] + film * (v.beam + v.diffuse) - SKY_LOSS), e.roof * e.uRoof, e.indoorF, 'roof', e.mass), 'roof', e.mass));
    return HOURS.map((h) => Math.max(0, parts.reduce((a, r) => a + r[h], 0)));
  });
  const coil = room.map((r) => r.map((v, h) => v + (on(h) ? (q.oa * share[h] + q.oaLatent + q.peopleLatent * inside) * ip : 0) + q.infiltrationLatent * ip));
  return { coil, room };
}

export interface BlockLoad {
  /** Largest coil load of all rooms at one hour, Btu/h. */
  peak: number;
  /** Month 6 to 9, solar hour. */
  month: number;
  hour: number;
  /** Building load on the peak day, Btu/h, hours 0 to 23. */
  day: number[];
  /** Sum of the design loads of the rooms, each at its own peak. */
  rooms: number;
  /** peak / rooms. */
  diversity: number;
}
export function blockLoad(zones: readonly Zone[], p: ProjectMetadata): BlockLoad {
  const ip = p.units === 'metric' ? BTUH_PER_W : 1;
  const total = CLEAR_SKY.map(() => HOURS.map(() => 0));
  let rooms = 0;
  for (const z of zones) {
    rooms += calculateZoneLoad(z, p).totalLoad * ip;
    roomProfile(z, p).coil.forEach((r, m) => r.forEach((v, h) => { total[m][h] += v; }));
  }
  let best = { peak: 0, m: 1, hour: 15 };
  total.forEach((r, m) => r.forEach((v, hour) => { if (v > best.peak) best = { peak: v, m, hour }; }));
  return { peak: best.peak, month: best.m + 6, hour: best.hour, day: total[best.m], rooms, diversity: rooms > 0 ? best.peak / rooms : 1 };
}
