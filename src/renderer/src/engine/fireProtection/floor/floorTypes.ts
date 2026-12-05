/**
 * Sub-project 3 contract — sprinkler heads per room and generated floor piping.
 * Spec: docs/superpowers/specs/2026-12-05-fire-sprinkler-layout-and-floor-piping-design.md
 *
 * Units: x / y in DRAWING UNITS (same as room polygons; convert with the level's metresPerUnit),
 * lengths and elevations in metres unless the name says otherwise. Elevations are relative to the level FFL.
 */
import type { DesignCheck, FittingType, HazardClass, HydraulicNodeRow, PipeSchedule } from '../fpTypes';
import type { Id } from '../project/fireProjectTypes';

export type HeadOrientation = 'pendent' | 'upright' | 'dry-pendent' | 'open-upright';
export type HeadTempRating = 'ordinary' | 'intermediate';

/** One sprinkler head in a room. `manual` = placed / moved by the user (kept on regenerate unless confirmed). */
export interface SprinklerHead {
  id: Id;
  x: number;
  y: number;
  manual: boolean;
}

/** Per-room head overrides (Room.headOverrides). Coverage / spacing may only be LOWER than the NFPA maximum. */
export interface HeadOverrides {
  k?: number;
  tempRating?: HeadTempRating;
  orientation?: HeadOrientation;
  coverageFt2?: number;
  spacingFt?: number;
  densityGpmFt2?: number;
  designAreaFt2?: number;
}

/** Resolved rules for one room (headRulesFor). All lengths in metres. */
export interface HeadRules {
  hazard: HazardClass;
  /** min(override, NFPA max) in m² (225 ft² = 20.903 m², 130 ft² = 12.077 m², 100 ft² = 9.290 m²). */
  maxCoverageM2: number;
  /** min(override, NFPA max) in m (15 ft = 4.572 m, 12 ft = 3.658 m). */
  maxSpacingM: number;
  /** 4 in = 0.102 m. */
  minWallM: number;
  /** 6 ft = 1.83 m. */
  minSeparationM: number;
  k: number;
  tempRating: HeadTempRating;
  orientation: HeadOrientation;
  densityGpmFt2: number;
  designAreaFt2: number;
}

export type HeadViolationCode =
  | 'HEAD_OUTSIDE_ROOM'
  | 'WALL_MIN'
  | 'HEAD_MIN_SEPARATION'
  | 'COVERAGE_MAX'
  | 'UNCOVERED_AREA'
  | 'WALL_MAX'
  | 'SPACING_MAX';

export interface HeadViolation {
  code: HeadViolationCode;
  roomId: Id;
  headIds: Id[];
  detail: string;
  /** NFPA 13-2019 clause, e.g. "NFPA 13-2019 §10.2.5.2". */
  reference: string;
}

/** Local room frame: u along the room's longest polygon edge (first one on ties), v = u rotated +90°. Metres. */
export interface RoomFrame {
  /** Drawing-unit origin = bounding-box min corner of the polygon in the (u, v) frame. */
  origin: { x: number; y: number };
  angleRad: number;
  /** Bounding-box extents in the frame, m. */
  lengthU: number;
  lengthV: number;
  metresPerUnit: number;
}

// ─────────────────────────────── Floor piping ───────────────────────────────

export type PipeNodeKind = 'head' | 'junction' | 'fcva';

export interface PipeNode {
  id: Id;
  /** Report label: heads "H1…", junctions "J1…", floor valve "FV". */
  label: string;
  kind: PipeNodeKind;
  x: number;
  y: number;
  /** Elevation above the level FFL, m. Heads: ceiling (pendent) or pipe + 0.1 (upright). */
  elevM: number;
  /** Heads only. */
  roomId?: Id;
  k?: number;
  hazard?: HazardClass;
  /** Heads only: Voronoi coverage of the head in its room, ft². */
  coverageFt2?: number;
}

export type PipeRole = 'feed' | 'cross-main' | 'branch' | 'arm' | 'drop';

/** Directed toward the floor valve: `from` is the remote side, `to` the side nearer FV. */
export interface PipeSegment {
  id: Id;
  from: Id;
  to: Id;
  role: PipeRole;
  /** Developed length incl. vertical, m. */
  lengthM: number;
  nominalIn: number;
  schedule: PipeSchedule;
  c: number;
  fittings: Partial<Record<FittingType, number>>;
}

/** A branch line = heads on ONE side of the spine tee, ordered from the far end toward the tee. */
export interface BranchLine {
  id: Id;
  roomId: Id;
  hazard: HazardClass;
  teeNodeId: Id;
  /** Head NODE ids, far end first. */
  headNodeIds: Id[];
  /** Signed coordinate of the tee along the spine, m (0 = where the feed meets the spine). */
  spineCoordM: number;
}

export interface FloorNetwork {
  systemId: Id;
  /** Spine end points (drawing units) after trimming / extension. */
  spine: { x1: number; y1: number; x2: number; y2: number };
  nodes: PipeNode[];
  segments: PipeSegment[];
  branchLines: BranchLine[];
  /** Drawing units → metres for node x / y (the level's metresPerUnit). Undefined = 1 (hand-built networks). */
  metresPerUnit?: number;
}

export interface RemoteArea {
  hazard: HazardClass;
  /** Head NODE ids that flow. */
  headIds: Id[];
  /** Convex hull of the heads grown by half the spacing, drawing units, flat [x0,y0,x1,y1,…]. */
  polygon: number[];
  areaFt2: number;
  densityGpmFt2: number;
  /** Design coverage per sprinkler used for N (largest head coverage of that hazard), ft². */
  coverageFt2: number;
}

export interface FloorCalcResult {
  hazard: HazardClass;
  densityGpmFt2: number;
  designAreaFt2: number;
  flowingHeads: number;
  flowAtFvGpm: number;
  pressureAtFvPsi: number;
  /** Pressure / flow at the hydraulically most remote flowing head. */
  remoteHeadPressurePsi: number;
  minHeadFlowGpm: number;
  targetPsi: number;
  passes: boolean;
  upsized: { segmentId: Id; fromIn: number; toIn: number }[];
  rows: HydraulicNodeRow[];
}

export interface FloorSystemPiping extends FloorNetwork {
  remoteArea: RemoteArea;
  calc: FloorCalcResult;
  /** Floor checks: 'floor-hydraulics' (pass/fail) and 'branch-over-8' (warn) when applicable. */
  checks: DesignCheck[];
}

export interface FloorPiping {
  version: 1;
  riser: RiserPoint;
  systems: FloorSystemPiping[];
}

export interface RiserPoint {
  stairId: Id;
  x: number;
  y: number;
  manual: boolean;
}

/** Density / design area per hazard present on a system (HAZARD_DESIGN unless a room overrides it). */
export type HazardDesignMap = Partial<Record<HazardClass, { densityGpmFt2: number; areaFt2: number }>>;
