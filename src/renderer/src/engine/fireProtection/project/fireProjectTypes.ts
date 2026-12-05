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
import type { DxfEntity, DxfLayerInfo } from '../../../store/projectStore';
import type { FireDesignInput, HazardClass, StandpipeSystemType } from '../fpTypes';

export type Id = string;
export type Units = 'SI' | 'IP';
export type LevelStatus = 'draft' | 'finished' | 'stale';
export type ProjectStatus = 'open' | 'finished' | 'stale';
export type SprinklerSystemKind = 'wet' | 'dry' | 'preaction' | 'deluge';
/** How a room is protected. Matches a FireSystem kind: sprinkler ↔ 'sprinkler', clean-agent-fm200 ↔ 'fm200', co2 ↔ 'co2'. */
export type ProtectionKind = 'sprinkler' | 'clean-agent-fm200' | 'co2' | 'none';

export type FireSystem =
  | { id: Id; kind: 'sprinkler'; name: string; systemType: SprinklerSystemKind }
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
}

export interface StairArea {
  id: Id;
  /** Stair tag; the same tag on several levels is the same stair / standpipe (ST-1, ST-2 …). */
  tag: string;
  polygon: number[];
  servesRoof: boolean;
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
  /** Filled by sub-project 3 (floor piping); stale when the level was reopened after finishing. */
  generated: { floorPiping: unknown | null; stale: boolean };
}

export interface PumpRoomNode {
  /** Level whose drawing holds the pump room (sub-project 2). */
  levelId: Id | null;
  systems: FireSystem[];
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
  /** Always sorted by elevationM ascending. */
  levels: Level[];
  status: ProjectStatus;
  /** Filled by sub-project 4 (main riser, zone valves, system check). */
  generated: { riser: unknown | null; stale: boolean };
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
}

export type FinishIssueCode =
  | 'no-drawing'
  | 'scale-unconfirmed'
  | 'no-rooms'
  | 'rooms-overlap'
  | 'room-unknown-type'
  | 'room-unprotected'
  | 'level-covered';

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
