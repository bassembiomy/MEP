import type { Operation } from '../engine/hourlyLoad';
import type { ChwSettings } from '../engine/chilledWater/chwDesign';
import type { SmokeProject } from '../engine/smoke/smokeControl';
import { create } from 'zustand';
import type { PricingSettings } from '../engine/pricing/estimate';
import { calculateZoneLoad } from '../engine/loadCalc';
import { DEFAULT_PX_PER_FT, FT_PER_M, convertProjectToUnits, convertZoneToUnits, pixelsPerFoot } from '../engine/units';
import { generateSystemCandidates, DEFAULT_OPTIMIZATION_WEIGHTS } from '../engine/systemDesigner';
import {
  OptimizationWeights,
  SystemDesignCandidate,
  DuctLocationCategory,
  AcousticSensitivity,
  DuctSectionCategory,
  DuctAcousticVerification
} from '../engine/types';
import {
  DeploymentPreview,
  WorkspaceSnapshot
} from '../engine/deploymentTypes';
import {
  buildDeploymentManifest,
  executeDeploymentTransaction
} from '../engine/deploymentManager';
import { type HvacLevel, emptyLevel, parseHvacProject, serializeHvacProject } from '../engine/hvacProject/hvacProjectFile';
import { type CadUnit, guessCadUnit, placeUnderlay, rescaleUnderlay } from '../engine/hvacProject/underlay';
import { openProjectFile, saveProjectFile } from '../fire/project/projectFileIO';
import { withReturnAir } from '../engine/hvacEdit/moveParts';
import { completeReturn, withFreeReturns, withReturnDucts } from '../engine/hvacEdit/returnPath';
import { coverRoom } from '../engine/coverageLayout';
import { designAirDistributionForZone } from '../engine/zoneAirDistribution';
import { outdoorUnitsOutside } from '../engine/hvacDrawing/components';

export interface Diffuser {
  id: string;
  x: number;
  y: number;
  cfm: number;
  size: string;
  type?: 'supply' | 'return' | 'exhaust' | 'cassette' | 'high-wall';
  actualNc?: number;
  throwT50Ft?: number;
  deltaPInWg?: number;
}

export interface DuctSegment {
  id: string;
  type: 'trunk' | 'branch' | 'return';
  points: number[];
  widthIn: number;
  heightIn: number;
  cfm: number;
  sizeLabel: string;
  velocityFpm?: number;
  shape?: 'rectangular' | 'round' | 'oval' | 'flex';
  diameterIn?: number;
  areaSqFt?: number;
  sectionCategory?: DuctSectionCategory;
  acousticVerification?: DuctAcousticVerification;
}

export interface DxfEntity {
  type: 'LINE' | 'LWPOLYLINE' | 'POLYLINE' | 'CIRCLE' | 'ARC' | 'TEXT' | 'MTEXT';
  points?: number[];
  x?: number;
  y?: number;
  radius?: number;
  text?: string;
  color?: string;
  layer?: string;
}

export interface BoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface Zone {
  id: string;
  name: string;
  points: number[];
  spaceTypeId: string;
  ceilingHeight: number;
  occupants: number;
  lightingOverride?: number;
  equipmentOverride?: number;
  /** Outside walls by compass side (north is up). Undefined: half of the perimeter is assumed exterior. */
  exteriorSides?: ('north' | 'east' | 'south' | 'west')[];
  /** Glass share of the exterior wall area, 0 to 1. */
  glazingRatio?: number;
  glassShgc?: number;
  roofExposed?: boolean;
  infiltrationAch?: number;
  /** Water closets / urinals of a toilet zone. */
  exhaustFixtures?: number;
  manualCfmOverride?: number;
  manualCoolingOverride?: number;
  systemType?: 'high-wall' | 'cassette' | 'concealed' | 'packaged' | 'vrf' | 'ahu' | 'fcu';
  ductTypeId?: string;
  diffuserTypeId?: string;
  maxVelocityLimitFpm?: number;
  maxSpaceNcLimit?: number;
  ductLocationCategory?: DuctLocationCategory;
  /** Floor standing units (by number) with no space for a return duct: they take the room air through the grille in their own casing. */
  freeReturn?: number[];
  /** Air of floor standing or rooftop units in a room too small for any duct, cfm: they blow straight into the room. */
  freeSupply?: number;
  /** Overrides the project's return air method. */
  returnAir?: ReturnAir;
  targetNc?: number;
  acousticSensitivity?: AcousticSensitivity;
  enhancedAcousticPerformance?: boolean;
  isEquipmentLocked?: boolean;
  isDuctLocked?: boolean;
  /** Reach of a cassette or wall unit to 50 fpm from the maker's data sheet, ft. An assumed value is used without it. */
  unitReachFt?: number;
  isDiffusersLocked?: boolean;
  /** Parts were moved by hand: later changes of the room keep their places. */
  manualLayout?: {
    /** Room airflow and the airflow of each part before the first change of the load. */
    base?: { supplyCfm: number; cfm: Record<string, number> };
  };
  diffusers: Diffuser[];
  ducts: DuctSegment[];
  unitPos?: { x: number; y: number };
  unitPositions?: { x: number; y: number }[];
  outdoorUnitPos?: { x: number; y: number };
  outdoorUnitPositions?: { x: number; y: number }[];
  catalogQty?: number;
  catalogModel?: string;
  catalogEsp?: string;
}

export interface DxfLayerInfo {
  name: string;
  color?: string;
  visible: boolean;
  count: number;
}

export interface AnnotationVisibility {
  grid: boolean;
  diffusers: boolean;
  diffuserCfm: boolean;
  diffuserTags: boolean;
  throwRings: boolean;
  ducts: boolean;
  ductCfm: boolean;
  ductSizeBadges: boolean;
  ductCenterlines: boolean;
  indoorUnits: boolean;
  outdoorUnits: boolean;
  refrigerantPiping: boolean;
  leaderCallout: boolean;
  zoneLabels: boolean;
  dxfText: boolean;
}

export const DEFAULT_ANNOTATION_VISIBILITY: AnnotationVisibility = {
  grid: true,
  diffusers: true,
  diffuserCfm: true,
  diffuserTags: true,
  throwRings: true,
  ducts: true,
  ductCfm: true,
  ductSizeBadges: true,
  ductCenterlines: true,
  indoorUnits: true,
  outdoorUnits: true,
  refrigerantPiping: true,
  leaderCallout: true,
  zoneLabels: true,
  dxfText: true,
};

/** 'ducted': return ducts to every return grille; 'plenum': a collar at the unit, air comes through the ceiling void. */
export type ReturnAir = 'ducted' | 'plenum';

export interface ProjectMetadata {
  name: string;
  /** Title block fields. */
  number?: string;
  designer?: string;
  location: string;
  scale: number;
  equipmentScale?: number; // Visual equipment symbol scale multiplier (0.5x to 5.0x)
  units: 'imperial' | 'metric';
  outdoorDb: number;
  indoorDb: number;
  /** Outdoor design wet bulb, project units. */
  outdoorWb?: number;
  /** Indoor relative humidity, %. */
  indoorRh?: number;
  /** Degrees north; default 30 (Cairo). */
  latitude?: number;
  /** Metres above sea level; 0 when absent. */
  altitude?: number;
  /** Garage ventilation and stair pressurization. */
  smoke?: SmokeProject;
  /** Hours of use, for the building peak; 8 to 18 when absent. */
  operation?: Operation;
  /** Chilled water plant; the defaults apply when absent. */
  chilledWater?: Partial<ChwSettings>;
  /** Construction for the cooling load, project units (W/m²·K and K, or Btu/h·ft²·°F and °F). */
  building?: { uWall?: number; uRoof?: number; uGlass?: number; dailyRange?: number; mass?: 'light' | 'medium' | 'heavy'; finish?: 'dark' | 'light' };
  /** How return air comes back to ducted units; ducted when absent. */
  returnAir?: ReturnAir;
  /** Condensate riser, canvas units; automatic when absent. */
  condensateRiser?: { x: number; y: number };
  /** Prices and percentages of the cost estimate. */
  pricing?: PricingSettings;
}

interface ProjectState {
  project: ProjectMetadata;
  /** Levels, lowest first. The active level lives in zones, dxf... and underlay; read the whole building with allLevels(). */
  levels: HvacLevel[];
  activeLevelId: string;
  underlay: HvacLevel['underlay'];
  filePath: string | null;
  dirty: boolean;
  fileError: string | null;
  zones: Zone[];
  selectedZoneId: string | null;
  drawMode: 'select' | 'polyline' | 'pan';
  tempPoints: number[];
  dxfEntities: DxfEntity[];
  dxfBoundingBox: BoundingBox | null;
  dxfLayers: Record<string, DxfLayerInfo>;
  annotationVisibility: AnnotationVisibility;
  loadedCatalogs: {
    decorative: { highWall: any[]; cassette: any[] } | null;
    ducted: any[] | null;
    errors?: string[];
  } | null;
  selectedSystemTypes: string[];
  optimizationWeights: OptimizationWeights;
  activeTab: 'comparison' | 'optimizer' | 'static-pressure' | 'schedule' | 'air-distribution' | 'drawings' | 'rooms' | 'cost' | 'smoke' | 'chilled-water' | 'review';
  activePreview: DeploymentPreview | null;
  undoStack: WorkspaceSnapshot[];
  redoStack: WorkspaceSnapshot[];
  
  // Actions
  setProject: (meta: Partial<ProjectMetadata>) => void;
  /** Change unit system: project values, scale and every zone's typed values are converted. */
  setUnits: (units: 'imperial' | 'metric') => void;
  /** Return air of all ducted rooms of the building; rooms with a manual layout keep theirs. */
  setReturnAir: (mode: ReturnAir) => void;
  /** Draws the return air of rooms that lack it; everything else stays. */
  completeReturns: () => void;
  setDrawMode: (mode: 'select' | 'polyline' | 'pan') => void;
  addZone: (points: number[]) => void;
  /** Rooms read from the floor plan, each with a first design. */
  addFoundRooms: (rooms: { points: number[]; name: string; spaceTypeId: string }[]) => void;
  updateZone: (id: string, updates: Partial<Zone>) => void;
  deleteZone: (id: string) => void;
  selectZone: (id: string | null) => void;
  addTempPoint: (x: number, y: number) => void;
  clearTempPoints: () => void;
  setDxfData: (entities: DxfEntity[], bbox: BoundingBox) => void;
  /** Put a parsed CAD file under the active level at its real size. */
  importUnderlay: (parsed: { entities: DxfEntity[]; blocks?: DxfEntity[]; bbox: BoundingBox; insUnits: number | null }, fileName: string) => void;
  setUnderlayUnit: (unit: CadUnit) => void;
  setActiveLevel: (id: string) => void;
  addLevel: () => void;
  /** Copy the active level, rooms and floor plan included, to a new level above. */
  copyLevel: () => void;
  updateLevel: (id: string, updates: { name?: string; elevation?: number }) => void;
  deleteLevel: (id: string) => void;
  /** New empty level at an elevation; returns its id. The open level stays open. */
  insertLevel: (name: string, elevation: number) => string;
  setLevelPlan: (id: string, plan: Pick<HvacLevel, 'dxfEntities' | 'dxfBoundingBox' | 'underlay'>) => void;
  /** Design the air system of rooms of the active level again; locked rooms stay. Returns the rooms that failed. */
  designRooms: (ids: string[]) => string[];
  newProject: () => void;
  saveProject: (saveAs?: boolean) => Promise<void>;
  openProject: () => Promise<void>;
  /** Open the text of a project file. Throws when it cannot be read. */
  loadJson: (json: string, path: string | null) => void;
  clearDxfData: () => void;
  setDxfLayerVisibility: (layerName: string, visible: boolean) => void;
  toggleAllDxfLayers: (visible: boolean) => void;
  setAnnotationVisibility: (key: keyof AnnotationVisibility, visible: boolean) => void;
  toggleAllAnnotations: (visible: boolean) => void;
  loadDemoSystems: () => void;
  setLoadedCatalogs: (catalogs: { decorative: { highWall: any[]; cassette: any[] } | null; ducted: any[] | null; errors?: string[] } | null) => void;
  setSelectedSystemTypes: (types: string[]) => void;
  setOptimizationWeights: (weights: Partial<OptimizationWeights>) => void;
  setActiveTab: (tab: 'comparison' | 'optimizer' | 'static-pressure' | 'schedule' | 'air-distribution' | 'drawings' | 'rooms' | 'cost' | 'smoke' | 'chilled-water' | 'review') => void;
  setPreview: (preview: DeploymentPreview | null) => void;
  applyCandidateTransaction: (candidate: SystemDesignCandidate) => { success: boolean; error?: string };
  /** Undo step back to `zones`, the rooms before a change that is already made. */
  recordUndo: (zones: Zone[], description: string) => void;
  /** Drops an unfinished change. */
  restoreZones: (zones: Zone[]) => void;
  undo: () => void;
  redo: () => void;
}

let lastId = 0;
/** Unique also when several are made in the same millisecond, and after a file has been opened. */
const newId = (prefix: string): string => `${prefix}-${(lastId = Math.max(Date.now(), lastId + 1))}`;

type LevelData = Pick<ProjectState, 'zones' | 'dxfEntities' | 'dxfBoundingBox' | 'dxfLayers' | 'underlay'>;
const levelData = (s: LevelData): LevelData => ({ zones: s.zones, dxfEntities: s.dxfEntities, dxfBoundingBox: s.dxfBoundingBox, dxfLayers: s.dxfLayers, underlay: s.underlay });

/** Every level with its current content. */
export const allLevels = (s: Pick<ProjectState, 'levels' | 'activeLevelId'> & LevelData): HvacLevel[] => s.levels.map((l) => (l.id === s.activeLevelId ? { ...l, ...levelData(s) } : l));

const byElevation = (levels: HvacLevel[]): HvacLevel[] => [...levels].sort((a, b) => a.elevation - b.elevation);
/** State after opening another level: selection, preview and undo belong to the level that was left. */
const enter = (levels: HvacLevel[], id: string): Partial<ProjectState> => ({
  levels,
  activeLevelId: id,
  ...levelData(levels.find((l) => l.id === id)!),
  selectedZoneId: null,
  tempPoints: [],
  drawMode: 'select',
  activePreview: null,
  undoStack: [],
  redoStack: []
});
const GROUND = emptyLevel('level-ground', 'Ground Floor', 0);

/** Same outside plan, new system: what a room keeps when its air system is cleared. */
export const withoutDesign = (z: Zone): Zone => ({ ...z, manualLayout: undefined, freeReturn: undefined, freeSupply: undefined, diffusers: [], ducts: [], unitPos: undefined, unitPositions: undefined, outdoorUnitPos: undefined, outdoorUnitPositions: undefined, catalogModel: undefined, catalogQty: undefined, catalogEsp: undefined });

/** The project with one more room and its first design. */
function withZone(state: ProjectState, from: { points: number[]; name?: string; spaceTypeId?: string }): Pick<ProjectState, 'zones' | 'selectedZoneId'> {
  const id = newId('zone');

  const draftZone: Zone = {
    id,
    name: from.name ?? `Zone ${state.zones.length + 1}`,
    points: from.points,
    spaceTypeId: from.spaceTypeId ?? 'office',
    ceilingHeight: state.project.units === 'metric' ? 3 : 10,
    occupants: 0, // 0 = from the space type's density
    systemType: 'concealed',
    diffusers: [],
    ducts: [],
    maxVelocityLimitFpm: 1200,
    maxSpaceNcLimit: 32
  };

  const load = calculateZoneLoad(draftZone, state.project);
  const recommendations = generateSystemCandidates(
    load.totalLoad,
    load.sensibleLoad,
    load.supplyCfm,
    draftZone.spaceTypeId,
    load.area,
    state.project.units === 'imperial',
    state.optimizationWeights,
    state.selectedSystemTypes,
    state.loadedCatalogs,
    [],
    [],
    pixelsPerFoot(state.project)
  );

  const bestCandidate = recommendations.candidates[0];
  let newZone = draftZone;

  if (bestCandidate) {
    const manifest = buildDeploymentManifest(
      bestCandidate,
      draftZone,
      state.zones,
      state.project,
      state.dxfEntities,
      state.dxfBoundingBox
    );
    const txResult = executeDeploymentTransaction(manifest, [draftZone]);
    newZone = txResult.updatedZones[0];
  }

  return {
    zones: [...state.zones, newZone],
    selectedZoneId: id
  };
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  project: {
    name: 'Cairo Commercial Office',
    location: 'Cairo, Egypt',
    scale: DEFAULT_PX_PER_FT * FT_PER_M,
    equipmentScale: 1.5,
    units: 'metric',
    outdoorDb: 35,
    indoorDb: 24,
  },
  levels: [GROUND],
  activeLevelId: GROUND.id,
  underlay: null,
  filePath: null,
  dirty: false,
  fileError: null,
  zones: [],
  selectedZoneId: null,
  drawMode: 'select',
  tempPoints: [],
  dxfEntities: [],
  dxfBoundingBox: null,
  dxfLayers: {},
  annotationVisibility: DEFAULT_ANNOTATION_VISIBILITY,
  loadedCatalogs: null,
  selectedSystemTypes: ['concealed', 'cassette', 'high-wall', 'vrf', 'packaged', 'ahu'],
  optimizationWeights: DEFAULT_OPTIMIZATION_WEIGHTS,
  activeTab: 'rooms',
  activePreview: null,
  undoStack: [],
  redoStack: [],

  setProject: (meta) => set((state) => ({ project: { ...state.project, ...meta } })),
  
  setUnits: (units) => set((state) => state.project.units === units ? {} : {
    project: { ...state.project, ...convertProjectToUnits(state.project, units) },
    zones: state.zones.map((z) => convertZoneToUnits(z, units)),
    levels: state.levels.map((l) => (l.id === state.activeLevelId ? l : { ...l, zones: l.zones.map((z) => convertZoneToUnits(z, units)) }))
  }),

  setReturnAir: (returnAir) => set((state) => {
    const project = { ...state.project, returnAir };
    const zones = (list: Zone[]): Zone[] => list.map((z) => (z.manualLayout ? z : withFreeReturns(withReturnDucts(withReturnAir(z, project, returnAir), project), project)));
    return { project, zones: zones(state.zones), levels: state.levels.map((l) => (l.id === state.activeLevelId ? l : { ...l, zones: zones(l.zones) })), undoStack: [], redoStack: [] };
  }),

  completeReturns: () => {
    const before = get().zones;
    set((state) => {
      const all = (list: Zone[]): Zone[] => list.map((z) => completeReturn(z, state.project));
      return { zones: all(state.zones), levels: state.levels.map((l) => (l.id === state.activeLevelId ? l : { ...l, zones: all(l.zones) })) };
    });
    get().recordUndo(before, 'Return air');
  },

  setDrawMode: (mode) => set({ drawMode: mode, tempPoints: [] }),
  
  addZone: (points) => set((state) => withZone(state, { points })),

  addFoundRooms: (rooms) => set((state) => {
    let next = state;
    for (const r of rooms) next = { ...next, ...withZone(next, r) };
    const old = new Set(state.zones.map((z) => z.id));
    const added = new Set(next.zones.filter((z) => !old.has(z.id)).map((z) => z.id));
    return { zones: outdoorUnitsOutside(next.zones, added, state.project), selectedZoneId: next.selectedZoneId };
  }),

  updateZone: (id, updates) => set((state) => ({
    zones: state.zones.map((z) => (z.id === id ? { ...z, ...updates } : z))
  })),
  
  deleteZone: (id) => set((state) => ({
    zones: state.zones.filter((z) => z.id !== id),
    selectedZoneId: state.selectedZoneId === id ? null : state.selectedZoneId,
    activePreview: null
  })),
  
  selectZone: (id) => set({ selectedZoneId: id, activePreview: null }),
  
  addTempPoint: (x, y) => set((state) => {
    const len = state.tempPoints.length;
    if (len >= 2 && state.tempPoints[len - 2] === x && state.tempPoints[len - 1] === y) {
      return {};
    }
    return { tempPoints: [...state.tempPoints, x, y] };
  }),
  
  clearTempPoints: () => set({ tempPoints: [] }),
  
  setDxfData: (entities, bbox) => {
    const layers: Record<string, DxfLayerInfo> = {};
    const autoColors = ['#94a3b8', '#38bdf8', '#34d399', '#fbbf24', '#f87171', '#c084fc', '#f472b6', '#a78bfa', '#4ade80'];
    let colorIdx = 0;

    for (const ent of entities) {
      const layerName = ent.layer || '0';
      if (!layers[layerName]) {
        layers[layerName] = {
          name: layerName,
          color: ent.color || autoColors[colorIdx % autoColors.length],
          visible: true,
          count: 0
        };
        colorIdx++;
      }
      layers[layerName].count++;
    }

    set({ dxfEntities: entities, dxfBoundingBox: bbox, dxfLayers: layers });
  },

  importUnderlay: (parsed, fileName) => {
    if (parsed.entities.length === 0) throw new Error('The file has no lines to show.');
    const { unit, sure } = guessCadUnit(parsed.insUnits, parsed.bbox);
    const pxPerMetre = pixelsPerFoot(get().project) * FT_PER_M;
    const placed = placeUnderlay(parsed.entities, parsed.bbox, unit, pxPerMetre);
    get().setDxfData(placed.entities, placed.bbox);
    set({ underlay: { fileName, unit, sure, blocks: parsed.blocks && placeUnderlay(parsed.blocks, parsed.bbox, unit, pxPerMetre).entities } });
  },

  setUnderlayUnit: (unit) => {
    const { underlay, dxfEntities, dxfBoundingBox } = get();
    if (!underlay || !dxfBoundingBox) return;
    const r = rescaleUnderlay(dxfEntities, dxfBoundingBox, underlay.unit, unit);
    set({ dxfEntities: r.entities, dxfBoundingBox: r.bbox, underlay: { ...underlay, unit, sure: true, blocks: underlay.blocks && rescaleUnderlay(underlay.blocks, dxfBoundingBox, underlay.unit, unit).entities } });
  },

  setActiveLevel: (id) => set((state) => (id === state.activeLevelId || !state.levels.some((l) => l.id === id) ? {} : enter(allLevels(state), id))),

  addLevel: () => set((state) => {
    const levels = allLevels(state);
    const top = levels[levels.length - 1];
    const next = emptyLevel(newId('level'), `Level ${levels.length}`, Math.round((top.elevation + 3.5) * 100) / 100);
    return enter([...levels, next], next.id);
  }),

  copyLevel: () => set((state) => {
    const levels = allLevels(state);
    const from = levels.find((l) => l.id === state.activeLevelId)!;
    const top = levels[levels.length - 1];
    const next: HvacLevel = { ...structuredClone(from), id: newId('level'), name: `Level ${levels.length}`, elevation: Math.round((top.elevation + 3.5) * 100) / 100 };
    next.zones = next.zones.map((z) => ({ ...z, id: newId('zone') }));
    return enter([...levels, next], next.id);
  }),

  updateLevel: (id, updates) => set((state) => ({ levels: byElevation(state.levels.map((l) => (l.id === id ? { ...l, ...updates } : l))) })),

  insertLevel: (name, elevation) => {
    const next = emptyLevel(newId('level'), name, Math.round(elevation * 1000) / 1000);
    set((state) => ({ levels: byElevation([...allLevels(state), next]) }));
    return next.id;
  },

  setLevelPlan: (id, plan) => {
    const dxfLayers: Record<string, DxfLayerInfo> = {};
    for (const e of plan.dxfEntities) { const name = e.layer || '0'; (dxfLayers[name] ??= { name, visible: true, count: 0 }).count++; }
    set((state) => (id === state.activeLevelId ? { ...plan, dxfLayers } : { levels: state.levels.map((l) => (l.id === id ? { ...l, ...plan, dxfLayers } : l)) }));
  },

  deleteLevel: (id) => set((state) => {
    const levels = allLevels(state);
    if (levels.length < 2) return {};
    const rest = levels.filter((l) => l.id !== id);
    return id === state.activeLevelId ? enter(rest, rest[Math.max(0, levels.findIndex((l) => l.id === id) - 1)].id) : { levels: rest };
  }),

  designRooms: (ids) => {
    const state = get();
    const failed: string[] = [];
    const designed = state.zones.map((z) => {
      if (!ids.includes(z.id) || z.isEquipmentLocked || z.isDuctLocked || z.isDiffusersLocked) return z;
      try {
        const type = z.systemType ?? 'concealed';
        if (type !== 'cassette' && type !== 'high-wall') return coverRoom({ ...z, manualLayout: undefined, ...designAirDistributionForZone(z, state.project).payload }, state.project);
        const load = calculateZoneLoad(z, state.project);
        const best = generateSystemCandidates(load.totalLoad, load.sensibleLoad, load.supplyCfm, z.spaceTypeId, load.area, state.project.units === 'imperial', state.optimizationWeights, [type], state.loadedCatalogs, [], [], pixelsPerFoot(state.project)).candidates[0];
        if (!best) throw new Error('no unit');
        const manifest = buildDeploymentManifest(best, withoutDesign(z), state.zones, state.project, state.dxfEntities, state.dxfBoundingBox, true);
        const tx = executeDeploymentTransaction(manifest, [withoutDesign(z)]);
        if (!tx.success) throw new Error(tx.errorDiagnostic?.message);
        return tx.updatedZones[0];
      } catch {
        failed.push(z.name);
        return z;
      }
    });
    const zones = outdoorUnitsOutside(designed, new Set(ids.filter((id) => { const z = designed.find((q) => q.id === id); return z && !z.isEquipmentLocked && !z.isDuctLocked && !z.isDiffusersLocked; })), state.project);
    const snapshot: WorkspaceSnapshot = { snapshotId: newId('snap'), timestamp: Date.now(), zones: structuredClone(state.zones), selectedZoneId: state.selectedZoneId, project: { ...state.project }, description: 'Designed rooms' };
    set({ zones, undoStack: [...state.undoStack, snapshot], redoStack: [], activePreview: null });
    return failed;
  },

  newProject: () => {
    set((state) => ({ ...enter([emptyLevel(newId('level'), 'Ground Floor', 0)], `level-${lastId}`), project: { ...state.project, name: 'New Project', number: '', designer: '', location: '', outdoorWb: undefined, indoorRh: undefined, latitude: undefined, building: undefined }, filePath: null, fileError: null }));
    set({ dirty: false });
  },

  saveProject: async (saveAs) => {
    const state = get();
    try {
      const json = serializeHvacProject({ project: state.project, levels: allLevels(state), activeLevelId: state.activeLevelId });
      const res = await saveProjectFile(json, state.project.name || 'hvac-project', saveAs ? null : state.filePath, 'hvac');
      if (res.ok) {
        // an edit made while the file was being written is still unsaved
        const now = get();
        const same = now.project === state.project && now.zones === state.zones && now.levels === state.levels && now.dxfEntities === state.dxfEntities && now.underlay === state.underlay && now.activeLevelId === state.activeLevelId;
        set({ filePath: res.path ?? state.filePath, dirty: !same, fileError: null });
      } else if (res.error !== 'cancelled') set({ fileError: `Could not save the project: ${res.error ?? 'unknown error'}` });
    } catch (e) {
      set({ fileError: `Could not save the project: ${e instanceof Error ? e.message : String(e)}` });
    }
  },

  loadJson: (json, path) => {
    const file = parseHvacProject(json);
    set({ ...enter(byElevation(file.levels), file.activeLevelId), project: file.project, filePath: path, fileError: null });
    set({ dirty: false });
  },

  openProject: async () => {
    try {
      const res = await openProjectFile('hvac');
      if (!res.ok) {
        if (res.error !== 'cancelled') set({ fileError: `Could not open the project: ${res.error ?? 'unknown error'}` });
        return;
      }
      get().loadJson(res.json ?? '', res.path ?? null);
    } catch (e) {
      set({ fileError: e instanceof Error ? e.message : String(e) });
    }
  },

  clearDxfData: () => set({ dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }),

  setDxfLayerVisibility: (layerName, visible) => set((state) => ({
    dxfLayers: {
      ...state.dxfLayers,
      [layerName]: {
        ...state.dxfLayers[layerName],
        visible
      }
    }
  })),

  toggleAllDxfLayers: (visible) => set((state) => {
    const updated: Record<string, DxfLayerInfo> = {};
    for (const [name, info] of Object.entries(state.dxfLayers)) {
      updated[name] = { ...info, visible };
    }
    return { dxfLayers: updated };
  }),

  setAnnotationVisibility: (key, visible) => set((state) => ({
    annotationVisibility: {
      ...state.annotationVisibility,
      [key]: visible
    }
  })),

  toggleAllAnnotations: (visible) => set((state) => {
    const updated = { ...state.annotationVisibility };
    for (const key of Object.keys(updated) as (keyof AnnotationVisibility)[]) {
      updated[key] = visible;
    }
    return { annotationVisibility: updated };
  }),

  loadDemoSystems: () => set((state) => {
    const zone1Points = [60, 60, 240, 60, 240, 180, 60, 180];
    const zone2Points = [360, 60, 540, 60, 540, 180, 360, 180];
    const zone3Points = [60, 270, 240, 270, 240, 390, 60, 390];
    const zone4Points = [360, 270, 540, 270, 540, 390, 360, 390];

    const z1Id = `zone-demo-concealed`;
    const z2Id = `zone-demo-highwall`;
    const z3Id = `zone-demo-packaged`;
    const z4Id = `zone-demo-cassette`;

    const demoZones: Zone[] = [
      {
        id: z1Id,
        name: "Concealed Ducted Split",
        points: zone1Points,
        spaceTypeId: 'office',
        ceilingHeight: 9,
        occupants: 3,
        systemType: 'concealed',
        diffusers: [],
        ducts: []
      },
      {
        id: z2Id,
        name: "High Wall DX Split",
        points: zone2Points,
        spaceTypeId: 'office',
        ceilingHeight: 9,
        occupants: 2,
        systemType: 'high-wall',
        unitPos: { x: 536, y: 120 },
        outdoorUnitPos: { x: 580, y: 120 },
        diffusers: [],
        ducts: [],
        catalogQty: 1,
        catalogModel: 'Optimax 24K'
      },
      {
        id: z3Id,
        name: "Packaged Rooftop Unit",
        points: zone3Points,
        spaceTypeId: 'conference',
        ceilingHeight: 10,
        occupants: 8,
        systemType: 'packaged',
        diffusers: [],
        ducts: []
      },
      {
        id: z4Id,
        name: "Cassette Split System",
        points: zone4Points,
        spaceTypeId: 'lobby',
        ceilingHeight: 10,
        occupants: 4,
        systemType: 'cassette',
        unitPos: undefined,
        outdoorUnitPos: { x: 580, y: 330 },
        diffusers: [
          { id: 'dif-z4-1', x: 450, y: 330, cfm: 600, size: '36K', actualNc: 28, throwT50Ft: 14, deltaPInWg: 0.04 }
        ],
        ducts: [],
        catalogQty: 1,
        catalogModel: '40KMC036'
      }
    ];

    // the ducted systems come from the design engine, like a room the user designs
    const inUnits = state.project.units === 'metric' ? demoZones.map((z) => convertZoneToUnits(z, 'metric')) : demoZones;
    return {
      zones: inUnits.map((z) => (z.id === z1Id || z.id === z3Id ? coverRoom({ ...z, ...designAirDistributionForZone(z, state.project).payload }, state.project) : z)),
      selectedZoneId: z1Id,
      drawMode: 'select',
      activePreview: null
    };
  }),

  setLoadedCatalogs: (catalogs) => set({ loadedCatalogs: catalogs }),
  setSelectedSystemTypes: (types) => set({ selectedSystemTypes: types }),
  setOptimizationWeights: (weights) => set((state) => ({
    optimizationWeights: { ...state.optimizationWeights, ...weights }
  })),
  setActiveTab: (tab) => set({ activeTab: tab }),
  setPreview: (preview) => set({ activePreview: preview }),

  applyCandidateTransaction: (candidate) => {
    const state = get();
    const targetZone = state.zones.find((z) => z.id === state.selectedZoneId) || state.zones[0];

    if (!targetZone) {
      return { success: false, error: 'No active zone selected for deployment.' };
    }

    // 1. Build deployment manifest
    const manifest = buildDeploymentManifest(
      candidate,
      targetZone,
      state.zones,
      state.project,
      state.dxfEntities,
      state.dxfBoundingBox
    );

    if (!manifest.isEligibleToApply) {
      const blocking = manifest.diagnostics.find((d) => d.severity === 'error');
      return {
        success: false,
        error: blocking?.message || 'Deployment validation failed hard constraints.'
      };
    }

    // 2. Save snapshot for Undo
    const snapshot: WorkspaceSnapshot = {
      snapshotId: `snap-${Date.now()}`,
      timestamp: Date.now(),
      zones: JSON.parse(JSON.stringify(state.zones)),
      selectedZoneId: state.selectedZoneId,
      project: { ...state.project },
      description: `Applied ${candidate.equipment.model} to ${targetZone.name}`
    };

    // 3. Execute atomic transaction
    const { updatedZones, success, errorDiagnostic } = executeDeploymentTransaction(manifest, state.zones);

    if (!success) {
      return {
        success: false,
        error: errorDiagnostic?.message || 'Transaction execution failed and was rolled back.'
      };
    }

    set({
      zones: outdoorUnitsOutside(updatedZones, new Set([targetZone.id]), state.project),
      undoStack: [...state.undoStack, snapshot],
      redoStack: [],
      activePreview: null
    });

    return { success: true };
  },

  recordUndo: (zones, description) => set((state) => ({
    undoStack: [...state.undoStack.slice(-99), { snapshotId: newId('snap'), timestamp: Date.now(), zones, selectedZoneId: state.selectedZoneId, project: { ...state.project }, description }],
    redoStack: []
  })),
  restoreZones: (zones) => set({ zones }),

  undo: () => {
    const state = get();
    if (state.undoStack.length === 0) return;

    const previousSnapshot = state.undoStack[state.undoStack.length - 1];
    const newUndoStack = state.undoStack.slice(0, -1);

    const currentSnapshot: WorkspaceSnapshot = {
      snapshotId: `snap-redo-${Date.now()}`,
      timestamp: Date.now(),
      zones: JSON.parse(JSON.stringify(state.zones)),
      selectedZoneId: state.selectedZoneId,
      project: { ...state.project },
      description: 'Current State'
    };

    set({
      zones: previousSnapshot.zones,
      selectedZoneId: previousSnapshot.selectedZoneId,
      project: previousSnapshot.project,
      undoStack: newUndoStack,
      redoStack: [...state.redoStack, currentSnapshot],
      activePreview: null
    });
  },

  redo: () => {
    const state = get();
    if (state.redoStack.length === 0) return;

    const nextSnapshot = state.redoStack[state.redoStack.length - 1];
    const newRedoStack = state.redoStack.slice(0, -1);

    const currentSnapshot: WorkspaceSnapshot = {
      snapshotId: `snap-undo-${Date.now()}`,
      timestamp: Date.now(),
      zones: JSON.parse(JSON.stringify(state.zones)),
      selectedZoneId: state.selectedZoneId,
      project: { ...state.project },
      description: 'Current State'
    };

    set({
      zones: nextSnapshot.zones,
      selectedZoneId: nextSnapshot.selectedZoneId,
      project: nextSnapshot.project,
      undoStack: [...state.undoStack, currentSnapshot],
      redoStack: newRedoStack,
      activePreview: null
    });
  }
}));

// Unsaved changes: anything that goes into the project file
useProjectStore.subscribe((s, p) => {
  if (!s.dirty && s.dirty === p.dirty && (s.project !== p.project || s.zones !== p.zones || s.levels !== p.levels || s.dxfEntities !== p.dxfEntities || s.dxfLayers !== p.dxfLayers)) useProjectStore.setState({ dirty: true });
});
