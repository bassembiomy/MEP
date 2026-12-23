/**
 * Fire project tree model — pure, immutable operations over the FireProject contract
 * (fireProjectTypes.ts): levels, typical ranges, drawings & scale, rooms, stair areas, systems and the
 * Floor finished / Project finished checkpoints. Every refused operation throws FireProjectError.
 */
import { SIMPLE_FIRE_INPUT } from '../defaults';
import type {
  DrawingAlignment,
  EquipmentOverride,
  FinishIssue,
  FireProject,
  FireSystem,
  FireSystemKind,
  FloorFinishedHook,
  Id,
  Level,
  LevelDrawing,
  LevelExtinguisher,
  NewFireSystem,
  ProjectFinishIssue,
  ProjectFinishedHook,
  ProtectionKind,
  PumpRoomNode,
  RectPlacement,
  ResolvedLevel,
  Room,
  RoutingSettings,
  StairArea,
  TankNode
} from './fireProjectTypes';
import type { HazardClass } from '../fpTypes';
import type { AgentOverrides } from '../agent/agentTypes';
import { calibrationMetresPerUnit, findLabelInside, insUnitsToMetres, polygonsOverlap } from './levelGeometry';
import { alignInverse, alignMap, boundingRect, flatToPts, normalizeCcw, ptsToFlat, rectToPts, resolveEdge } from './pumpRoomGeometry';
import { checkRoomHeads, headRulesFor, layoutRoomHeads } from '../floor/sprinklerLayout';
import { riserInStair } from '../floor/riserPlacement';
import { defaultExtinguisherUnitId, levelExtinguishers, normaliseExtinguishers, snapExtinguisherToWall } from '../floor/extinguisherLayout';
import { FE_CATALOG } from '../standards/nfpa10';
import type { SprinklerHead } from '../floor/floorTypes';
import { CUSTOM_ROOM_TYPE_ID, findRoomType, matchRoomTypeByLabel } from './roomTypes';

type P = FireProject;

export class FireProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FireProjectError';
    Object.setPrototypeOf(this, FireProjectError.prototype);
  }
}

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

let idCounter = 0;
function newId(): Id {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  idCounter += 1;
  return `id-${idCounter}-${Math.random().toString(36).slice(2, 10)}`;
}

function sortLevels(levels: Level[]): Level[] {
  return [...levels].sort((a, b) => a.elevationM - b.elevationM);
}

function findLevel(p: P, levelId: Id): Level {
  const l = p.levels.find((x) => x.id === levelId);
  if (!l) throw new FireProjectError(`Unknown level "${levelId}".`);
  return l;
}

function ownerOf(p: P, l: Level): Level {
  return l.typicalOf ? (p.levels.find((x) => x.id === l.typicalOf) ?? l) : l;
}

/** Edit guard: unknown level → covered (typical) → finished. Returns the level. */
function guardEdit(p: P, levelId: Id): Level {
  const l = findLevel(p, levelId);
  if (l.typicalOf !== null) {
    throw new FireProjectError(`Level "${l.name}" is covered by a typical floor and is read-only; edit its typical owner instead.`);
  }
  if (l.status === 'finished') {
    throw new FireProjectError(`Level "${l.name}" is finished; untick Floor finished to edit it.`);
  }
  return l;
}

function mapLevel(p: P, levelId: Id, fn: (l: Level) => Level): P {
  return { ...p, levels: p.levels.map((l) => (l.id === levelId ? fn(l) : l)) };
}

function emptyContent(): Pick<Level, 'drawing' | 'rooms' | 'stairAreas' | 'systems' | 'noGoAreas'> {
  return { drawing: null, rooms: [], stairAreas: [], systems: [], noGoAreas: [] };
}

function validateRoofRules(levels: Level[]): void {
  const roofs = levels.filter((l) => l.isRoof);
  if (roofs.length > 1) throw new FireProjectError('A project can only have one roof level.');
  if (roofs.length === 1) {
    const roof = roofs[0];
    const bad = levels.find((l) => !l.isRoof && l.elevationM >= roof.elevationM);
    if (bad) {
      throw new FireProjectError(`Level "${bad.name}" must be below the roof level "${roof.name}" (elevation ${roof.elevationM} m).`);
    }
  }
}

export function systemKindForProtection(p: ProtectionKind): FireSystemKind | null {
  switch (p) {
    case 'sprinkler':
      return 'sprinkler';
    case 'clean-agent-fm200':
      return 'fm200';
    case 'co2':
      return 'co2';
    default:
      return null;
  }
}

function pickSystemId(systems: FireSystem[], protection: ProtectionKind): Id | null {
  const kind = systemKindForProtection(protection);
  if (!kind) return null;
  return systems.find((s) => s.kind === kind)?.id ?? null;
}

// ---------------------------------------------------------------------------------------------
// project & levels
// ---------------------------------------------------------------------------------------------

/** Routing defaults (sub-project 7): no obstacle layers, 0.15 m clearance around every obstacle. */
export function defaultRoutingSettings(): RoutingSettings {
  return { obstacleLayers: [], clearanceM: 0.15 };
}

function emptyPumpRoom(): PumpRoomNode {
  return {
    levelId: null,
    rect: null,
    clearHeightM: null,
    tankWall: 'auto',
    mirror: false,
    systems: [],
    drawing: null,
    alignment: null,
    roomPolygon: null,
    tankWallEdge: 'auto',
    layoutPose: null,
    overrides: {}
  };
}

export function createFireProject(info?: Partial<P['info']>): P {
  return {
    schemaVersion: 1,
    info: { name: 'New fire project', number: '', designer: '', units: 'SI', ...(info ?? {}) },
    building: {
      occupancy: 'Business',
      heightM: 0,
      highRise: false,
      sprinklered: true,
      roofSlopeLessThan4in12: true,
      fireDeptAccessElevationM: 0
    },
    settings: structuredClone(SIMPLE_FIRE_INPUT),
    pumpRoom: emptyPumpRoom(),
    tank: null,
    levels: [],
    status: 'open',
    generated: { riser: null, stale: false },
    routing: defaultRoutingSettings(),
    fdc: null
  };
}

export function addLevel(
  p: P,
  spec: { name: string; elevationM: number; floorToFloorM?: number; isRoof?: boolean }
): { project: P; id: Id } {
  const isRoof = spec.isRoof ?? false;
  const level: Level = {
    id: newId(),
    name: spec.name,
    elevationM: spec.elevationM,
    floorToFloorM: spec.floorToFloorM ?? (isRoof ? 0 : 3.5),
    isRoof,
    typicalOf: null,
    ...emptyContent(),
    riser: null,
    status: 'draft',
    generated: { floorPiping: null, agents: null, stale: false },
    noGoAreas: []
  };
  const levels = sortLevels([...p.levels, level]);
  validateRoofRules(levels);
  return { project: { ...p, levels }, id: level.id };
}

export function updateLevel(
  p: P,
  levelId: Id,
  patch: Partial<Pick<Level, 'name' | 'elevationM' | 'floorToFloorM' | 'isRoof'>>
): P {
  const defined = Object.entries(patch).filter(([, v]) => v !== undefined);
  const onlyName = defined.length > 0 && defined.every(([k]) => k === 'name');
  if (onlyName) findLevel(p, levelId);
  else guardEdit(p, levelId);
  const clean: Partial<Level> = Object.fromEntries(defined);
  const levels = sortLevels(p.levels.map((l) => (l.id === levelId ? { ...l, ...clean } : l)));
  validateRoofRules(levels);
  return { ...p, levels };
}

export function removeLevel(p: P, levelId: Id): P {
  guardEdit(p, levelId);
  const levels = p.levels
    .filter((l) => l.id !== levelId)
    .map((l) => (l.typicalOf === levelId ? { ...l, typicalOf: null, status: 'draft' as const, ...emptyContent() } : l));
  return {
    ...p,
    levels,
    pumpRoom:
      p.pumpRoom.levelId === levelId
        ? { ...p.pumpRoom, levelId: null, rect: null, roomPolygon: null, layoutPose: null, overrides: {}, systems: p.pumpRoom.systems.filter((s) => !(s.kind === 'sprinkler' && s.autoAdded)) }
        : p.pumpRoom,
    tank: p.tank && p.tank.levelId === levelId ? null : p.tank
  };
}

// ---------------------------------------------------------------------------------------------
// typical floors
// ---------------------------------------------------------------------------------------------

export function makeTypical(p: P, ownerId: Id, coveredIds: Id[]): P {
  const owner = guardEdit(p, ownerId);
  for (const cid of coveredIds) {
    const c = findLevel(p, cid);
    if (c.id === owner.id) throw new FireProjectError('A level cannot be typical for itself.');
    if (c.isRoof) throw new FireProjectError(`The roof level "${c.name}" cannot be covered by a typical floor.`);
    if (c.drawing || c.rooms.length > 0 || c.stairAreas.length > 0 || c.systems.length > 0) {
      throw new FireProjectError(`Level "${c.name}" is not empty; only empty levels can be covered by a typical floor.`);
    }
    if (c.typicalOf !== null && c.typicalOf !== owner.id) {
      throw new FireProjectError(`Level "${c.name}" is already covered by another typical floor.`);
    }
  }
  const covered = new Set(coveredIds);
  return {
    ...p,
    levels: p.levels.map((l) => (covered.has(l.id) ? { ...l, typicalOf: owner.id, status: owner.status } : l))
  };
}

export function removeFromTypical(p: P, levelId: Id): P {
  const l = findLevel(p, levelId);
  if (l.typicalOf === null) return p;
  return mapLevel(p, levelId, (x) => ({ ...x, typicalOf: null, status: 'draft', ...emptyContent() }));
}

export function resolveLevel(p: P, levelId: Id): ResolvedLevel {
  const level = findLevel(p, levelId);
  const owner = ownerOf(p, level);
  return {
    level,
    ownerId: owner.id,
    drawing: owner.drawing,
    rooms: owner.rooms,
    stairAreas: owner.stairAreas,
    systems: owner.systems,
    noGoAreas: owner.noGoAreas ?? [],
    status: owner.status,
    readOnly: level.typicalOf !== null
  };
}

// ---------------------------------------------------------------------------------------------
// drawing & scale
// ---------------------------------------------------------------------------------------------

export function setDrawing(p: P, levelId: Id, d: Omit<LevelDrawing, 'metresPerUnit' | 'scaleSource'>): P {
  guardEdit(p, levelId);
  const { metresPerUnit, scaleSource } = insUnitsToMetres(d.insUnits);
  return mapLevel(p, levelId, (l) => ({ ...l, drawing: { ...d, metresPerUnit, scaleSource } }));
}

function requireDrawing(l: Level): LevelDrawing {
  if (!l.drawing) throw new FireProjectError(`Level "${l.name}" has no drawing yet; import a DXF/DWG first.`);
  return l.drawing;
}

export function calibrateLevel(p: P, levelId: Id, a: { x: number; y: number }, b: { x: number; y: number }, realLengthM: number): P {
  const l = guardEdit(p, levelId);
  const d = requireDrawing(l);
  let metresPerUnit: number;
  try {
    metresPerUnit = calibrationMetresPerUnit(a, b, realLengthM);
  } catch (e) {
    throw new FireProjectError(e instanceof Error ? e.message : 'Invalid calibration.');
  }
  return mapLevel(p, levelId, (x) => ({ ...x, drawing: { ...d, metresPerUnit, scaleSource: 'calibrated' } }));
}

export function confirmScale(p: P, levelId: Id): P {
  const l = guardEdit(p, levelId);
  const d = requireDrawing(l);
  if (d.scaleSource !== 'assumed') return p;
  return mapLevel(p, levelId, (x) => ({ ...x, drawing: { ...d, scaleSource: 'confirmed' } }));
}

// ---------------------------------------------------------------------------------------------
// rooms
// ---------------------------------------------------------------------------------------------

export function addRoom(p: P, levelId: Id, spec: { polygon: number[]; name?: string; roomTypeId?: string }): { project: P; id: Id } {
  const l = guardEdit(p, levelId);
  let typeId: string;
  let label: string | null = null;
  if (spec.roomTypeId !== undefined) {
    if (!findRoomType(spec.roomTypeId)) throw new FireProjectError(`Unknown room type "${spec.roomTypeId}".`);
    typeId = spec.roomTypeId;
  } else {
    label = l.drawing ? findLabelInside(spec.polygon, l.drawing.entities) : null;
    typeId = (label ? matchRoomTypeByLabel(label)?.id : undefined) ?? CUSTOM_ROOM_TYPE_ID;
  }
  const type = findRoomType(typeId)!;
  if (label === null && spec.name === undefined && l.drawing) label = findLabelInside(spec.polygon, l.drawing.entities);
  const room: Room = {
    id: newId(),
    name: spec.name ?? (label && label.length > 0 ? label : `Room ${l.rooms.length + 1}`),
    polygon: [...spec.polygon],
    roomTypeId: typeId,
    hazard: type.hazard,
    hazardOverridden: false,
    protection: type.protection,
    protectionOverridden: false,
    ceilingHeightM: type.ceilingHeightM,
    ceilingOverridden: false,
    systemId: pickSystemId(l.systems, type.protection),
    sprinklers: []
  };
  const laid = room.protection === 'sprinkler' ? { ...room, sprinklers: layHeads(p, l, room) } : room;
  return { project: mapLevel(p, levelId, (x) => ({ ...x, rooms: [...x.rooms, laid] })), id: room.id };
}

/** Auto head grid for a room (NFPA 13-2019 §10.2 / §10.3). Rules use the room's system type when it has one. */
function layHeads(p: P, level: Level, room: Room): SprinklerHead[] {
  const sys = room.systemId ? level.systems.find((s) => s.id === room.systemId) : undefined;
  const systemType = sys && sys.kind === 'sprinkler' ? sys.systemType : null;
  const mpu = level.drawing?.metresPerUnit ?? 0.001;
  return layoutRoomHeads(room, mpu, headRulesFor(room, systemType, p.settings));
}

export type RoomPatch = {
  name?: string;
  polygon?: number[];
  roomTypeId?: string;
  hazard?: HazardClass;
  protection?: ProtectionKind;
  ceilingHeightM?: number;
  systemId?: Id | null;
  resetOverrides?: ('hazard' | 'protection' | 'ceiling')[];
  /** FM-200 / CO2 overrides (sub-project 5): replaces the object; does not mark heads stale. */
  agentOverrides?: AgentOverrides;
};

export function updateRoom(p: P, levelId: Id, roomId: Id, patch: RoomPatch): P {
  const l = guardEdit(p, levelId);
  const old = l.rooms.find((r) => r.id === roomId);
  if (!old) throw new FireProjectError(`Unknown room "${roomId}" on level "${l.name}".`);
  let r: Room = { ...old };
  if (patch.name !== undefined) r.name = patch.name;
  if (patch.polygon !== undefined) r.polygon = [...patch.polygon];
  if (patch.agentOverrides !== undefined) r.agentOverrides = { ...patch.agentOverrides };
  if (patch.roomTypeId !== undefined) {
    const t = findRoomType(patch.roomTypeId);
    if (!t) throw new FireProjectError(`Unknown room type "${patch.roomTypeId}".`);
    r.roomTypeId = t.id;
    if (!r.hazardOverridden) r.hazard = t.hazard;
    if (!r.protectionOverridden) r.protection = t.protection;
    if (!r.ceilingOverridden) r.ceilingHeightM = t.ceilingHeightM;
  }
  if (patch.hazard !== undefined) {
    r.hazard = patch.hazard;
    r.hazardOverridden = true;
  }
  if (patch.protection !== undefined) {
    r.protection = patch.protection;
    r.protectionOverridden = true;
  }
  if (patch.ceilingHeightM !== undefined) {
    r.ceilingHeightM = patch.ceilingHeightM;
    r.ceilingOverridden = true;
  }
  if (patch.resetOverrides && patch.resetOverrides.length > 0) {
    const t = findRoomType(r.roomTypeId) ?? findRoomType(CUSTOM_ROOM_TYPE_ID)!;
    for (const k of patch.resetOverrides) {
      if (k === 'hazard') {
        r.hazard = t.hazard;
        r.hazardOverridden = false;
      } else if (k === 'protection') {
        r.protection = t.protection;
        r.protectionOverridden = false;
      } else if (k === 'ceiling') {
        r.ceilingHeightM = t.ceilingHeightM;
        r.ceilingOverridden = false;
      }
    }
  }
  if (r.protection !== old.protection) r.systemId = pickSystemId(l.systems, r.protection);
  if (patch.systemId !== undefined) {
    if (patch.systemId !== null) {
      const sys = l.systems.find((s) => s.id === patch.systemId);
      if (!sys || sys.kind !== systemKindForProtection(r.protection)) {
        throw new FireProjectError(`System does not exist on this level or does not match the room's protection (${r.protection}).`);
      }
    }
    r.systemId = patch.systemId;
  }
  if (r.protection !== 'sprinkler') {
    r.sprinklers = [];
    delete r.headsStale;
  } else if (
    r.polygon.length !== old.polygon.length ||
    r.polygon.some((v, i) => v !== old.polygon[i]) ||
    r.hazard !== old.hazard ||
    r.roomTypeId !== old.roomTypeId ||
    old.protection !== 'sprinkler'
  ) {
    if (!r.sprinklers.some((h) => h.manual)) {
      r.sprinklers = layHeads(p, l, r);
      delete r.headsStale;
    } else {
      r.headsStale = true;
    }
  }
  return mapLevel(p, levelId, (x) => ({ ...x, rooms: x.rooms.map((y) => (y.id === roomId ? r : y)) }));
}

// ---------------------------------------------------------------------------------------------
// FM-200 / CO2 on the drawing (sub-project 10): assign rooms, draw enclosures, drag cylinder / nozzles
// ---------------------------------------------------------------------------------------------

export type AgentAssignKind = 'clean-agent-fm200' | 'co2';

/**
 * Protects a room with FM-200 (NFPA 2001-2018) or CO2 (NFPA 12-2018): sets the protection (marked overridden), reuses
 * the level's first system of the matching kind or adds one, and assigns it. The design is live: nothing else to do.
 */
export function assignAgentToRoom(p: P, levelId: Id, roomId: Id, kind: AgentAssignKind): P {
  const l = guardEdit(p, levelId);
  findRoomIn(l, roomId);
  const sysKind: 'fm200' | 'co2' = kind === 'co2' ? 'co2' : 'fm200';
  let q = p;
  let sysId = l.systems.find((s) => s.kind === sysKind)?.id ?? null;
  if (sysId === null) {
    const a = addSystem(q, levelId, { kind: sysKind });
    q = a.project;
    sysId = a.id;
  }
  return updateRoom(q, levelId, roomId, { protection: kind, systemId: sysId });
}

/** Draws an FM-200 / CO2 enclosure (a new room named `FM-200 enclosure n` / `CO2 enclosure n`) and assigns the agent to it. */
export function addAgentEnclosure(p: P, levelId: Id, polygon: number[], kind: AgentAssignKind): { project: P; id: Id } {
  const l = guardEdit(p, levelId);
  if (polygon.length < 6) throw new FireProjectError('An enclosure needs at least 3 points.');
  const base = kind === 'co2' ? 'CO2 enclosure' : 'FM-200 enclosure';
  const re = new RegExp(`^${base} (\\d+)$`);
  const n = l.rooms.reduce((m, r) => Math.max(m, Number(re.exec(r.name)?.[1] ?? 0)), 0) + 1;
  const a = addRoom(p, levelId, { polygon, name: `${base} ${n}`, roomTypeId: kind === 'co2' ? 'generator' : 'data-center' });
  return { project: assignAgentToRoom(a.project, levelId, a.id, kind), id: a.id };
}

function agentRoomOf(l: Level, roomId: Id): Room {
  const r = findRoomIn(l, roomId);
  if (r.protection !== 'clean-agent-fm200' && r.protection !== 'co2') {
    throw new FireProjectError(`Room "${r.name}" is not protected by FM-200 or CO2.`);
  }
  return r;
}

function patchAgentOverrides(p: P, levelId: Id, roomId: Id, fn: (o: AgentOverrides) => AgentOverrides): P {
  const l = guardEdit(p, levelId);
  agentRoomOf(l, roomId);
  return mapRoom(p, levelId, roomId, (r) => {
    const o = fn({ ...(r.agentOverrides ?? {}) });
    const { agentOverrides: _drop, ...rest } = r;
    return Object.keys(o).length > 0 ? { ...rest, agentOverrides: o } : rest;
  });
}

/** Moves the cylinder bank to `pt` (drawing units); null returns it to the automatic location. */
export function setAgentCylinder(p: P, levelId: Id, roomId: Id, pt: { x: number; y: number } | null): P {
  return patchAgentOverrides(p, levelId, roomId, (o) => {
    if (pt) o.cylinderAt = { x: pt.x, y: pt.y };
    else delete o.cylinderAt;
    return o;
  });
}

/** Moves nozzle grid point `index` (every tier) to `pt` (drawing units). */
export function moveAgentNozzle(p: P, levelId: Id, roomId: Id, index: number, pt: { x: number; y: number }): P {
  if (!Number.isInteger(index) || index < 0) throw new FireProjectError(`Invalid nozzle index ${index}.`);
  return patchAgentOverrides(p, levelId, roomId, (o) => ({ ...o, nozzleMoves: { ...(o.nozzleMoves ?? {}), [String(index)]: { x: pt.x, y: pt.y } } }));
}

/** Restores the automatic cylinder location and nozzle grid (other overrides stay). */
export function resetAgentLayout(p: P, levelId: Id, roomId: Id): P {
  return patchAgentOverrides(p, levelId, roomId, (o) => {
    delete o.cylinderAt;
    delete o.nozzleMoves;
    return o;
  });
}

// ---------------------------------------------------------------------------------------------
// Portable extinguishers on the drawing (sub-project 10): the first edit materialises the automatic layout
// ---------------------------------------------------------------------------------------------

function setExtinguisherUnits(p: P, levelId: Id, units: LevelExtinguisher[]): P {
  const stored = normaliseExtinguishers(p, levelId, units);
  return mapLevel(p, levelId, (x) => ({ ...x, extinguisherLayout: { units: stored } }));
}

/** Adds a unit at `pt` (drawing units), snapped to the nearest wall within 0.6 m (inset 0.15 m); with no wall in reach the point is kept. */
export function addExtinguisher(p: P, levelId: Id, pt: { x: number; y: number }): { project: P; id: Id } {
  guardEdit(p, levelId);
  const cur = levelExtinguishers(p, levelId);
  const at = snapExtinguisherToWall(p, levelId, pt);
  const id = newId();
  const unit: LevelExtinguisher = { id, tag: '', x: at.x, y: at.y, roomId: null, unitId: defaultExtinguisherUnitId(p, levelId, at), manual: true };
  return { project: setExtinguisherUnits(p, levelId, [...cur, unit]), id };
}

function requireExtinguisher(l: Level, units: LevelExtinguisher[], id: Id): LevelExtinguisher {
  const u = units.find((x) => x.id === id);
  if (!u) throw new FireProjectError(`Unknown extinguisher "${id}" on level "${l.name}".`);
  return u;
}

/** Moves a unit to `pt` with the same wall snap as addExtinguisher; the unit becomes manual. */
export function moveExtinguisher(p: P, levelId: Id, id: Id, pt: { x: number; y: number }): P {
  const l = guardEdit(p, levelId);
  const cur = levelExtinguishers(p, levelId);
  requireExtinguisher(l, cur, id);
  const at = snapExtinguisherToWall(p, levelId, pt);
  return setExtinguisherUnits(p, levelId, cur.map((u) => (u.id === id ? { ...u, x: at.x, y: at.y, manual: true } : u)));
}

export function deleteExtinguisher(p: P, levelId: Id, id: Id): P {
  const l = guardEdit(p, levelId);
  const cur = levelExtinguishers(p, levelId);
  requireExtinguisher(l, cur, id);
  return setExtinguisherUnits(p, levelId, cur.filter((u) => u.id !== id));
}

/** Changes the unit type (ExtinguisherUnitType id of the catalog) of one unit. */
export function setExtinguisherUnit(p: P, levelId: Id, id: Id, unitId: string): P {
  const l = guardEdit(p, levelId);
  if (!FE_CATALOG.some((u) => u.id === unitId)) throw new FireProjectError(`Unknown extinguisher type "${unitId}".`);
  const cur = levelExtinguishers(p, levelId);
  requireExtinguisher(l, cur, id);
  return setExtinguisherUnits(p, levelId, cur.map((u) => (u.id === id ? { ...u, unitId, manual: true } : u)));
}

/** Back to the automatic layout (computed live, not stored). */
export function resetExtinguishers(p: P, levelId: Id): P {
  guardEdit(p, levelId);
  return mapLevel(p, levelId, (x) => ({ ...x, extinguisherLayout: null }));
}

function findRoomIn(l: Level, roomId: Id): Room {
  const r = l.rooms.find((x) => x.id === roomId);
  if (!r) throw new FireProjectError(`Unknown room "${roomId}" on level "${l.name}".`);
  return r;
}

function mapRoom(p: P, levelId: Id, roomId: Id, fn: (r: Room) => Room): P {
  return mapLevel(p, levelId, (x) => ({ ...x, rooms: x.rooms.map((y) => (y.id === roomId ? fn(y) : y)) }));
}

function requireHead(l: Level, room: Room, headId: Id): void {
  if (!room.sprinklers.some((h) => h.id === headId)) throw new FireProjectError(`Unknown head "${headId}" in room "${room.name}" on level "${l.name}".`);
}

export function addHead(p: P, levelId: Id, roomId: Id, pt: { x: number; y: number }): { project: P; id: Id } {
  const l = guardEdit(p, levelId);
  findRoomIn(l, roomId);
  const id = newId();
  const head: SprinklerHead = { id, x: pt.x, y: pt.y, manual: true };
  return { project: mapRoom(p, levelId, roomId, (r) => ({ ...r, sprinklers: [...r.sprinklers, head] })), id };
}

export function moveHead(p: P, levelId: Id, roomId: Id, headId: Id, pt: { x: number; y: number }): P {
  const l = guardEdit(p, levelId);
  requireHead(l, findRoomIn(l, roomId), headId);
  return mapRoom(p, levelId, roomId, (r) => ({
    ...r,
    sprinklers: r.sprinklers.map((h) => (h.id === headId ? { ...h, x: pt.x, y: pt.y, manual: true } : h))
  }));
}

export function removeHead(p: P, levelId: Id, roomId: Id, headId: Id): P {
  const l = guardEdit(p, levelId);
  requireHead(l, findRoomIn(l, roomId), headId);
  return mapRoom(p, levelId, roomId, (r) => ({ ...r, sprinklers: r.sprinklers.filter((h) => h.id !== headId) }));
}

export function regenerateRoomHeads(p: P, levelId: Id, roomId: Id): P {
  const l = guardEdit(p, levelId);
  const room = findRoomIn(l, roomId);
  return mapRoom(p, levelId, roomId, (r) => {
    const { headsStale: _s, ...rest } = r;
    return { ...rest, sprinklers: room.protection === 'sprinkler' ? layHeads(p, l, room) : [] };
  });
}

/** Set (or clear with null) the manual riser point; it must lie inside a stair area of the level. */
export function setRiserPoint(p: P, levelId: Id, pt: { x: number; y: number } | null): P {
  const l = guardEdit(p, levelId);
  let riser: Level['riser'] = null;
  if (pt !== null) {
    const stairId = riserInStair(l, pt);
    if (stairId === null) throw new FireProjectError('The riser point must be inside a stair area.');
    riser = { stairId, x: pt.x, y: pt.y, manual: true };
  }
  return mapLevel(p, levelId, (x) => ({
    ...x,
    riser,
    generated: x.generated.floorPiping ? { ...x.generated, stale: true } : x.generated
  }));
}

export function removeRoom(p: P, levelId: Id, roomId: Id): P {
  const l = guardEdit(p, levelId);
  if (!l.rooms.some((r) => r.id === roomId)) throw new FireProjectError(`Unknown room "${roomId}" on level "${l.name}".`);
  return mapLevel(p, levelId, (x) => ({ ...x, rooms: x.rooms.filter((r) => r.id !== roomId) }));
}

// ---------------------------------------------------------------------------------------------
// stair areas
// ---------------------------------------------------------------------------------------------

export function addStairArea(p: P, levelId: Id, spec: { polygon: number[]; tag?: string; servesRoof?: boolean }): { project: P; id: Id } {
  const l = guardEdit(p, levelId);
  let tag = spec.tag;
  if (tag === undefined) {
    const used = new Set(l.stairAreas.map((s) => s.tag));
    let n = 1;
    while (used.has(`ST-${n}`)) n++;
    tag = `ST-${n}`;
  }
  const stair: StairArea = { id: newId(), tag, polygon: [...spec.polygon], servesRoof: spec.servesRoof ?? false };
  return { project: mapLevel(p, levelId, (x) => ({ ...x, stairAreas: [...x.stairAreas, stair] })), id: stair.id };
}

/** Rooms and stairs read from the drawing. */
export function addFoundRooms(p: P, levelId: Id, rooms: readonly { polygon: number[]; name: string; roomTypeId?: string }[], stairs: readonly number[][]): P {
  let q = p;
  for (const r of rooms) q = addRoom(q, levelId, r).project;
  for (const polygon of stairs) q = addStairArea(q, levelId, { polygon }).project;
  return q;
}

export function updateStairArea(p: P, levelId: Id, stairId: Id, patch: Partial<Pick<StairArea, 'tag' | 'polygon' | 'servesRoof'>>): P {
  const l = guardEdit(p, levelId);
  if (!l.stairAreas.some((s) => s.id === stairId)) throw new FireProjectError(`Unknown stair area "${stairId}" on level "${l.name}".`);
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<StairArea>;
  return mapLevel(p, levelId, (x) => ({
    ...x,
    stairAreas: x.stairAreas.map((s) => (s.id === stairId ? { ...s, ...clean, polygon: clean.polygon ? [...clean.polygon] : s.polygon } : s))
  }));
}

export function removeStairArea(p: P, levelId: Id, stairId: Id): P {
  const l = guardEdit(p, levelId);
  if (!l.stairAreas.some((s) => s.id === stairId)) throw new FireProjectError(`Unknown stair area "${stairId}" on level "${l.name}".`);
  return mapLevel(p, levelId, (x) => ({ ...x, stairAreas: x.stairAreas.filter((s) => s.id !== stairId) }));
}

// ---------------------------------------------------------------------------------------------
// routing: obstacle layers, clearance and no-go areas (sub-project 7)
// ---------------------------------------------------------------------------------------------

/** Unfinish every finished owner level so its generated piping is stale (routing settings affect every level). */
function staleAllFinishedLevels(p: P): P {
  let next = p;
  for (const l of p.levels) {
    if (l.typicalOf === null && l.status === 'finished') next = setFloorFinished(next, l.id, false);
  }
  return next;
}

/** Change the obstacle layers / clearance. Finished levels are reopened (their generated piping is stale). */
export function setRoutingSettings(p: P, patch: Partial<RoutingSettings>): P {
  const cur = p.routing ?? defaultRoutingSettings();
  if (patch.clearanceM !== undefined && !(patch.clearanceM >= 0)) throw new FireProjectError('The routing clearance must be zero or more.');
  const routing: RoutingSettings = {
    obstacleLayers: patch.obstacleLayers !== undefined ? [...patch.obstacleLayers] : cur.obstacleLayers,
    clearanceM: patch.clearanceM ?? cur.clearanceM
  };
  if (routing.clearanceM === cur.clearanceM && routing.obstacleLayers.join('\u0000') === cur.obstacleLayers.join('\u0000')) return p;
  return staleAllFinishedLevels({ ...p, routing });
}

/** Mark the level's generated piping stale, like a geometry edit (the level is not finished here: guardEdit). */
function markStale(l: Level): Level {
  return l.generated.floorPiping ? { ...l, generated: { ...l.generated, stale: true } } : l;
}

export function addNoGoArea(p: P, levelId: Id, polygon: number[], label?: string): { project: P; id: Id } {
  const l = guardEdit(p, levelId);
  if (polygon.length < 6) throw new FireProjectError('A no-go area needs at least three points.');
  const area = { id: newId(), polygon: [...polygon], label: label ?? `No-go ${(l.noGoAreas ?? []).length + 1}` };
  return { project: mapLevel(p, levelId, (x) => markStale({ ...x, noGoAreas: [...(x.noGoAreas ?? []), area] })), id: area.id };
}

export function removeNoGoArea(p: P, levelId: Id, areaId: Id): P {
  const l = guardEdit(p, levelId);
  if (!(l.noGoAreas ?? []).some((a) => a.id === areaId)) throw new FireProjectError(`Unknown no-go area "${areaId}" on level "${l.name}".`);
  return mapLevel(p, levelId, (x) => markStale({ ...x, noGoAreas: x.noGoAreas.filter((a) => a.id !== areaId) }));
}

// ---------------------------------------------------------------------------------------------
// systems
// ---------------------------------------------------------------------------------------------

function buildSystem(spec: NewFireSystem): FireSystem {
  const id = newId();
  switch (spec.kind) {
    case 'sprinkler':
      return { id, kind: 'sprinkler', name: spec.name ?? `Sprinkler (${spec.systemType})`, systemType: spec.systemType };
    case 'standpipe':
      return {
        id,
        kind: 'standpipe',
        name: spec.name ?? 'Standpipe',
        standpipeClass: spec.standpipeClass ?? 'I',
        systemType: spec.systemType ?? 'automatic-wet'
      };
    case 'extinguishers':
      return { id, kind: 'extinguishers', name: spec.name ?? 'Extinguishers' };
    case 'fm200':
      return { id, kind: 'fm200', name: spec.name ?? 'FM-200' };
    case 'co2':
      return { id, kind: 'co2', name: spec.name ?? 'CO2' };
  }
}

export function addSystem(p: P, target: Id | 'pumpRoom', spec: NewFireSystem): { project: P; id: Id } {
  const sys = buildSystem(spec);
  if (target === 'pumpRoom') {
    return { project: { ...p, pumpRoom: { ...p.pumpRoom, systems: [...p.pumpRoom.systems, sys] } }, id: sys.id };
  }
  guardEdit(p, target);
  return {
    project: mapLevel(p, target, (l) => ({
      ...l,
      systems: [...l.systems, sys],
      rooms: l.rooms.map((r) => (r.systemId === null && systemKindForProtection(r.protection) === sys.kind ? { ...r, systemId: sys.id } : r))
    })),
    id: sys.id
  };
}

export function removeSystem(p: P, target: Id | 'pumpRoom', systemId: Id): P {
  if (target === 'pumpRoom') {
    if (!p.pumpRoom.systems.some((s) => s.id === systemId)) throw new FireProjectError(`Unknown system "${systemId}" in the pump room.`);
    return { ...p, pumpRoom: { ...p.pumpRoom, systems: p.pumpRoom.systems.filter((s) => s.id !== systemId) } };
  }
  const l = guardEdit(p, target);
  if (!l.systems.some((s) => s.id === systemId)) throw new FireProjectError(`Unknown system "${systemId}" on level "${l.name}".`);
  return mapLevel(p, target, (x) => ({
    ...x,
    systems: x.systems.filter((s) => s.id !== systemId),
    rooms: x.rooms.map((r) => (r.systemId === systemId ? { ...r, systemId: null } : r))
  }));
}

// ---------------------------------------------------------------------------------------------
// pump room & tank drawn on a level (sub-project 2)
// ---------------------------------------------------------------------------------------------

function guardProjectOpen(p: P): void {
  if (p.status === 'finished') throw new FireProjectError('The project is finished; untick Project finished to edit the pump room or tank.');
}

/** Placement guard: project finished → unknown level → covered (typical) → no drawing. The level's own finished status does not block. */
function guardPlacement(p: P, levelId: Id): Level {
  guardProjectOpen(p);
  const l = findLevel(p, levelId);
  if (l.typicalOf !== null) {
    throw new FireProjectError(`Level "${l.name}" is covered by a typical floor (typical level); draw on its typical owner instead.`);
  }
  requireDrawing(l);
  return l;
}

/** The pump room's sprinkler system (NFPA 20-2019 §4.14.x / NFPA 13: wet sprinklers, room heated ≥ 40 °F, NFPA 20 §4.14.2) unless the user already has one. */
function withAutoSprinkler(p: P): FireSystem[] {
  const hasSprinkler = p.pumpRoom.systems.some((s) => s.kind === 'sprinkler');
  return hasSprinkler ? p.pumpRoom.systems : [...p.pumpRoom.systems, { id: newId(), kind: 'sprinkler', name: 'Pump room sprinklers', systemType: 'wet', autoAdded: true }];
}

function levelMpu(p: P, levelId: Id): number {
  return resolveLevel(p, levelId).drawing?.metresPerUnit ?? 0.001;
}

/**
 * Recompute the derived rectangles (spec §1.2): the bounding rectangle of the room polygon with u along the tank wall edge
 * (the automatic edge when 'auto'), mapped to level coordinates through the alignment, and the tank's bounding rectangle in
 * the same frame. The legacy tank wall of the derived rect is edge 3 (its own tank wall edge frame).
 */
function rederive(p0: P): P {
  const sc = alignUnitsScale(p0);
  const p: P = p0.pumpRoom.alignment && (p0.pumpRoom.alignment.scale ?? 1) !== (sc ?? 1)
    ? { ...p0, pumpRoom: { ...p0.pumpRoom, alignment: { ...p0.pumpRoom.alignment, scale: sc } } }
    : p0;
  const pr = p.pumpRoom;
  const t = p.tank;
  const tankLevelId = pr.levelId ?? t?.levelId;
  if (!tankLevelId) return p;
  const mpu = levelMpu(p, tankLevelId);
  const map = alignMap(pr.alignment);
  const roomU = pr.roomPolygon && pr.levelId ? flatToPts(pr.roomPolygon).map(map) : null;
  const tankU = t?.polygon ? flatToPts(t.polygon).map((q) => (t.onPumpRoomDrawing ? map(q) : q)) : undefined;
  let pumpRoom = pr;
  let frame: { poly: [number, number][]; edge: number } | null = null;
  if (roomU && roomU.length >= 3) {
    const edge = resolveEdge(roomU, tankU, mpu, pr.tankWallEdge);
    frame = { poly: roomU, edge };
    pumpRoom = { ...pr, rect: boundingRect(roomU, mpu, frame), tankWall: 3 };
  }
  let tank = t;
  if (t && tankU && tankU.length >= 3) tank = { ...t, rect: boundingRect(tankU, mpu, frame) };
  return { ...p, pumpRoom, tank };
}

export function setPumpRoom(p: P, levelId: Id, rect: RectPlacement): P {
  guardPlacement(p, levelId);
  const systems = withAutoSprinkler(p);
  // the polygon of the legacy rectangle, in pump room drawing units (the inverse of the alignment)
  const inv = alignInverse(p.pumpRoom.alignment);
  const poly = ptsToFlat(rectToPts(rect, levelMpu(p, levelId)).map(inv));
  return {
    ...p,
    pumpRoom: {
      ...p.pumpRoom,
      levelId,
      rect: { ...rect, origin: { ...rect.origin } },
      systems,
      roomPolygon: poly,
      tankWallEdge: p.pumpRoom.tankWall,
      layoutPose: null,
      overrides: {}
    }
  };
}

/**
 * Draw the pump room as a polygon (flat [x0, y0, …] in pump room drawing units, ≥ 3 points; reversed to anticlockwise).
 * The pose and the overrides of the old outline are cleared, and the derived rect is recomputed.
 */
export function setPumpRoomPolygon(p: P, levelId: Id, polygon: number[]): P {
  guardPlacement(p, levelId);
  if (polygon.length < 6 || polygon.length % 2 !== 0) throw new FireProjectError('The pump room outline needs at least 3 points.');
  const flat = normalizeCcw(polygon);
  const systems = withAutoSprinkler(p);
  return rederive({ ...p, pumpRoom: { ...p.pumpRoom, levelId, roomPolygon: flat, systems, layoutPose: null, overrides: {} } });
}

/** The tank as a polygon (flat, anticlockwise) on the pump room level; on the pump room drawing when the room has its own. */
export function setTankPolygon(p: P, polygon: number[]): P {
  guardProjectOpen(p);
  const levelId = p.pumpRoom.levelId;
  if (!levelId) throw new FireProjectError('Draw the pump room first; the tank is placed on the pump room level.');
  guardPlacement(p, levelId);
  if (polygon.length < 6 || polygon.length % 2 !== 0) throw new FireProjectError('The tank outline needs at least 3 points.');
  const flat = normalizeCcw(polygon);
  const base: TankNode =
    p.tank ?? {
      levelId,
      rect: { origin: { x: 0, y: 0 }, angleRad: 0, lengthM: 0, widthM: 0 },
      availableHeightM: null,
      placement: 'auto',
      floorOffsetM: 0,
      compartments: 2,
      materialOverride: null,
      polygon: null,
      onPumpRoomDrawing: false
    };
  return rederive({ ...p, tank: { ...base, levelId, polygon: flat, onPumpRoomDrawing: p.pumpRoom.drawing !== null } });
}

/** The pump room's own drawing (the architect's enlarged plan); null removes it. */
export function setPumpRoomDrawing(p: P, d: (Omit<LevelDrawing, 'metresPerUnit' | 'scaleSource'> & Partial<Pick<LevelDrawing, 'metresPerUnit' | 'scaleSource'>>) | null): P {
  guardProjectOpen(p);
  if (d === null) return { ...p, pumpRoom: { ...p.pumpRoom, drawing: null } };
  const fromHeader = insUnitsToMetres(d.insUnits);
  const drawing: LevelDrawing = { ...d, metresPerUnit: d.metresPerUnit ?? fromHeader.metresPerUnit, scaleSource: d.scaleSource ?? fromHeader.scaleSource };
  return rederive({ ...p, pumpRoom: { ...p.pumpRoom, drawing } });
}

/** The 2-point alignment of the pump room drawing onto the level drawing; null = identity. */
export function setPumpRoomAlignment(p: P, a: DrawingAlignment | null): P {
  guardProjectOpen(p);
  const alignment = a ? { from: [{ ...a.from[0] }, { ...a.from[1] }] as DrawingAlignment['from'], to: [{ ...a.to[0] }, { ...a.to[1] }] as DrawingAlignment['to'] } : null;
  return rederive({ ...p, pumpRoom: { ...p.pumpRoom, alignment } });
}

/** Units ratio of the alignment: level drawing units per pump room drawing unit (1 when either drawing is unknown). */
function alignUnitsScale(p: P): number | undefined {
  const pr = p.pumpRoom;
  if (!pr.alignment || !pr.drawing) return undefined;
  const lid = pr.levelId ?? p.levels.find((l) => l.drawing)?.id;
  if (!lid) return undefined;
  return pr.drawing.metresPerUnit / levelMpu(p, lid);
}

/** Move / rotate one piece of equipment (key = its tag); null removes the override. */
export function setEquipmentOverride(p: P, tag: string, o: EquipmentOverride | null): P {
  guardProjectOpen(p);
  const overrides = { ...p.pumpRoom.overrides };
  if (o === null) {
    delete overrides[tag];
  } else {
    if (![0, 90, 180, 270].includes(o.rotDeg)) throw new FireProjectError('The rotation must be 0, 90, 180 or 270 degrees.');
    overrides[tag] = { dxMm: o.dxMm, dyMm: o.dyMm, rotDeg: o.rotDeg };
  }
  return { ...p, pumpRoom: { ...p.pumpRoom, overrides } };
}

export function resetEquipmentOverrides(p: P): P {
  guardProjectOpen(p);
  return { ...p, pumpRoom: { ...p.pumpRoom, overrides: {} } };
}

/**
 * Place the fire department connection by hand on a level (the FDC point tool). The point becomes manual and the
 * system riser (which holds the routed feed main) is marked stale, like the other placement edits.
 */
export function setFdc(p: P, levelId: Id, pt: { x: number; y: number } | null): P {
  guardPlacement(p, levelId);
  const fdc = pt === null ? null : { levelId, x: pt.x, y: pt.y, manual: true };
  return { ...p, fdc, generated: p.generated.riser ? { ...p.generated, stale: true } : p.generated };
}

export function updatePumpRoom(p: P, patch: Partial<Pick<PumpRoomNode, 'rect' | 'clearHeightM' | 'tankWall' | 'mirror' | 'tankWallEdge' | 'layoutPose'>>): P {
  guardProjectOpen(p);
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as typeof patch;
  // the legacy rectangle edge numbers are the polygon's edge numbers
  if (clean.tankWall !== undefined && clean.tankWallEdge === undefined) clean.tankWallEdge = clean.tankWall;
  const edgeChanged = clean.tankWallEdge !== undefined && clean.tankWallEdge !== p.pumpRoom.tankWallEdge;
  if (edgeChanged && clean.layoutPose === undefined) clean.layoutPose = null;
  const next = { ...p, pumpRoom: { ...p.pumpRoom, ...clean } };
  if (clean.rect && next.pumpRoom.levelId) {
    // the rectangle was edited (the legacy rect tools): the polygon follows it
    next.pumpRoom.roomPolygon = ptsToFlat(rectToPts(clean.rect, levelMpu(p, next.pumpRoom.levelId)).map(alignInverse(next.pumpRoom.alignment)));
    next.pumpRoom.layoutPose = null;
  }
  return clean.tankWallEdge !== undefined && clean.tankWall === undefined ? rederive(next) : next;
}

export function removePumpRoom(p: P): P {
  guardProjectOpen(p);
  return {
    ...p,
    pumpRoom: {
      ...p.pumpRoom,
      levelId: null,
      rect: null,
      roomPolygon: null,
      layoutPose: null,
      overrides: {},
      systems: p.pumpRoom.systems.filter((s) => !(s.kind === 'sprinkler' && s.autoAdded))
    }
  };
}

export function setTank(p: P, levelId: Id, rect: RectPlacement, opts?: Partial<Omit<TankNode, 'levelId' | 'rect'>>): P {
  guardPlacement(p, levelId);
  const clean = Object.fromEntries(Object.entries(opts ?? {}).filter(([, v]) => v !== undefined)) as Partial<Omit<TankNode, 'levelId' | 'rect'>>;
  const tank: TankNode = {
    levelId,
    rect: { ...rect, origin: { ...rect.origin } },
    availableHeightM: null,
    placement: 'auto',
    floorOffsetM: 0,
    compartments: 2,
    materialOverride: null,
    polygon: null,
    onPumpRoomDrawing: false,
    ...clean
  };
  return { ...p, tank };
}

export function updateTank(p: P, patch: Partial<Omit<TankNode, 'levelId'>>): P {
  guardProjectOpen(p);
  if (!p.tank) throw new FireProjectError('There is no tank in the project; draw the tank first.');
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as typeof patch;
  const tank = { ...p.tank, ...clean };
  if (clean.rect && clean.polygon === undefined && p.tank.polygon) {
    // the rectangle was edited: a stored polygon follows it
    tank.polygon = ptsToFlat(rectToPts(clean.rect, levelMpu(p, tank.levelId)));
    tank.onPumpRoomDrawing = false;
  }
  return { ...p, tank };
}

export function removeTank(p: P): P {
  guardProjectOpen(p);
  return { ...p, tank: null };
}

// ---------------------------------------------------------------------------------------------
// finish checkpoints
// ---------------------------------------------------------------------------------------------

const floorHooks: FloorFinishedHook[] = [];
const projectHooks: ProjectFinishedHook[] = [];

export function registerFloorFinishedHook(fn: FloorFinishedHook): () => void {
  floorHooks.push(fn);
  return () => {
    const i = floorHooks.indexOf(fn);
    if (i >= 0) floorHooks.splice(i, 1);
  };
}

export function registerProjectFinishedHook(fn: ProjectFinishedHook): () => void {
  projectHooks.push(fn);
  return () => {
    const i = projectHooks.indexOf(fn);
    if (i >= 0) projectHooks.splice(i, 1);
  };
}

export function validateLevelForFinish(p: P, levelId: Id): FinishIssue[] {
  const level = findLevel(p, levelId);
  if (level.typicalOf !== null) {
    return [
      {
        code: 'level-covered',
        message: `Level "${level.name}" is covered by a typical floor; finish its typical owner instead.`,
        refs: [level.id]
      }
    ];
  }
  if (!level.drawing) {
    return [{ code: 'no-drawing', message: `Level "${level.name}" has no drawing; import a DXF or DWG first.`, refs: [level.id] }];
  }
  const issues: FinishIssue[] = [];
  if (level.drawing.scaleSource === 'assumed') {
    issues.push({
      code: 'scale-unconfirmed',
      message: `The drawing scale of "${level.name}" is assumed (millimetres); confirm or calibrate it.`,
      refs: [level.id]
    });
  }
  if (level.rooms.length === 0) {
    issues.push({ code: 'no-rooms', message: `Level "${level.name}" has no rooms; draw at least one room.`, refs: [level.id] });
  }
  for (let i = 0; i < level.rooms.length; i++) {
    for (let j = i + 1; j < level.rooms.length; j++) {
      const a = level.rooms[i];
      const b = level.rooms[j];
      if (polygonsOverlap(a.polygon, b.polygon)) {
        issues.push({ code: 'rooms-overlap', message: `Rooms "${a.name}" and "${b.name}" overlap.`, refs: [a.id, b.id] });
      }
    }
  }
  const unknown = level.rooms.filter((r) => !findRoomType(r.roomTypeId));
  if (unknown.length > 0) {
    issues.push({
      code: 'room-unknown-type',
      message: `Rooms with an unknown room type: ${unknown.map((r) => r.name).join(', ')}.`,
      refs: unknown.map((r) => r.id)
    });
  }
  const unprotected = level.rooms.filter((r) => {
    if (r.protection === 'none') return false;
    const kind = systemKindForProtection(r.protection);
    const sys = r.systemId ? level.systems.find((s) => s.id === r.systemId) : undefined;
    return !sys || sys.kind !== kind;
  });
  if (unprotected.length > 0) {
    issues.push({
      code: 'room-unprotected',
      message: `Rooms without a matching protecting system: ${unprotected.map((r) => r.name).join(', ')}.`,
      refs: unprotected.map((r) => r.id)
    });
  }
  if (level.rooms.some((r) => r.protection === 'sprinkler') && level.stairAreas.length === 0) {
    issues.push({
      code: 'no-stair-for-riser',
      message: `Level "${level.name}" has sprinklered rooms but no stair area for the riser; draw a stair area.`,
      refs: [level.id]
    });
  }
  if (level.riser?.manual) {
    const stillThere = level.stairAreas.some((s) => s.id === level.riser!.stairId);
    if (!stillThere || riserInStair(level, level.riser) === null) {
      issues.push({
        code: 'riser-not-in-stair',
        message: `The riser point of "${level.name}" is not inside a stair area; move it or clear it.`,
        refs: [level.id]
      });
    }
  }
  const mpu = level.drawing.metresPerUnit;
  const bad: { room: Room; text: string }[] = [];
  for (const r of level.rooms) {
    if (r.protection !== 'sprinkler') continue;
    const sys = r.systemId ? level.systems.find((s) => s.id === r.systemId) : undefined;
    const rules = headRulesFor(r, sys && sys.kind === 'sprinkler' ? sys.systemType : null, p.settings);
    const v = checkRoomHeads(r, r.sprinklers, mpu, rules);
    if (v.length > 0) bad.push({ room: r, text: `Room "${r.name}": ${v.map((x) => `${x.code} — ${x.detail} (${x.reference})`).join('; ')}` });
  }
  if (bad.length > 0) {
    issues.push({ code: 'head-violations', message: bad.map((b) => b.text).join('; '), refs: bad.map((b) => b.room.id) });
  }
  return issues;
}

function syncCovered(p: P, ownerId: Id, status: Level['status']): P {
  return { ...p, levels: p.levels.map((l) => (l.typicalOf === ownerId ? { ...l, status } : l)) };
}

export function setFloorFinished(p: P, levelId: Id, finished: boolean): P {
  const level = findLevel(p, levelId);
  if (level.typicalOf !== null) {
    throw new FireProjectError(`Level "${level.name}" is covered by a typical floor; change its typical owner instead.`);
  }
  if (finished) {
    if (level.status === 'finished') return p;
    const issues = validateLevelForFinish(p, levelId);
    if (issues.length > 0) {
      throw new FireProjectError(`Cannot finish level "${level.name}": ${issues.map((i) => i.message).join(' ')}`);
    }
    let next = mapLevel(p, levelId, (l) => ({ ...l, status: 'finished', generated: { ...l.generated, stale: false } }));
    next = syncCovered(next, levelId, 'finished');
    for (const hook of [...floorHooks]) {
      const r = hook(next, levelId);
      if (r) next = r;
    }
    return next;
  }
  if (level.status !== 'finished') return p;
  let next = mapLevel(p, levelId, (l) => ({ ...l, status: 'stale', generated: { ...l.generated, stale: true } }));
  next = syncCovered(next, levelId, 'stale');
  if (next.status === 'finished') next = { ...next, status: 'stale', generated: { ...next.generated, stale: true } };
  return next;
}

export function validateProjectForFinish(p: P): ProjectFinishIssue[] {
  if (p.levels.length === 0) {
    return [{ code: 'no-levels', message: 'The project has no levels; add at least one level.', refs: [] }];
  }
  const issues: ProjectFinishIssue[] = [];
  const owners = p.levels.filter((l) => l.typicalOf === null);
  const open = owners.filter((l) => l.status !== 'finished');
  if (open.length > 0) {
    issues.push({
      code: 'level-not-finished',
      message: `Levels not finished: ${open.map((l) => l.name).join(', ')}.`,
      refs: open.map((l) => l.id)
    });
  }
  if (!owners.some((l) => l.stairAreas.length > 0)) {
    issues.push({ code: 'no-stairs', message: 'No stair area is drawn on any level; add at least one stair area.', refs: [] });
  }
  return issues;
}

export function setProjectFinished(p: P, finished: boolean): P {
  if (finished) {
    if (p.status === 'finished') return p;
    const issues = validateProjectForFinish(p);
    if (issues.length > 0) {
      throw new FireProjectError(`Cannot finish the project: ${issues.map((i) => i.message).join(' ')}`);
    }
    let next: P = { ...p, status: 'finished', generated: { ...p.generated, stale: false } };
    for (const hook of [...projectHooks]) {
      const r = hook(next);
      if (r) next = r;
    }
    return next;
  }
  if (p.status !== 'finished') return p;
  return { ...p, status: 'stale', generated: { ...p.generated, stale: true } };
}
