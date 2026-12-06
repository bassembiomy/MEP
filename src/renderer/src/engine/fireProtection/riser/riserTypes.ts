/**
 * Sub-project 4 contract — system riser, standpipes, floor control valves and the whole-system pressure check
 * with PRV avoidance (single zone → pressure zones with series boosters → PRVs only as the last resort).
 * Spec: docs/superpowers/specs/2026-12-05-fire-system-riser-and-pressure-zones-design.md
 *
 * Elevations are ABSOLUTE metres from the ground-floor FFL (same datum as FloorLevel.elevationM); pressures psi gauge.
 */
import type { DesignCheck, StandpipeSystemDesign } from '../fpTypes';
import type { Id } from '../project/fireProjectTypes';

export type PrvStrategy = 'single-zone' | 'zoned' | 'prv';

/** Static pressure limit of hose outlets (NFPA 14-2019 §7.2.3) and standard sprinkler components (NFPA 13-2019 §7.1). */
export const ELEMENT_STATIC_LIMIT_PSI = 175;
/** NFPA 14-2019 §7.2.1: no part of the system above 350 psi. */
export const SYSTEM_MAX_PSI = 350;
/** NFPA 14-2019 §7.9: maximum zone height. */
export const MAX_ZONE_HEIGHT_FT = 275;
/** Most zones tried in step 2 before PRVs are accepted. */
export const MAX_ZONES = 4;
/** Churn = 1.2 × rated net (the app's NFPA 20 curve model, pumpSelector). */
export const CHURN_RATIO = 1.2;
/** Floor-valve PRV outlet set pressure (10 psi under the 175 psi component rating), NFPA 13-2019 §16.11. */
export const FLOOR_PRV_SET_PSI = 165;

export interface StrategyStep {
  step: 1 | 2 | 3;
  title: string;
  outcome: 'solved' | 'not-enough' | 'skipped';
  detail: string;
}

export type ZoneElementKind = 'hose-outlet' | 'roof-outlet' | 'floor-valve';

export interface ZoneElement {
  kind: ZoneElementKind;
  levelId: Id;
  levelName: string;
  /** Stair tag (ST-1) for outlets, sprinkler system name for floor valves. */
  tag: string;
  elevationM: number;
  /** smax + Σ churn of the zone's pump chain − elevation head from the pump centre line. */
  staticPsi: number;
  limitPsi: number;
  /** Present only when staticPsi > limitPsi (step 3). */
  prv: { setPsi: number; reason: string } | null;
}

export interface ZonePump {
  /** 'FP-1' for zone 1, 'BP-2', 'BP-3' … for the series boosters. */
  tag: string;
  zoneIndex: number;
  ratedFlowGpm: number;
  ratedNetPressurePsi: number;
  churnPressurePsi: number;
  /** Pump this one takes suction from (zone i − 1's pump), null for FP-1. */
  inSeriesWith: string | null;
}

export interface PressureZone {
  /** 1 = lowest. */
  index: number;
  /** 'Single zone' | 'Low zone' / 'High zone' | 'Low zone' / 'Mid zone' / 'High zone' | 'Zone 1' … 'Zone 4'. */
  name: string;
  /** Level ids in ascending elevation (every project level belongs to exactly one zone). */
  levelIds: Id[];
  bottomElevationM: number;
  topElevationM: number;
  /** Required pump discharge pressure for this zone alone (systemDemandFor on the zone input). */
  demandPsiAtPump: number;
  demandFlowGpm: number;
  pump: ZonePump;
  /** smax + Σ churn up to this zone = static at the zone's pump discharge. */
  maxStaticPsi: number;
  /** (top element elevation − bottom element elevation) in ft; 0 when the zone has < 2 elements. */
  heightFt: number;
  elements: ZoneElement[];
  /** Zones above the first are supplied by an express riser through the lower zones (NFPA 14-2019 §7.9.3). */
  expressRiser: boolean;
}

export interface StandpipeStack {
  tag: string;
  location: string;
  sizeIn: number;
  servesRoof: boolean;
  /** Levels with a hose outlet on this standpipe (incl. the roof outlet level), ascending. */
  levelIds: Id[];
  /**
   * Offsets of the riser between two consecutive levels of the stack when its anchor moves more than 0.3 m (routed on
   * the lower level's ceiling inside the stair, drawing units of that level; NFPA 14-2019 §7.3). Sub-project 7.
   */
  offsets: { levelId: Id; points: number[] }[];
}

export interface FloorValveAssembly {
  levelId: Id;
  levelName: string;
  systemName: string;
  elevationM: number;
  zoneIndex: number;
  /** Largest floor-piping segment ending at FV, in. */
  feedSizeIn: number;
  /** NFPA 13-2019 Table 16.10.4.2: ≤ 2" → ¾", 2½–3½" → 1¼", ≥ 4" → 2". */
  testAndDrainIn: number;
  /** Test orifice = smallest K on the floor (NFPA 13-2019 §16.14). */
  testOrificeK: number;
  staticPsi: number;
  /** Pressure needed at the riser connection of the assembly: floor demand incl. control and check valve friction (+ PRV friction on PRV floors). */
  demandPsi: number;
  prv: { setPsi: number; reason: string } | null;
}

/** Feed main from the pump room to the standpipe risers and the FDC (sub-project 7, spec §6; filled by routing/feedMain.ts). */
export interface FeedMain {
  levelId: Id;
  sizeIn: number;
  segments: { id: string; role: 'main' | 'zone-main' | 'fdc'; sizeIn: number; points: number[] }[];
  valves: { tag: string; kind: 'riser-isolation' | 'zone-isolation' | 'check' | 'ball-drip' | 'fdc'; sizeIn: number; x: number; y: number }[];
  fdc: { x: number; y: number; inlets: number; sizeIn: number; manual: boolean };
  lengthToFarthestRiserM: number;
  checks: DesignCheck[];
}

/** Bumped when the generated system riser changes shape (2: feed main, FDC, standpipe offsets). */
export const SYSTEM_RISER_VERSION = 2;

export interface SystemRiser {
  version: typeof SYSTEM_RISER_VERSION;
  strategy: PrvStrategy;
  /** Always three steps, in order. */
  steps: StrategyStep[];
  zones: PressureZone[];
  standpipes: StandpipeStack[];
  floorValves: FloorValveAssembly[];
  /** 3" when any outlet PRV exists (NFPA 14-2019 §7.11), else 2". `stairTag` = stair of the floor riser point, else the first tag. */
  drainRiser: { sizeIn: number; stairTag: string };
  mainDrainIn: number;
  fdc: StandpipeSystemDesign['fdc'] | null;
  pumpCLElevationM: number;
  suction: { maxStaticPsi: number; at100Psi: number };
  /** Routed feed main on the pump-room level; null until the pump room is placed (sub-project 7). */
  feedMain: FeedMain | null;
  checks: DesignCheck[];
}

/** Engine checks that describe a single zone and are replaced by the system check while a fresh SystemRiser exists. */
export const REPLACED_ENGINE_CHECK_IDS = ['sp-prv', 'sp-drain-riser', 'sp-zone-height'] as const;
