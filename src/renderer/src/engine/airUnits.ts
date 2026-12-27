/**
 * Conversion between the units HVAC people use for airflow and for cooling, and between the two.
 * Airflow and cooling are different quantities: they are tied by the temperature drop of the air across the coil,
 * sensible Btu/h = 1.08 x CFM x dT (°F), standard air at sea level, the same relation the load calculation uses.
 */
import { BTUH_PER_W, CFM_PER_LPS } from './units';

export const FLOW_UNITS = [
  { id: 'cfm', label: 'CFM', perBase: 1, digits: 0 },
  { id: 'lps', label: 'L/s', perBase: 1 / CFM_PER_LPS, digits: 1 },
  { id: 'm3h', label: 'm³/h', perBase: 3.6 / CFM_PER_LPS, digits: 0 }
] as const;
/** Market size: units are sold in Egypt as 1.5 HP = 12,000 Btu/h, 2.25 HP = 18,000, 3 HP = 24,000. */
export const BTUH_PER_MARKET_HP = 8000;
export const BTUH_PER_TR = 12000;
export const HEAT_UNITS = [
  { id: 'btuh', label: 'Btu/h', perBase: 1, digits: 0 },
  { id: 'kw', label: 'kW', perBase: 1 / BTUH_PER_W / 1000, digits: 2 },
  { id: 'w', label: 'W', perBase: 1 / BTUH_PER_W, digits: 0 },
  { id: 'tr', label: 'TR', perBase: 1 / BTUH_PER_TR, digits: 2 },
  { id: 'hp', label: 'HP (market)', perBase: 1 / BTUH_PER_MARKET_HP, digits: 2 }
] as const;
export type FlowUnitId = (typeof FLOW_UNITS)[number]['id'];
export type HeatUnitId = (typeof HEAT_UNITS)[number]['id'];

const flow = (id: FlowUnitId): (typeof FLOW_UNITS)[number] => FLOW_UNITS.find((u) => u.id === id)!;
const heat = (id: HeatUnitId): (typeof HEAT_UNITS)[number] => HEAT_UNITS.find((u) => u.id === id)!;
export const toCfm = (v: number, from: FlowUnitId): number => v / flow(from).perBase;
export const fromCfm = (cfm: number, to: FlowUnitId): number => cfm * flow(to).perBase;
export const toBtuh = (v: number, from: HeatUnitId): number => v / heat(from).perBase;
export const fromBtuh = (btuh: number, to: HeatUnitId): number => btuh * heat(to).perBase;

/** Btu/h per CFM and °F of standard air. */
export const SENSIBLE_FACTOR = 1.08;
export interface CoilBasis {
  /** Room temperature less supply air temperature, °F. */
  dropF: number;
  /** Sensible share of the total cooling, 0-1. */
  shr: number;
}
/** 20 °F is the drop of the load calculation. */
export const DEFAULT_BASIS: CoilBasis = { dropF: 20, shr: 0.75 };
/** Total cooling an airflow delivers. */
export const coolingOfAir = (cfm: number, b: CoilBasis): number => (SENSIBLE_FACTOR * cfm * b.dropF) / b.shr;
/** Airflow a total cooling capacity needs. */
export const airForCooling = (btuh: number, b: CoilBasis): number => (btuh * b.shr) / (SENSIBLE_FACTOR * b.dropF);

const grouped = (v: number, digits: number): string => v.toLocaleString('en-US', { maximumFractionDigits: digits });
export const flowText = (cfm: number, id: FlowUnitId): string => `${grouped(fromCfm(cfm, id), flow(id).digits)} ${flow(id).label}`;
export const heatInText = (btuh: number, id: HeatUnitId): string => `${grouped(fromBtuh(btuh, id), heat(id).digits)} ${heat(id).label}`;
