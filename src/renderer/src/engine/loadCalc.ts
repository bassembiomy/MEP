import { airFactor } from './psychro';
import type { Zone, ProjectMetadata } from '../store/projectStore';
import { ASHRAE_SPACE_TYPES, DEFAULT_U_VALUES } from './knowledgeBase';
import { calculatePolygonArea, calculatePolygonPerimeter } from './geometry';
import { BTUH_PER_W, CFM_PER_LPS, FT2_PER_M2, FT_PER_M, cToF, pixelsPerFoot, U_SI_PER_IP, type UnitSystem } from './units';

export type Side = 'north' | 'east' | 'south' | 'west';
export const SIDES: readonly Side[] = ['north', 'east', 'south', 'west'];

/** Loads, areas and flows are in the project's units: ft², Btu/h, CFM or m², W, L/s. */
export interface LoadParts { walls: number; glass: number; solar: number; roof: number; people: number; lighting: number; equipment: number; infiltration: number; oa: number; peopleLatent: number; infiltrationLatent: number; oaLatent: number }
/** Areas in ft², U in Btu/h·ft²·°F, temperatures in °F. */
export interface EnvelopeInputs { glass: Partial<Record<Side, number>>; walls: Partial<Record<Side, number>>; roof: number; shgc: number; uWall: number; uRoof: number; uGlass: number; outdoorF: number; indoorF: number; rangeF: number; latitude: number; mass: Mass; finish: 'dark' | 'light' }
export interface LoadResult {
  area: number;
  perimeter: number;
  occupants: number;
  /** Coil loads: room + outdoor air. */
  sensibleLoad: number;
  latentLoad: number;
  totalLoad: number;
  /** Room sensible load (no outdoor air): the load the supply air has to remove. */
  roomSensibleLoad: number;
  /** Solar gain through glass, part of the room sensible load. */
  solarLoad: number;
  sensibleHeatRatio: number;
  totalTons: number;
  supplyCfm: number;
  thermalCfm: number;
  vbzCfm: number;
  vozCfm: number;
  oaFraction: number;
  oaCfm: number;
  exhaustCfm: number;
  returnCfm: number;
  /** Parts of the load, in the load unit; `oa` is outdoor air. Absent parts are zero. */
  parts: LoadParts;
  /** What the hourly calculation needs, IP units. */
  envelope: EnvelopeInputs;
  /** Values the user did not enter and the calculation assumed. */
  assumptions: string[];
}

/** SHGC of clear low-e double glazing, used until the user enters the real glass. */
export const DEFAULT_SHGC = 0.4;
const DEFAULT_LATITUDE = 30;
export const COIL_DELTA_T_F = 20;
const DEFAULT_HUMIDITY_DIFFERENCE = 0.005; // lb/lb

export interface Sky {
  a: number;
  b: number;
  c: number;
  decl: number;
}
/** ASHRAE clear-sky model, 21st of the month: apparent irradiance A (Btu/h·ft²), extinction B, diffuse factor C, declination. */
export const CLEAR_SKY: readonly Sky[] = [
  { a: 345, b: 0.205, c: 0.134, decl: 23.45 }, // June
  { a: 344, b: 0.207, c: 0.136, decl: 20.6 }, // July
  { a: 351, b: 0.201, c: 0.122, decl: 12.3 }, // August
  { a: 365, b: 0.177, c: 0.092, decl: 0 } // September
];
/** Surface azimuth from south, west positive. */
export const AZIMUTH: Record<Side, number> = { south: 0, west: 90, north: 180, east: -90 };
const RAD = Math.PI / 180;

export type Face = Side | 'roof';

/** Clear-sky irradiation on a face at a solar hour, Btu/h·ft²: direct sun, and sky plus ground. `azimuth` from south, west positive; null is the roof. */
export function irradiationParts(azimuth: number | null, m: Sky, hour: number, latitude: number): { beam: number; diffuse: number } {
  const lat = latitude * RAD;
  const h = (hour - 12) * 15 * RAD;
  const d = m.decl * RAD;
  const sinB = Math.cos(lat) * Math.cos(d) * Math.cos(h) + Math.sin(lat) * Math.sin(d);
  if (sinB <= 0.02) return { beam: 0, diffuse: 0 };
  const dn = m.a * Math.exp(-m.b / sinB);
  if (azimuth === null) return { beam: dn * sinB, diffuse: dn * m.c };
  const cosB = Math.sqrt(1 - sinB * sinB);
  const cosAz = Math.min(1, Math.max(-1, (sinB * Math.sin(lat) - Math.sin(d)) / (cosB * Math.cos(lat))));
  const az = Math.acos(cosAz) * (h < 0 ? -1 : 1);
  const cosT = cosB * Math.cos(az - azimuth * RAD);
  const y = cosT > -0.2 ? 0.55 + 0.437 * cosT + 0.313 * cosT * cosT : 0.45;
  const ground = (dn * (m.c + sinB) * 0.2) / 2;
  return { beam: dn * Math.max(0, cosT), diffuse: m.c * y * dn + ground };
}
/** Total clear-sky irradiation on a face at a solar hour, Btu/h·ft². */
function irradiation(face: Face, m: Sky, hour: number, latitude: number): number {
  const q = irradiationParts(face === 'roof' ? null : AZIMUTH[face], m, hour, latitude);
  return q.beam + q.diffuse;
}

/**
 * Largest total solar irradiation on vertical glass, with all sides taken at the same hour (June to September).
 * `areas` are glass areas in ft²; `incident` is in Btu/h before the SHGC.
 */
export function peakSolar(areas: Partial<Record<Side, number>>, latitude = DEFAULT_LATITUDE): { incident: number; month: number; hour: number } {
  let best = { incident: 0, month: 6, hour: 12 };
  CLEAR_SKY.forEach((m, mi) => {
    for (let hour = 6; hour <= 18; hour += 0.5) {
      let sum = 0;
      for (const side of SIDES) if ((areas[side] ?? 0) > 0) sum += areas[side]! * irradiation(side, m, hour, latitude);
      if (sum > best.incident) best = { incident: sum, month: 6 + mi, hour };
    }
  });
  return best;
}

/** Share of the daily range below the design dry bulb at hours 1 to 24 (ASHRAE Fundamentals). */
export const RANGE_SHARE = [0.87, 0.92, 0.96, 0.99, 1, 0.98, 0.93, 0.84, 0.71, 0.56, 0.39, 0.23, 0.11, 0.03, 0, 0.03, 0.1, 0.21, 0.34, 0.47, 0.58, 0.68, 0.76, 0.82];
export type Mass = 'light' | 'medium' | 'heavy';
/** Decrement factor and time lag (h) of the wall and roof. Program values; heavy is set against the CLTD of roof 13 (ASHRAE 1997) in referenceProjects.test.ts. */
const MASS: Record<Mass, { decrement: number; lag: number }> = { light: { decrement: 0.9, lag: 2 }, medium: { decrement: 0.6, lag: 5 }, heavy: { decrement: 0.35, lag: 6 } };
/** Solar absorptance / outside film, h·ft²·°F/Btu: dark 0.30, light 0.15 (ASHRAE). */
export const FILM = { dark: 0.3, light: 0.15 };
/** Long-wave loss of a horizontal surface to the sky, °F (ASHRAE). */
export const SKY_LOSS = 7;
const DEFAULT_RANGE_F = 20;

/**
 * Total equivalent temperature difference of a sunlit wall or roof, °F (ASHRAE TETD method): the daily mean sol-air
 * difference plus the decremented swing one time lag earlier. Index is the solar hour 0 to 23.
 */
function equivalentDifference(face: Face, m: Sky, o: { outdoorF: number; indoorF: number; rangeF: number; latitude: number; mass: Mass; film: number }): number[] {
  const air = Array.from({ length: 24 }, (_, h) => o.outdoorF - RANGE_SHARE[(h + 23) % 24] * o.rangeF + o.film * irradiation(face, m, h, o.latitude) - (face === 'roof' ? SKY_LOSS : 0));
  const mean = air.reduce((a, b) => a + b, 0) / 24;
  const { decrement, lag } = MASS[o.mass];
  return air.map((_, h) => mean - o.indoorF + decrement * (air[(h - lag + 24) % 24] - mean));
}

/** Largest hourly sum of solar through glass and conduction through sunlit walls and roof, Btu/h (June to September). */
export function peakEnvelope(
  o: { glass: Partial<Record<Side, number>>; walls: Partial<Record<Side, number>>; roof: number; shgc: number; uWall: number; uRoof: number } & Omit<Parameters<typeof equivalentDifference>[2], 'film'> & { finish: keyof typeof FILM }
): { solar: number; walls: number; roof: number; month: number; hour: number } {
  let best = { solar: 0, walls: 0, roof: 0, month: 7, hour: 15 };
  let top = -Infinity;
  const wallFaces = SIDES.filter((x) => (o.walls[x] ?? 0) > 0);
  const glassFaces = SIDES.filter((x) => (o.glass[x] ?? 0) > 0);
  if (wallFaces.length + glassFaces.length === 0 && o.roof <= 0) return best;
  const at = { ...o, film: FILM[o.finish] };
  CLEAR_SKY.forEach((m, mi) => {
    const wall = wallFaces.map((x) => equivalentDifference(x, m, at).map((t) => t * o.uWall * o.walls[x]!));
    const top1 = o.roof > 0 ? equivalentDifference('roof', m, at).map((t) => t * o.uRoof * o.roof) : null;
    for (let hour = 6; hour <= 20; hour += 0.5) {
      const h0 = Math.floor(hour);
      const f = hour - h0;
      const read = (row: number[]): number => row[h0] * (1 - f) + row[(h0 + 1) % 24] * f;
      const solar = glassFaces.reduce((a, x) => a + o.glass[x]! * irradiation(x, m, hour, o.latitude), 0) * o.shgc;
      const walls = wall.reduce((a, row) => a + Math.max(0, read(row)), 0);
      const roof = top1 ? Math.max(0, read(top1)) : 0;
      if (solar + walls + roof > top) {
        top = solar + walls + roof;
        best = { solar, walls, roof, month: 6 + mi, hour };
      }
    }
  });
  return best;
}

/** Humidity ratio (lb/lb) from dry and wet bulb (°F) at `atm` psia, ASHRAE Fundamentals psychrometrics. */
export function humidityRatio(dbF: number, wbF: number, atm = 14.696): number {
  const wb = Math.min(wbF, dbF);
  const ws = saturationRatio(wb, atm);
  return Math.max(0, ((1093 - 0.556 * wb) * ws - 0.24 * (dbF - wb)) / (1093 + 0.444 * dbF - wb));
}
function vapourPressure(tF: number): number {
  const T = tF + 459.67;
  return Math.exp(-1.0440397e4 / T - 1.129465e1 - 2.7022355e-2 * T + 1.289036e-5 * T * T - 2.4780681e-9 * T * T * T + 6.5459673 * Math.log(T));
}
const saturationRatio = (tF: number, atm: number): number => (0.621945 * vapourPressure(tF)) / (atm - vapourPressure(tF));
function humidityRatioRh(dbF: number, rhPct: number, atm: number): number {
  const p = vapourPressure(dbF) * (rhPct / 100);
  return (0.621945 * p) / (atm - p);
}

/** Wall length facing each side (drawing units). North is up on the plan (canvas y points down). */
export function sideLengths(points: number[]): Record<Side, number> {
  const out: Record<Side, number> = { north: 0, east: 0, south: 0, west: 0 };
  const n = points.length / 2;
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area2 += points[2 * i] * points[2 * j + 1] - points[2 * j] * points[2 * i + 1];
  }
  const s = area2 >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = points[2 * j] - points[2 * i];
    const dy = points[2 * j + 1] - points[2 * i + 1];
    const nx = dy * s;
    const ny = -dx * s;
    const len = Math.hypot(dx, dy);
    if (Math.abs(nx) > Math.abs(ny)) out[nx > 0 ? 'east' : 'west'] += len;
    else out[ny > 0 ? 'south' : 'north'] += len;
  }
  return out;
}

/**
 * Preliminary peak cooling load and airflow of a zone (ASHRAE Fundamentals heat gains, ASHRAE 62.1 ventilation rate
 * procedure). Sunlit walls and roofs use sol-air temperatures (TETD); solar through glass and internal gains are taken
 * at once, without credit for storage in the room, which is on the safe side. Calculated in IP units, then converted.
 */
export function calculateZoneLoad(zone: Zone, project: ProjectMetadata): LoadResult {
  const spaceType = ASHRAE_SPACE_TYPES.find((t) => t.id === zone.spaceTypeId) || ASHRAE_SPACE_TYPES[0];
  const metric = project.units === 'metric';
  const px = pixelsPerFoot(project);
  const assumptions: string[] = [];

  const area = calculatePolygonArea(zone.points) / (px * px);
  const perimeter = calculatePolygonPerimeter(zone.points) / px;
  const height = metric ? zone.ceilingHeight * FT_PER_M : zone.ceilingHeight;
  const outdoorF = metric ? cToF(project.outdoorDb) : project.outdoorDb;
  const indoorF = metric ? cToF(project.indoorDb) : project.indoorDb;
  const deltaT = Math.max(0, outdoorF - indoorF);
  const occupants = zone.occupants || Math.ceil((area * spaceType.density) / 1000) || 1;

  // Envelope
  const lengths = sideLengths(zone.points);
  const glazing = Math.min(0.95, Math.max(0, zone.glazingRatio ?? 0));
  if (!zone.exteriorSides) assumptions.push('Exterior walls not entered: half of the perimeter is taken as exterior.');
  if (zone.glazingRatio === undefined && (!zone.exteriorSides || zone.exteriorSides.length > 0)) assumptions.push('Glazing not entered: no solar gain is included.');
  if (zone.roofExposed === undefined) assumptions.push('Roof not entered: the ceiling is taken as an exposed roof.');
  const glass: Partial<Record<Side, number>> = {};
  const walls: Partial<Record<Side, number>> = {};
  let glassConduction = 0;
  const b = project.building ?? {};
  const uIp = (u: number | undefined, fallback: number): number => (u === undefined ? fallback : metric ? u / U_SI_PER_IP : u);
  if (b.uWall === undefined || b.uRoof === undefined || b.uGlass === undefined) assumptions.push(`U values not entered: ${metric ? `wall ${(DEFAULT_U_VALUES.wall * U_SI_PER_IP).toFixed(2)}, roof ${(DEFAULT_U_VALUES.roof * U_SI_PER_IP).toFixed(2)}, glass ${(DEFAULT_U_VALUES.glass * U_SI_PER_IP).toFixed(2)} W/m²·K` : `wall ${DEFAULT_U_VALUES.wall}, roof ${DEFAULT_U_VALUES.roof}, glass ${DEFAULT_U_VALUES.glass} Btu/h·ft²·°F`} where missing.`);
  for (const side of SIDES) {
    const share = zone.exteriorSides ? (zone.exteriorSides.includes(side) ? 1 : 0) : 0.5;
    const gross = (lengths[side] / px) * height * share;
    glass[side] = gross * glazing;
    walls[side] = gross * (1 - glazing);
    glassConduction += gross * glazing * uIp(b.uGlass, DEFAULT_U_VALUES.glass) * deltaT;
  }
  const inputs: EnvelopeInputs = {
    glass,
    walls,
    roof: zone.roofExposed === false ? 0 : area,
    shgc: zone.glassShgc ?? DEFAULT_SHGC,
    uWall: uIp(b.uWall, DEFAULT_U_VALUES.wall),
    uRoof: uIp(b.uRoof, DEFAULT_U_VALUES.roof),
    outdoorF,
    indoorF,
    rangeF: b.dailyRange === undefined ? DEFAULT_RANGE_F : b.dailyRange * (metric ? 1.8 : 1),
    latitude: project.latitude ?? DEFAULT_LATITUDE,
    mass: b.mass ?? 'medium',
    finish: b.finish ?? 'dark',
    uGlass: uIp(b.uGlass, DEFAULT_U_VALUES.glass)
  };
  const envelope = peakEnvelope(inputs);
  const { solar, roof } = envelope;
  const wallConduction = envelope.walls + glassConduction;

  // Internal gains (W/ft² densities in both unit systems)
  const people = occupants * spaceType.sensibleGain;
  const peopleLatent = occupants * spaceType.latentGain;
  const lighting = BTUH_PER_W * area * (zone.lightingOverride ?? spaceType.lightingDensity);
  const equipment = BTUH_PER_W * area * (zone.equipmentOverride ?? spaceType.equipmentDensity);

  // Thin air at altitude carries less heat: 1.08 and 4840 are for sea level
  const air = airFactor(project.altitude);
  const sens = 1.08 * air;
  const lat = 4840 * air;
  const atm = 14.696 * air;

  // Outdoor air humidity
  let dW = DEFAULT_HUMIDITY_DIFFERENCE;
  if (project.outdoorWb !== undefined) {
    const wbF = metric ? cToF(project.outdoorWb) : project.outdoorWb;
    dW = Math.max(0, humidityRatio(outdoorF, wbF, atm) - humidityRatioRh(indoorF, project.indoorRh ?? 50, atm));
  } else assumptions.push('Outdoor wet bulb not entered: a humidity difference of 0.005 is assumed.');

  const infiltration = (Math.max(0, zone.infiltrationAch ?? 0) * area * height) / 60;
  // Ventilation rate procedure: Vbz = Rp·Pz + Ra·Az, Voz = Vbz / Ez (Ez = 1.0, cool air from the ceiling)
  const vbz = spaceType.rp * occupants + spaceType.ra * area;
  const voz = vbz / 1.0;

  let roomSensible = wallConduction + solar + roof + people + lighting + equipment + sens * infiltration * deltaT;
  let sensible = roomSensible + sens * voz * deltaT;
  let latent = peopleLatent + lat * (infiltration + voz) * dW;

  if (zone.manualCoolingOverride !== undefined) {
    const q = zone.manualCoolingOverride * (metric ? BTUH_PER_W : 1);
    sensible = q * 0.75;
    latent = q * 0.25;
    roomSensible = Math.max(0, sensible - sens * voz * deltaT);
    assumptions.push('Load entered by hand: 75 % is taken as sensible.');
  }
  const total = sensible + latent;
  const manual = zone.manualCoolingOverride !== undefined;

  // Exhaust: rate per fixture; toilet air is never recirculated
  const exhaustRate = spaceType.exhaustPerFixture ?? 0;
  const thermal = roomSensible / (sens * COIL_DELTA_T_F);
  let supply = Math.max(thermal, voz);
  if (total > 0) supply = Math.max(supply, 100);
  if (zone.manualCfmOverride !== undefined) supply = zone.manualCfmOverride * (metric ? CFM_PER_LPS : 1);
  const exhaust = exhaustRate > 0 ? Math.max(exhaustRate * Math.max(1, zone.exhaustFixtures ?? 1), supply) : 0;

  const q = metric ? 1 / BTUH_PER_W : 1;
  const v = metric ? 1 / CFM_PER_LPS : 1;
  const r1 = (n: number): number => Math.round(n * 10) / 10;
  return {
    area: r1(metric ? area / FT2_PER_M2 : area),
    perimeter: r1(metric ? perimeter / FT_PER_M : perimeter),
    occupants,
    sensibleLoad: Math.round(sensible * q),
    latentLoad: Math.round(latent * q),
    totalLoad: Math.round(total * q),
    roomSensibleLoad: Math.round(roomSensible * q),
    solarLoad: Math.round(solar * q),
    sensibleHeatRatio: total > 0 ? Math.round((sensible / total) * 100) / 100 : 1,
    totalTons: r1(total / 12000),
    supplyCfm: Math.round(supply * v),
    thermalCfm: Math.round(thermal * v),
    vbzCfm: Math.round(vbz * v),
    vozCfm: Math.round(voz * v),
    oaFraction: supply > 0 ? Math.round(Math.min(1, voz / supply) * 1000) / 1000 : 0,
    oaCfm: Math.round(voz * v),
    exhaustCfm: Math.round(exhaust * v),
    returnCfm: Math.round(Math.max(0, supply - exhaust) * v),
    parts: {
      walls: manual ? 0 : envelope.walls * q, glass: manual ? 0 : glassConduction * q, solar: manual ? 0 : solar * q, roof: manual ? 0 : roof * q, people: manual ? 0 : people * q, lighting: manual ? 0 : lighting * q, equipment: manual ? 0 : equipment * q,
      infiltration: manual ? 0 : sens * infiltration * deltaT * q, oa: sens * voz * deltaT * q, peopleLatent: manual ? 0 : peopleLatent * q, infiltrationLatent: manual ? 0 : lat * infiltration * dW * q, oaLatent: Math.min(latent, lat * voz * dW) * q
    },
    envelope: inputs,
    assumptions
  };
}

/** The same result in IP units, for the equipment and duct engines. */
export function zoneLoadInIp(load: LoadResult, units: UnitSystem): LoadResult {
  if (units === 'imperial') return load;
  const heat = (n: number): number => Math.round(n * BTUH_PER_W);
  const flow = (n: number): number => Math.round(n * CFM_PER_LPS);
  return {
    ...load,
    area: load.area * FT2_PER_M2,
    perimeter: load.perimeter * FT_PER_M,
    sensibleLoad: heat(load.sensibleLoad),
    latentLoad: heat(load.latentLoad),
    totalLoad: heat(load.totalLoad),
    roomSensibleLoad: heat(load.roomSensibleLoad),
    solarLoad: heat(load.solarLoad),
    parts: Object.fromEntries(Object.entries(load.parts).map(([k, n]) => [k, n * BTUH_PER_W])) as unknown as LoadParts,
    supplyCfm: flow(load.supplyCfm),
    thermalCfm: flow(load.thermalCfm),
    vbzCfm: flow(load.vbzCfm),
    vozCfm: flow(load.vozCfm),
    oaCfm: flow(load.oaCfm),
    exhaustCfm: flow(load.exhaustCfm),
    returnCfm: flow(load.returnCfm)
  };
}
