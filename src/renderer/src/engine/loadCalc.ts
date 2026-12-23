import type { Zone, ProjectMetadata } from '../store/projectStore';
import { ASHRAE_SPACE_TYPES, DEFAULT_U_VALUES } from './knowledgeBase';
import { calculatePolygonArea, calculatePolygonPerimeter } from './geometry';
import { BTUH_PER_W, CFM_PER_LPS, FT2_PER_M2, FT_PER_M, cToF, pixelsPerFoot, type UnitSystem } from './units';

export type Side = 'north' | 'east' | 'south' | 'west';
export const SIDES: readonly Side[] = ['north', 'east', 'south', 'west'];

/** Loads, areas and flows are in the project's units: ft², Btu/h, CFM or m², W, L/s. */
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
  /** Values the user did not enter and the calculation assumed. */
  assumptions: string[];
}

/** SHGC of clear low-e double glazing, used until the user enters the real glass. */
export const DEFAULT_SHGC = 0.4;
const DEFAULT_LATITUDE = 30;
const COIL_DELTA_T_F = 20;
const DEFAULT_HUMIDITY_DIFFERENCE = 0.005; // lb/lb

/** ASHRAE clear-sky model, 21st of the month: apparent irradiance A (Btu/h·ft²), extinction B, diffuse factor C, declination. */
const CLEAR_SKY: readonly { a: number; b: number; c: number; decl: number }[] = [
  { a: 345, b: 0.205, c: 0.134, decl: 23.45 }, // June
  { a: 344, b: 0.207, c: 0.136, decl: 20.6 }, // July
  { a: 351, b: 0.201, c: 0.122, decl: 12.3 }, // August
  { a: 365, b: 0.177, c: 0.092, decl: 0 } // September
];
/** Surface azimuth from south, west positive. */
const AZIMUTH: Record<Side, number> = { south: 0, west: 90, north: 180, east: -90 };
const RAD = Math.PI / 180;

/**
 * Largest total solar irradiation on vertical glass, with all sides taken at the same hour (June to September).
 * `areas` are glass areas in ft²; `incident` is in Btu/h before the SHGC.
 */
export function peakSolar(areas: Partial<Record<Side, number>>, latitude = DEFAULT_LATITUDE): { incident: number; month: number; hour: number } {
  let best = { incident: 0, month: 6, hour: 12 };
  const lat = latitude * RAD;
  CLEAR_SKY.forEach((m, mi) => {
    for (let hour = 6; hour <= 18; hour += 0.5) {
      const h = (hour - 12) * 15 * RAD;
      const d = m.decl * RAD;
      const sinB = Math.cos(lat) * Math.cos(d) * Math.cos(h) + Math.sin(lat) * Math.sin(d);
      if (sinB <= 0.02) continue;
      const cosB = Math.sqrt(1 - sinB * sinB);
      const cosAz = Math.min(1, Math.max(-1, (sinB * Math.sin(lat) - Math.sin(d)) / (cosB * Math.cos(lat))));
      const az = Math.acos(cosAz) * (h < 0 ? -1 : 1);
      const dn = m.a * Math.exp(-m.b / sinB);
      let sum = 0;
      for (const side of SIDES) {
        const A = areas[side] ?? 0;
        if (A <= 0) continue;
        const cosT = cosB * Math.cos(az - AZIMUTH[side] * RAD);
        const y = cosT > -0.2 ? 0.55 + 0.437 * cosT + 0.313 * cosT * cosT : 0.45;
        const ground = (dn * (m.c + sinB) * 0.2) / 2;
        sum += A * (dn * Math.max(0, cosT) + m.c * y * dn + ground);
      }
      if (sum > best.incident) best = { incident: sum, month: 6 + mi, hour };
    }
  });
  return best;
}

/** Humidity ratio (lb/lb) from dry and wet bulb (°F) at sea level, ASHRAE Fundamentals psychrometrics. */
export function humidityRatio(dbF: number, wbF: number): number {
  const wb = Math.min(wbF, dbF);
  const ws = saturationRatio(wb);
  return Math.max(0, ((1093 - 0.556 * wb) * ws - 0.24 * (dbF - wb)) / (1093 + 0.444 * dbF - wb));
}
function vapourPressure(tF: number): number {
  const T = tF + 459.67;
  return Math.exp(-1.0440397e4 / T - 1.129465e1 - 2.7022355e-2 * T + 1.289036e-5 * T * T - 2.4780681e-9 * T * T * T + 6.5459673 * Math.log(T));
}
const saturationRatio = (tF: number): number => (0.621945 * vapourPressure(tF)) / (14.696 - vapourPressure(tF));
function humidityRatioRh(dbF: number, rhPct: number): number {
  const p = vapourPressure(dbF) * (rhPct / 100);
  return (0.621945 * p) / (14.696 - p);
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
 * procedure). Gains are instantaneous: no thermal storage is credited. Calculated once in IP units, then converted.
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
  let wallConduction = 0;
  for (const side of SIDES) {
    const share = zone.exteriorSides ? (zone.exteriorSides.includes(side) ? 1 : 0) : 0.5;
    const gross = (lengths[side] / px) * height * share;
    glass[side] = gross * glazing;
    wallConduction += (gross * (1 - glazing) * DEFAULT_U_VALUES.wall + gross * glazing * DEFAULT_U_VALUES.glass) * deltaT;
  }
  const solar = peakSolar(glass, project.latitude ?? DEFAULT_LATITUDE).incident * (zone.glassShgc ?? DEFAULT_SHGC);
  const roof = zone.roofExposed === false ? 0 : DEFAULT_U_VALUES.roof * area * deltaT;

  // Internal gains (W/ft² densities in both unit systems)
  const people = occupants * spaceType.sensibleGain;
  const peopleLatent = occupants * spaceType.latentGain;
  const lighting = BTUH_PER_W * area * (zone.lightingOverride ?? spaceType.lightingDensity);
  const equipment = BTUH_PER_W * area * (zone.equipmentOverride ?? spaceType.equipmentDensity);

  // Outdoor air humidity
  let dW = DEFAULT_HUMIDITY_DIFFERENCE;
  if (project.outdoorWb !== undefined) {
    const wbF = metric ? cToF(project.outdoorWb) : project.outdoorWb;
    dW = Math.max(0, humidityRatio(outdoorF, wbF) - humidityRatioRh(indoorF, project.indoorRh ?? 50));
  } else assumptions.push('Outdoor wet bulb not entered: a humidity difference of 0.005 is assumed.');

  const infiltration = (Math.max(0, zone.infiltrationAch ?? 0) * area * height) / 60;
  // Ventilation rate procedure: Vbz = Rp·Pz + Ra·Az, Voz = Vbz / Ez (Ez = 1.0, cool air from the ceiling)
  const vbz = spaceType.rp * occupants + spaceType.ra * area;
  const voz = vbz / 1.0;

  let roomSensible = wallConduction + solar + roof + people + lighting + equipment + 1.08 * infiltration * deltaT;
  let sensible = roomSensible + 1.08 * voz * deltaT;
  let latent = peopleLatent + 4840 * (infiltration + voz) * dW;

  if (zone.manualCoolingOverride !== undefined) {
    const q = zone.manualCoolingOverride * (metric ? BTUH_PER_W : 1);
    sensible = q * 0.75;
    latent = q * 0.25;
    roomSensible = Math.max(0, sensible - 1.08 * voz * deltaT);
    assumptions.push('Load entered by hand: 75 % is taken as sensible.');
  }
  const total = sensible + latent;

  // Exhaust: rate per fixture; toilet air is never recirculated
  const exhaustRate = spaceType.exhaustPerFixture ?? 0;
  const thermal = roomSensible / (1.08 * COIL_DELTA_T_F);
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
    supplyCfm: flow(load.supplyCfm),
    thermalCfm: flow(load.thermalCfm),
    vbzCfm: flow(load.vbzCfm),
    vozCfm: flow(load.vozCfm),
    oaCfm: flow(load.oaCfm),
    exhaustCfm: flow(load.exhaustCfm),
    returnCfm: flow(load.returnCfm)
  };
}
