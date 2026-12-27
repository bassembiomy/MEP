/**
 * CONTRACT — Fire Fighting project tree (sub-project 1 of the drawing-driven fire design programme).
 * Spec: docs/superpowers/specs/2026-12-05-fire-project-tree-and-level-drawings-design.md
 *
 * Project → Pump Room, Levels (each with its own DXF/DWG drawing, rooms, stair areas, fire systems)
 * and the Floor finished / Project finished checkpoints. Pure data: the model functions live in
 * fireProjectModel.ts, the adapter to the NFPA engines in treeToFireInput.ts.
 *
 * Coordinates of polygons are in DRAWING units (flat [x0, y0, x1, y1, …], closed implicitly);
 * multiply by LevelDrawing.metresPerUnit for metres.
 *
 * Do not change without updating the acceptance tests in engine/__tests__/fireProject*.test.ts.
 */
import type { ServicePricing } from '../../pricing/servicePricing';
import type { FloorPiping, HeadOverrides, RiserPoint, SprinklerHead } from '../floor/floorTypes';
import type { SystemRiser } from '../riser/riserTypes';
import type { AgentOverrides, AgentRoomDesign } from '../agent/agentTypes';
import type { DxfEntity, DxfLayerInfo } from '../../../store/projectStore';
import type { EquipmentOverride, FireDesignInput, HazardClass, LayoutPose, StandpipeSystemType, TankMaterial, TankPlacement } from '../fpTypes';

export type { EquipmentOverride, LayoutPose };

export type Id = string;
export type Units = 'SI' | 'IP';
export type LevelStatus = 'draft' | 'finished' | 'stale';
export type ProjectStatus = 'open' | 'finished' | 'stale';
export type SprinklerSystemKind = 'wet' | 'dry' | 'preaction' | 'deluge';
/** How a room is protected. Matches a FireSystem kind: sprinkler ↔ 'sprinkler', clean-agent-fm200 ↔ 'fm200', co2 ↔ 'co2'. */
export type ProtectionKind = 'sprinkler' | 'clean-agent-fm200' | 'co2' | 'none';

export type FireSystem =
  | { id: Id; kind: 'sprinkler'; name: string; systemType: SprinklerSystemKind; /** Added by the app (e.g. NFPA 20 pump-room sprinklers); removed with its owner. */ autoAdded?: boolean }
  | { id: Id; kind: 'standpipe'; name: string; standpipeClass: 'I' | 'II' | 'III'; systemType: StandpipeSystemType }
  | { id: Id; kind: 'extinguishers'; name: string }
  | { id: Id; kind: 'fm200'; name: string }
  | { id: Id; kind: 'co2'; name: string };

export type FireSystemKind = FireSystem['kind'];

/** A system to add (the id is assigned by the model). */
export type NewFireSystem =
  | { kind: 'sprinkler'; name?: string; systemType: SprinklerSystemKind }
  | { kind: 'standpipe'; name?: string; standpipeClass?: 'I' | 'II' | 'III'; systemType?: StandpipeSystemType }
  | { kind: 'extinguishers'; name?: string }
  | { kind: 'fm200'; name?: string }
  | { kind: 'co2'; name?: string };

/**
 * Where the drawing scale came from:
 * - 'insunits'   — the file's $INSUNITS header (1 in, 2 ft, 4 mm, 5 cm, 6 m) → confirmed;
 * - 'calibrated' — two-point calibration by the user → confirmed;
 * - 'confirmed'  — the user accepted the assumed scale → confirmed;
 * - 'assumed'    — header missing / 0 / unknown, millimetres assumed → NOT confirmed (blocks Floor finished).
 */
export type ScaleSource = 'insunits' | 'calibrated' | 'confirmed' | 'assumed';

export interface LevelDrawing {
  fileName: string;
  sourceFormat: 'dxf' | 'dwg';
  /** Parsed entities only (the raw file is not stored). */
  entities: DxfEntity[];
  /** Boxes of the inserted blocks with their names; absent in older files. */
  blocks?: DxfEntity[];
  layers: DxfLayerInfo[];
  /** $INSUNITS from the file header, null when absent. */
  insUnits: number | null;
  metresPerUnit: number;
  scaleSource: ScaleSource;
}

export interface Room {
  id: Id;
  name: string;
  polygon: number[];
  roomTypeId: string;
  hazard: HazardClass;
  hazardOverridden: boolean;
  protection: ProtectionKind;
  protectionOverridden: boolean;
  ceilingHeightM: number;
  ceilingOverridden: boolean;
  /** System on the same level that protects this room (kind must match `protection`), null when none. */
  systemId: Id | null;
  /** Sprinkler heads (sub-project 3), drawing units. Auto-laid when protection is 'sprinkler'; [] otherwise. */
  sprinklers: SprinklerHead[];
  headOverrides?: HeadOverrides;
  /** Set when the room changed while it had manual heads; the UI offers "Regenerate heads". */
  headsStale?: boolean;
  /** FM-200 / CO2 design overrides (sub-project 5). */
  agentOverrides?: AgentOverrides;
}

export interface StairArea {
  id: Id;
  /** Stair tag; the same tag on several levels is the same stair / standpipe (ST-1, ST-2 …). */
  tag: string;
  polygon: number[];
  servesRoof: boolean;
  /** The standpipe stands this far from its automatic place, m. */
  pipeShift?: { x: number; y: number };
}

/** A polygon the user marks as "no piping" on a level (routing obstacle, sub-project 7). Drawing units. */
export interface NoGoArea {
  id: Id;
  polygon: number[];
  label: string;
}

/** Routing settings of the project (sub-project 7). */
export interface RoutingSettings {
  /** DXF layer names whose entities are routing obstacles (columns, cores, structural walls). */
  obstacleLayers: string[];
  /** Clearance around every obstacle for the pipe and its hangers, m. */
  clearanceM: number;
}

/** Fire department connection location on a level, drawing units (sub-project 7, spec §6). */
export interface FdcPoint {
  levelId: Id;
  x: number;
  y: number;
  /** True when the user placed it; the automatic point is not stored. */
  manual: boolean;
}

export interface Level {
  id: Id;
  name: string;
  elevationM: number;
  floorToFloorM: number;
  isRoof: boolean;
  /** Covered (typical) level → id of the owner level whose content it shares; null for an owner/normal level. */
  typicalOf: Id | null;
  /** Owner levels only; always null on covered levels. */
  drawing: LevelDrawing | null;
  rooms: Room[];
  stairAreas: StairArea[];
  systems: FireSystem[];
  status: LevelStatus;
  /** Riser / floor control valve point (sub-project 3); null until generated or placed. Owner levels only. */
  riser: RiserPoint | null;
  /** Filled by sub-project 3 (floor piping); stale when the level was reopened after finishing. */
  generated: {
    floorPiping: FloorPiping | null;
    /** FM-200 / CO2 room designs (sub-project 5); null until the level is finished. */
    agents: AgentRoomDesign[] | null;
    stale: boolean;
  };
  /** Hand-drawn "no piping" polygons (sub-project 7); owner levels only, [] on covered levels. */
  noGoAreas: NoGoArea[];
  /**
   * Portable extinguisher layout (sub-project 10), owner levels only. Absent / null = automatic (computed live, not stored);
   * set once the user adds, moves or deletes a unit.
   */
  extinguisherLayout?: { units: LevelExtinguisher[] } | null;
}

/** One portable extinguisher on a level (sub-project 10). */
export interface LevelExtinguisher {
  id: Id;
  /** FE-<level name>-nn, renumbered in reading order (room, then y, then x). */
  tag: string;
  /** Drawing units, on the wall line inset 0.15 m into the room. */
  x: number;
  y: number;
  /** Room that contains the point; null = outside every room (flagged by the fe-outside-room check). */
  roomId: Id | null;
  /** ExtinguisherUnitType id (selected per room hazard, the user may change it). */
  unitId: string;
  /** True when the user added or moved the unit. */
  manual: boolean;
}

/**
 * A rotated rectangle drawn on a level. origin in drawing units; edge 0 runs from origin along angleRad for lengthM,
 * edge 1 turns anticlockwise for widthM, edges 2 and 3 close it. Corners: c0 = origin, c1 = c0 + L·u, c2 = c1 + W·v, c3 = c0 + W·v
 * with u = (cos a, sin a), v = (−sin a, cos a), lengths converted to drawing units with the level's metresPerUnit.
 */
export interface RectPlacement {
  origin: { x: number; y: number };
  angleRad: number;
  lengthM: number;
  widthM: number;
}

export type RectEdge = 0 | 1 | 2 | 3;

export interface PumpRoomNode {
  /** Level whose drawing holds the pump room. */
  levelId: Id | null;
  /** Drawn pump room (internal clear size); null until drawn. */
  rect: RectPlacement | null;
  /** Clear height, m; null = level floor-to-floor − 0.5 m. */
  clearHeightM: number | null;
  /** Rect edge on the tank side; 'auto' = edge nearest the tank centre (edge 3 when there is no tank). */
  tankWall: 'auto' | RectEdge;
  /** Mirror the layout along the tank wall (door at the other end). */
  mirror: boolean;
  systems: FireSystem[];
  // ── sub-project 9: own drawing, polygon room, fitted layout, user overrides ──
  /** The architect's enlarged pump room plan; null = use the pump room level's drawing. */
  drawing: LevelDrawing | null;
  /** Pump room drawing → level drawing; null = identity (same coordinates). */
  alignment: DrawingAlignment | null;
  /** Room outline, flat [x0, y0, …] in pump-room drawing units, anticlockwise, ≥ 3 points; null until drawn. `rect` is derived from it. */
  roomPolygon: number[] | null;
  /** Index i of the polygon edge (pi → pi+1) shared with the tank; 'auto' = the edge facing the tank. */
  tankWallEdge: 'auto' | number;
  /** Pose chosen by the fitter (stored by the UI); null = fit again on the next design. */
  layoutPose: LayoutPose | null;
  /** User moves / rotations, keyed by equipment tag (FP-1, JP-1, FPC-1, FT-1, TH, DOOR-1, …). */
  overrides: Record<string, EquipmentOverride>;
}

/** Similarity transform pump-room drawing → level drawing, from two point pairs (rotation + translation; scale from the units). */
export interface DrawingAlignment {
  from: [{ x: number; y: number }, { x: number; y: number }];
  to: [{ x: number; y: number }, { x: number; y: number }];
  /**
   * Level drawing units per pump room drawing unit, fixed by the two drawings' units (never by the picked points, which
   * would resize the room). Set by the model; absent = 1.
   */
  scale?: number;
}

export interface TankNode {
  levelId: Id;
  rect: RectPlacement;
  /** Available height for the tank, m; null = level floor-to-floor − 0.3 m. */
  availableHeightM: number | null;
  /** 'auto': elevation < 0 → underground; roof level → elevated-roof; else ground. */
  placement: 'auto' | TankPlacement;
  /** Tank internal floor relative to the level FFL, m (negative = sunken). */
  floorOffsetM: number;
  compartments: 1 | 2;
  /** null = auto-pick (NFPA 22 permits all three; reason reported). */
  materialOverride: TankMaterial | null;
  /** Tank outline, flat [x0, y0, …] anticlockwise (sub-project 9). `rect` is its derived bounding rectangle. */
  polygon?: number[] | null;
  /** True when `polygon` is in pump-room drawing units (mapped to the level by the alignment). */
  onPumpRoomDrawing?: boolean;
}

export interface BuildingInfo {
  occupancy: string;
  heightM: number;
  highRise: boolean;
  sprinklered: boolean;
  /** Pump-room FFL relative to ground FFL, m; undefined = lowest level elevation. */
  pumpRoomFloorElevationM?: number;
  roofSlopeLessThan4in12: boolean;
  fireDeptAccessElevationM: number;
}

export interface FireProject {
  schemaVersion: 1;
  info: { name: string; number: string; designer: string; units: Units };
  building: BuildingInfo;
  /**
   * Global settings — the full engine input as edited in the Project node form. When the project has at least
   * one level, treeToFireInput() overrides the tree-derived fields (building, standpipe, extinguishers, hazard…).
   */
  settings: FireDesignInput;
  pumpRoom: PumpRoomNode;
  /** Fire water tank drawn on a level; null until drawn. */
  tank: TankNode | null;
  /** Always sorted by elevationM ascending. */
  levels: Level[];
  status: ProjectStatus;
  /** Filled by sub-project 4 (main riser, zone valves, system check). */
  generated: { riser: SystemRiser | null; stale: boolean };
  /** Obstacle layers and clearance used by the pipe router (sub-project 7). */
  routing: RoutingSettings;
  /** Fire department connection point on a level (sub-project 7); null = automatic (nearest outline point to the pump room outlet). */
  fdc: FdcPoint | null;
  /** The user's own rates and percentages of the cost estimate. */
  pricing?: ServicePricing;
}

/** Content of a level as seen through a typical range: the owner's content, the level's own identity. */
export interface ResolvedLevel {
  level: Level;
  /** Owner level id (the level itself when it is not covered). */
  ownerId: Id;
  drawing: LevelDrawing | null;
  rooms: Room[];
  stairAreas: StairArea[];
  systems: FireSystem[];
  noGoAreas: NoGoArea[];
  status: LevelStatus;
  /** True for covered levels (read-only). */
  readOnly: boolean;
}

/** Room-type table entry (roomTypes.ts). */
export interface RoomTypeDef {
  id: string;
  label: string;
  /** Upper-case words/phrases matched against DXF labels inside the room polygon. */
  aliases: string[];
  hazard: HazardClass;
  protection: ProtectionKind;
  ceilingHeightM: number;
  /** Extinguisher zone flags (NFPA 10): energized electrical equipment, delicate electronics. */
  classC: boolean;
  sensitiveElectronics: boolean;
  /** Persons normally present (NFPA 12-2018 §4.3 / NFPA 2001-2018 §1.5). Default for Room.agentOverrides.normallyOccupied. */
  normallyOccupied: boolean;
}

export type FinishIssueCode =
  | 'no-drawing'
  | 'scale-unconfirmed'
  | 'no-rooms'
  | 'rooms-overlap'
  | 'room-unknown-type'
  | 'room-unprotected'
  | 'level-covered'
  /** Sub-project 3: sprinklered rooms but no stair area for the riser. */
  | 'no-stair-for-riser'
  /** Sub-project 3: a manual riser point outside every stair area. */
  | 'riser-not-in-stair'
  /** Sub-project 3: a room's heads break an NFPA 13 rule (checkRoomHeads). */
  | 'head-violations';

export interface FinishIssue {
  code: FinishIssueCode;
  message: string;
  /** Room / level ids the issue refers to. */
  refs: Id[];
}

export type ProjectFinishIssueCode = 'no-levels' | 'level-not-finished' | 'no-stairs';

export interface ProjectFinishIssue {
  code: ProjectFinishIssueCode;
  message: string;
  refs: Id[];
}

/** Hook run once when a level becomes finished; may return an updated project (e.g. generated piping). */
export type FloorFinishedHook = (project: FireProject, levelId: Id) => FireProject | void;
/** Hook run once when the project becomes finished. */
export type ProjectFinishedHook = (project: FireProject) => FireProject | void;

/** Suction route from the tank to the pump room (pumpRoomPlacement.ts). */
export interface SuctionRoute {
  /** Tank shares the pump room's tank wall (parallel, ≤ 0.6 m apart, ≥ 1.0 m overlap, same level). */
  adjacent: boolean;
  /** Route polyline in drawing units of the pump-room level (2 points when adjacent: through the wall). */
  points: number[];
  /** Extra suction length beyond the wall penetration, m (0 when adjacent); includes |Δ elevation| between levels. */
  lengthM: number;
  elbows90: number;
}

export type OverlayLayer =
  | 'FP-ROOM'
  | 'FP-EQUIP'
  | 'FP-PIPE-SUCTION'
  | 'FP-PIPE-DISCHARGE'
  | 'FP-PIPE-TEST'
  | 'FP-PIPE-DRAIN'
  | 'FP-PIPE-SENSING'
  | 'FP-VALVE'
  | 'FP-TANK'
  | 'FP-DIM'
  | 'FP-MIN'
  | 'FP-SPKR'
  | 'FP-PIPE-MAIN'
  | 'FP-PIPE-BRANCH'
  | 'FP-REMOTE'
  | 'FP-SIZE'
  | 'FP-CHECK'
  /** Sub-project 4: standpipes, hose valves, express and drain risers. */
  | 'FP-STANDPIPE'
  /** Sub-project 5: FM-200 / CO2 nozzles, cylinders, estimated pipes. */
  | 'FP-AGENT'
  /** Sub-project 10: portable extinguishers (colour 1) and the walking-travel gaps (red). */
  | 'FP-EXT'
  | 'FP-EXT-GAP'
  /** Sub-project 7: feed main from the pump room (colour 1) and the routing obstacles (hatched outline, colour 8). */
  | 'FP-FEED'
  | 'FP-OBST';

/** Pump room / tank overlay drawn on a level, in that level's drawing units. */
export interface OverlayPrimitive {
  kind: 'line' | 'polyline' | 'polygon' | 'circle' | 'text' | 'symbol';
  /** Owning level. */
  levelId: Id;
  layer: OverlayLayer;
  points?: number[];
  center?: { x: number; y: number };
  radius?: number;
  text?: string;
  /** Text height in drawing units. */
  height?: number;
  dashed?: boolean;
  /** kind 'line' of a pipe, drawn from its upstream end: outside diameter in mm. */
  odMm?: number;
  /** kind 'symbol': library block name (see drawing/symbolLibrary.ts), insertion point in `center`. */
  block?: string;
  /** kind 'symbol': counter-clockwise rotation in degrees (level axes, +y up). */
  rotationDeg?: number;
  /** kind 'symbol': attribute values (TAG, SIZE, MODEL, REMARKS, K, TEMP, ORIENT, ...). */
  attrs?: Record<string, string>;
  /** kind 'symbol': metres per block unit, i.e. the plotted size; scale in level units = sizeM / metresPerUnit. */
  sizeM?: number;
}
