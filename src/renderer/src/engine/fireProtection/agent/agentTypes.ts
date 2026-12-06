/**
 * Sub-project 5 contract — FM-200 (HFC-227ea, NFPA 2001-2018) and CO2 (NFPA 12-2018) total flooding per room.
 * Spec: docs/superpowers/specs/2026-12-05-fire-gaseous-agents-design.md
 *
 * x / y in DRAWING UNITS of the owner level; elevations above the level FFL, m.
 */
import type { DesignCheck } from '../fpTypes';
import type { Id } from '../project/fireProjectTypes';

export type AgentKind = 'fm200' | 'co2';
export type AgentFireClass = 'A' | 'B' | 'C';
export type Co2Hazard = 'surface' | 'dry-electrical' | 'record-storage';

/** Room.agentOverrides. A concentration override may only RAISE the NFPA minimum. */
export interface AgentOverrides {
  minTempC?: number;
  maxTempC?: number;
  designConcentrationPct?: number;
  normallyOccupied?: boolean;
  fireClass?: AgentFireClass;
  /** Cylinder bank position, drawing units; absent = automatic (stair-side corner). */
  cylinderAt?: { x: number; y: number };
  /** Moved nozzles keyed by the grid point index as a string (tier-independent: every tier of that point moves with it); drawing units. */
  nozzleMoves?: Record<string, { x: number; y: number }>;
}

export interface AgentNozzle {
  id: Id;
  x: number;
  y: number;
  /** 1 = top tier. */
  tier: number;
  elevM: number;
}

/** Estimated pipe segment (drawing units), (x1, y1) = upstream end (cylinder side); flow in kg/s (FM-200) or kg/min (CO2) per AgentRoomDesign.flowUnit. */
export interface AgentPipe {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  sizeIn: number;
  flow: number;
}

export interface AgentCylinders {
  count: number;
  sizeL: number;
  fillKgEach: number;
  fillDensityKgL: number;
  /** e.g. "2 × 180 L FM-200, 165.2 kg each, 25 bar N₂" / "4 × 45.4 kg CO2 high-pressure". */
  label: string;
}

export interface AgentRoomDesign {
  roomId: Id;
  roomName: string;
  levelId: Id;
  levelName: string;
  /** Enclosure polygon (flat x0,y0,x1,y1…, drawing units of the owner level) and the level's metres per drawing unit. */
  polygon: number[];
  metresPerUnit: number;
  systemId: Id | null;
  agent: AgentKind;
  /** Short hazard text, e.g. "Class C — energized electrical" / "Surface fire — diesel". */
  hazardText: string;
  fireClass: AgentFireClass | null;
  co2Hazard: Co2Hazard | null;
  normallyOccupied: boolean;
  areaM2: number;
  heightM: number;
  volumeM3: number;
  designConcentrationPct: number;
  altitudeFactor: number;
  /** FM-200: S at minTempC, m³/kg. */
  specificVolumeM3Kg: number | null;
  /** CO2: kg/m³ from Table 5.3.3(b) / 5.4.2.1, minimum quantity and material conversion factor. */
  volumeFactorKgM3: number | null;
  minQuantityKg: number | null;
  materialConversionFactor: number | null;
  /** Required agent, kg (rounded up to 0.1). */
  agentMassKg: number;
  /** Agent in the cylinders = count × fillKgEach. */
  suppliedMassKg: number;
  /** FM-200: concentration at maxTempC with the supplied agent; CO2: design concentration. */
  maxConcentrationPct: number;
  noaelPct: number | null;
  loaelPct: number | null;
  cylinders: AgentCylinders;
  /** CO2 connected reserve (where required by the AHJ), cylinder count; null for FM-200. */
  reserveCylinders: number | null;
  nozzles: AgentNozzle[];
  /** Per nozzle, in flowUnit. */
  nozzleFlow: number;
  flowUnit: 'kg/s' | 'kg/min';
  /** FM-200 10 s; CO2 surface 60 s; CO2 deep-seated 420 s (design concentration), 30 % in 120 s. */
  dischargeTimeS: number;
  cylinderAt: { x: number; y: number };
  pipes: AgentPipe[];
  checks: DesignCheck[];
}
