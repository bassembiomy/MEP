/** Plumbing project and design types. Plan coordinates are metres, y down, common to all levels. */
import type { BoundingBox, DxfEntity, DxfLayerInfo } from '../../store/projectStore';
import type { CadUnit } from '../hvacProject/underlay';
import type { ServicePricing } from '../pricing/servicePricing';

export type CodeId = 'IPC' | 'UPC' | 'SBC' | 'UAE' | 'ECP';
export type Occupancy = 'residential' | 'hotel' | 'office' | 'hospital' | 'school' | 'mall';
export type FixtureType =
  | 'wc' | 'wcv' | 'urinal' | 'lav' | 'shower' | 'bath' | 'bidet' | 'sink' | 'dw' | 'wm' | 'mop' | 'hose' | 'df' | 'fd' | 'heater' | 'gd' | 'rd';

export interface Fixture {
  id: string;
  type: FixtureType;
  x: number;
  y: number;
  /** Degrees, clockwise on the screen; 0 = back of the fixture towards the top. */
  rot: number;
  /** Shaft chosen by the user; the nearest one when absent. */
  shaftId?: string;
}

export interface Shaft { id: string; tag: string; x: number; y: number }
/** Point that a floor pipe has to pass. */
export interface GuidePoint { id: string; service: 'water' | 'drain'; x: number; y: number }

export interface PlUnderlay {
  fileName: string;
  unit: CadUnit;
  sure: boolean;
  entities: DxfEntity[];
  /** Boxes of the inserted blocks with their names; absent in older files. */
  blocks?: DxfEntity[];
  bbox: BoundingBox;
  layers: Record<string, DxfLayerInfo>;
}

export type LevelUse = 'occupied' | 'garage' | 'roof';

export interface PlLevel {
  id: string;
  name: string;
  floorToFloor: number;
  /** Below the ground floor. */
  below: boolean;
  use: LevelUse;
  /** Number of equal storeys this level stands for. */
  count: number;
  /** People on one storey. */
  people: number;
  /** Fixtures used by the public (heavier code loads). */
  publicUse: boolean;
  /** Garage or roof area of one storey, m2. */
  areaM2: number;
  fixtures: Fixture[];
  guides: GuidePoint[];
  /** Used while no fixture is placed on the plan. */
  quantities: Partial<Record<FixtureType, number>>;
  underlay: PlUnderlay | null;
}

export interface PlSettings {
  supply: 'roof-tank' | 'booster';
  hot: 'local' | 'central' | 'none';
  drainage: 'single' | 'two-pipe';
  /** Fixture unit tables of a project on the Egyptian or a UAE code. */
  tables: 'IPC' | 'UPC';
  pipe: 'ppr' | 'copper' | 'steel';
  litresPerPerson: number;
  storageDays: number;
  /** Part of the daily demand kept on the roof. */
  roofShare: number;
  /** Height of the roof tank floor above the roof, m. */
  roofTankStand: number;
  /** Fire water kept in the ground tank, m3. */
  fireReserveM3: number;
  fillHours: number;
  /** Highest static pressure at an outlet, bar. */
  maxStaticBar: number;
  coldVelocity: number;
  hotVelocity: number;
  coldTemp: number;
  hotTemp: number;
  /** Rainfall intensity, mm/h. */
  rainfall: number;
  /** Area served by one roof drain and one garage drain, m2. */
  roofDrainArea: number;
  garageDrainArea: number;
  /** Design run-off of the garage levels, L/s. */
  garageFlow: number;
  /** Uncovered ramp area that drains to the garage, m2. */
  rampArea: number;
  /** Outside ground level and invert of the public sewer, m from ground floor level. */
  siteLevel: number;
  sewerInvert: number;
  /** Fall of the outside drain, %. */
  sewerSlope: number;
}

export interface Point { x: number; y: number }
export type TankMaterial = 'reinforced-concrete' | 'grp-sectional' | 'steel-bolted' | 'stainless' | 'polyethylene';
/** What the user decided about a tank room. */
export interface PlantChoice {
  /** Clear inside outline of the room, flat [x0, y0, …], m; null = an area of its own size at the marked place. */
  outline: number[] | null;
  /** Level of the ground tank; null = the lowest one. */
  levelId: string | null;
  /** Centre of the tank placed by hand; null = automatic. */
  tank: Point | null;
  /** Turn of the tank against the room, degrees; null = automatic. */
  rot: 0 | 90 | null;
  material: TankMaterial;
  /** Water depth, m; null = automatic. */
  depth: number | null;
  /** The tank stands under the floor of the room. */
  buried: boolean;
}
export type PlantKind = 'ground' | 'roof';

export interface PlSite {
  /** In flow order; empty = automatic. */
  chambers: (Point & { id: string })[];
  sewer: Point | null;
  groundTank: Point | null;
  roofTank: Point | null;
  sump: Point | null;
  plant?: Partial<Record<PlantKind, Partial<PlantChoice>>>;
  /** Sand trap and oil interceptor. */
  interceptor?: Point | null;
  /** Rain water leaders moved by hand, by roof drain. */
  leaders?: Record<string, Point>;
  /** Connection to the storm sewer. */
  outfall?: Point | null;
}

export interface PlumbingProject {
  name: string;
  number: string;
  designer: string;
  location: string;
  code: CodeId;
  occupancy: Occupancy;
  settings: PlSettings;
  /** Lowest first. */
  levels: PlLevel[];
  shafts: Shaft[];
  site: PlSite;
  /** The user's own rates and percentages of the cost estimate. */
  pricing?: ServicePricing;
}

// ── design results: L/s, bar, m, inches for nominal sizes ──

export interface Storey {
  index: number;
  levelId: string;
  label: string;
  z: number;
  ftf: number;
  below: boolean;
  use: LevelUse;
  publicUse: boolean;
}

export interface CheckItem { status: 'PASS' | 'WARN' | 'FAIL'; title: string; detail: string; ref: string; /** The app can put it right. */ fix?: 'shafts' }

export interface PipePick { sizeIn: number; label: string; idMm: number; velocity: number; lossPaPerM: number }

export type PipeService = 'cold' | 'hot' | 'return' | 'drain' | 'garage';
export interface FloorPipe extends PipePick { service: PipeService; shaftId: string; a: Point; b: Point; length: number; flow: number; units: number; slope: number; /** Outlets behind the pipe. */ ends: number; fixtureId?: string }

/** Pipe between plant, shafts and chambers. */
export interface MainPipe { levelId: string; service: 'cold' | 'hot' | 'return' | 'drain' | 'pumped' | 'garage' | 'storm'; a: Point; b: Point; label: string; to?: string; sizeIn?: number }

export interface PumpSet { tag: string; service: string; duty: number; standby: number; flowEach: number; headM: number; motorKw: number; vesselL: number }

export interface RiserSegment extends PipePick { from: number; to: number; length: number; units: number; flow: number; storey: number }
export interface Riser { service: 'cold' | 'hot'; shaftTag: string; segments: RiserSegment[] }

export interface StoreyPressure { storey: number; staticBar: number; residualBar: number; needBar: number; prv: boolean }

export interface HeaterPlant { tag: string; storageL: number; powerKw: number; recoveryLph: number; pump: PumpSet; returnLabel: string }

export interface PressureZone {
  tag: string;
  kind: 'roof-booster' | 'gravity' | 'booster';
  storeys: number[];
  units: number;
  flow: number;
  main: PipePick;
  pumps: PumpSet | null;
  heater: HeaterPlant | null;
  risers: Riser[];
  pressures: StoreyPressure[];
}

export interface Tank { tag: string; volumeM3: number; length: number; width: number; depth: number; compartments: number; overflowIn: number; drainIn: number; material: TankMaterial;
  /** Inside height, wall and height of the tank floor above the room floor, m. */
  height: number; wall: number; base: number;
  /** Round tanks beside each other; 0 = one rectangular tank. */
  round: number }

export interface WaterDesign {
  people: number;
  dailyL: number;
  totalUnits: number;
  peakFlow: number;
  ground: Tank;
  roof: Tank | null;
  transfer: PumpSet | null;
  transferMain: PipePick | null;
  zones: PressureZone[];
  localHeaters: { type: string; litres: number; kw: number; qty: number }[];
}

export interface Stack {
  tag: string;
  kind: 'soil' | 'waste' | 'combined';
  shaftTag: string;
  loads: { storey: number; units: number }[];
  units: number;
  sizeIn: number;
  ventIn: number;
  height: number;
  baseIn: number;
}

export interface SumpPit {
  tag: string;
  kind: 'garage' | 'sewage';
  inflow: number;
  effectiveL: number;
  length: number;
  width: number;
  depth: number;
  inletDepth: number;
  pumps: PumpSet;
  dischargeIn: number;
  dischargeVelocity: number;
  floorZ: number;
}

export interface Interceptor { tag: string; volumeM3: number; length: number; width: number; depth: number; sandTrap: string }

export interface Chamber extends Point {
  tag: string;
  ground: number;
  /** Invert out. */
  invert: number;
  depth: number;
  size: string;
  units: number;
  /** Pipe to the next chamber or the sewer. */
  next: { length: number; sizeIn: number; slope: number; velocity: number; invertEnd: number };
}

export interface DrainageDesign {
  stacks: Stack[];
  totalUnits: number;
  storm: { areaM2: number; flow: number; leaders: number; leaderIn: number; drains: number; horizontalIn: number } | null;
  garage: { areaM2: number; drains: number; flow: number } | null;
  interceptor: Interceptor | null;
  sumps: SumpPit[];
  chambers: Chamber[];
}

/** A pump set or the heaters of a zone, placed in the room. Local axes: u along the row, v from the wall side to the front. */
export interface PlantBlock {
  tag: string;
  kind: 'pumps' | 'heater';
  x: number; y: number; rot: number; w: number; d: number;
  /** Pumps, cylinders and the pressure vessel. */
  items: (Point & { dia: number; vessel?: boolean })[];
  suction: Point;
  out: Point;
  /** False: there is no free place in the room. */
  placed: boolean;
}
export interface PlantLayout {
  kind: PlantKind;
  levelId: string;
  /** The room was drawn by the user. */
  drawn: boolean;
  room: Point[];
  rot: number;
  tank: Tank;
  /** Outer body of the tank. */
  body: { x: number; y: number; rot: number; w: number; d: number };
  blocks: PlantBlock[];
  /** Suction pipes on the floor, from the tank to the sets. */
  suction: { a: Point; b: Point }[];
  /** Size of the common suction header. */
  suctionPipe: PipePick;
  /** Outlet of a gravity zone. */
  outlet: Point;
  problems: string[];
}

export interface RainLeader { id: string; tag: string; drain: Point; at: Point }

export interface CalcRow { item: string; basis: string; value: string }
export interface CalcSection { title: string; rows: CalcRow[] }

export interface PlumbingDesign {
  storeys: Storey[];
  water: WaterDesign;
  drainage: DrainageDesign;
  /** Per level id. */
  floorPipes: Record<string, FloorPipe[]>;
  mains: MainPipe[];
  plant: { ground: PlantLayout | null; roof: PlantLayout | null };
  leaders: RainLeader[];
  checks: CheckItem[];
  calc: CalcSection[];
}
