/**
 * Fire project store: wraps the pure model functions (engine/fireProtection/project) for the UI.
 * Every action catches model errors into `lastError`, so a refused operation never crashes the app.
 */
import { create } from 'zustand'
import type { DxfEntity, DxfLayerInfo } from './projectStore'
import { useFireProtectionStore } from './fireProtectionStore'
import type { FireDesignInput } from '../engine/fireProtection/fpTypes'
import type { ServicePricing } from '../engine/pricing/servicePricing'
import type {
  BuildingInfo,
  DrawingAlignment,
  EquipmentOverride,
  FireProject,
  FireSystem,
  Id,
  NewFireSystem,
  RectPlacement,
  RoutingSettings,
  StairArea
} from '../engine/fireProtection/project/fireProjectTypes'
import * as M from '../engine/fireProtection/project/fireProjectModel'
import { treeToFireInput } from '../engine/fireProtection/project/treeToFireInput'
import { sprinklerPlanData } from '../engine/fireProtection/drawing/sheetSprinklerPlan'
import { floorFinishedHook } from '../engine/fireProtection/floor/floorPiping'
import { riserProjectFinishedHook } from '../engine/fireProtection/riser/systemRiser'
import {
  agentFloorFinishedHook,
  liveAgentDesigns,
  projectAgentDesigns
} from '../engine/fireProtection/agent/agentDesign'
import type { DrawingExtras } from '../engine/fireProtection/drawing/sheets'
import { systemRiserSheetData } from '../engine/fireProtection/drawing/sheetSystemRiser'
import type { HeadOverrides } from '../engine/fireProtection/floor/floorTypes'
import {
  parseFireProjectFile,
  serializeFireProject
} from '../engine/fireProtection/project/projectFile'
import { parseDxfText } from '../engine/dxfParser'
import { parseDwgBuffer } from '../engine/dwgParser'
import { openProjectFile, saveProjectFile } from '../fire/project/projectFileIO'
import {
  roomPolygonUnits,
  tankPolygonUnits
} from '../engine/fireProtection/project/pumpRoomPlacement'
import { upgradeGeneratedData } from '../engine/fireProtection/project/upgradeGenerated'

export type SelectionKind =
  | 'project'
  | 'pumpRoom'
  | 'pumpRoomRect'
  | 'tank'
  | 'level'
  | 'room'
  | 'stair'
  | 'nogo'
  | 'system'
  /** A portable extinguisher unit of the level layout (id = LevelExtinguisher id). */
  | 'extinguisher'
export interface Selection {
  kind: SelectionKind
  levelId?: Id
  id?: Id
}
export type FireTool =
  | 'select'
  | 'pan'
  | 'room'
  | 'stair'
  | 'nogo'
  | 'fdc'
  | 'sprinkler'
  /** FM-200 / CO2 agent tools and the portable extinguisher tool (sub-project 10). */
  | 'fm200'
  | 'co2'
  | 'extinguisher'
  | 'calibrate'
  | 'pumproom'
  | 'tank'
  /** Pick the two alignment points on the level (the pump room drawing's two points are already picked). */
  | 'align'

/** Tools of the pump room workspace. */
export type PrTool = 'select' | 'room' | 'tank' | 'wall' | 'align'

/** Alignment of the pump room drawing in progress: two points here, then two on the level. */
export interface AlignDraft {
  from: { x: number; y: number }[]
  to: { x: number; y: number }[]
}

/** The level the pump room is on: the drawn one, else the user's choice, else the level of the pump room floor / the lowest level. */
export function pumpRoomLevelId(project: FireProject, choice: Id | null): Id | null {
  if (project.pumpRoom.levelId) return project.pumpRoom.levelId
  const owners = project.levels.filter((l) => l.typicalOf === null)
  if (choice && owners.some((l) => l.id === choice)) return choice
  const ffl = project.building.pumpRoomFloorElevationM
  const byElev =
    ffl !== null && ffl !== undefined ? owners.find((l) => l.elevationM === ffl) : undefined
  return (byElev ?? owners.find((l) => l.drawing) ?? owners[0])?.id ?? null
}

interface FireProjectState {
  project: FireProject
  selection: Selection
  tool: FireTool
  filePath: string | null
  dirty: boolean
  lastError: string | null

  // ── pump room workspace (sub-project 9) ──
  prTool: PrTool
  /** Equipment tag selected on the pump room canvas. */
  prSelected: string | null
  /** Level chosen for the pump room before it is drawn. */
  prLevelChoice: Id | null
  alignDraft: AlignDraft | null
  /** Snapshots of `pumpRoom.overrides` before each edit (Ctrl+Z). */
  overrideHistory: Record<string, EquipmentOverride>[]
  /** Pump room canvas: centre on a point of the room frame (mm); `nonce` makes repeated requests distinct. */
  pumpFocus: { xMm: number; yMm: number; nonce: number } | null
  /** Level canvas: centre on a point of a level (drawing units). */
  levelFocus: { levelId: Id; x: number; y: number; nonce: number } | null

  setPrTool: (t: PrTool) => void
  setPrSelected: (tag: string | null) => void
  setPrLevelChoice: (id: Id | null) => void
  setAlignDraft: (d: AlignDraft | null) => void
  importPumpRoomDrawing: (file: File) => Promise<void>
  removePumpRoomDrawing: () => void
  setPumpRoomAlignment: (a: DrawingAlignment | null) => void
  /** Draw the pump room polygon (flat, pump room drawing units) on the pump room level. */
  setPumpRoomPolygon: (polygon: number[], levelId?: Id) => void
  setTankPolygon: (polygon: number[]) => void
  setTankWallEdge: (edge: 'auto' | number) => void
  /** Move / rotate equipment (null removes the override); `record` false while dragging. */
  setEquipmentOverride: (tag: string, o: EquipmentOverride | null) => void
  resetEquipmentOverrides: () => void
  undoOverride: () => void
  /** Earlier and later projects (every edit of the tree or a drawing). */
  past: FireProject[]
  future: FireProject[]
  undo: () => void
  redo: () => void
  /** Stores a project made by a drag on the canvas. */
  commitProject: (project: FireProject) => void
  /** Rotate the selected equipment 90 degrees about its centre. */
  rotatePrSelected: () => void
  /** Drop the override of the selected equipment. */
  resetPrSelected: () => void
  /** Fit the NFPA 20 layout again (drops the stored pose). */
  refitPumpRoom: () => void
  showPumpRoomAt: (xMm: number, yMm: number) => void
  showLevelAt: (levelId: Id, x: number, y: number) => void

  select: (s: Selection) => void
  setTool: (t: FireTool) => void
  clearError: () => void
  setError: (msg: string) => void

  newProject: () => void
  updateInfo: (patch: Partial<FireProject['info']>) => void
  /** Prices do not change the design and are not part of the undo history. */
  setPricing: (pricing: ServicePricing) => void
  updateBuilding: (patch: Partial<BuildingInfo>) => void

  addLevel: (spec: {
    name: string
    elevationM: number
    floorToFloorM?: number
    isRoof?: boolean
  }) => Id | null
  updateLevel: (levelId: Id, patch: Parameters<typeof M.updateLevel>[2]) => void
  removeLevel: (levelId: Id) => void
  makeTypical: (ownerId: Id, coveredIds: Id[]) => void
  removeFromTypical: (levelId: Id) => void

  importDrawing: (levelId: Id, file: File) => Promise<void>
  /** Plan taken from another discipline, mm, y up. */
  setPlan: (levelId: Id, plan: { fileName: string; entities: DxfEntity[]; blocks?: DxfEntity[]; sure: boolean }) => void
  calibrate: (
    levelId: Id,
    a: { x: number; y: number },
    b: { x: number; y: number },
    realLengthM: number
  ) => void
  confirmScale: (levelId: Id) => void

  addRoom: (
    levelId: Id,
    spec: { polygon: number[]; name?: string; roomTypeId?: string }
  ) => Id | null
  /** Rooms and stairs read from the drawing, in one step. */
  addFoundRooms: (levelId: Id, rooms: { polygon: number[]; name: string; roomTypeId?: string }[], stairs: number[][]) => void
  updateRoom: (levelId: Id, roomId: Id, patch: M.RoomPatch) => void
  removeRoom: (levelId: Id, roomId: Id) => void
  addStairArea: (
    levelId: Id,
    spec: { polygon: number[]; tag?: string; servesRoof?: boolean }
  ) => Id | null
  updateStairArea: (
    levelId: Id,
    stairId: Id,
    patch: Partial<Pick<StairArea, 'tag' | 'polygon' | 'servesRoof'>>
  ) => void
  removeStairArea: (levelId: Id, stairId: Id) => void
  /** Routing obstacles (sub-project 7). */
  setRoutingSettings: (patch: Partial<RoutingSettings>) => void
  addNoGoArea: (levelId: Id, polygon: number[], label?: string) => Id | null
  removeNoGoArea: (levelId: Id, areaId: Id) => void
  /** Manual FDC point on a level; null returns to the automatic point. */
  setFdc: (levelId: Id, pt: { x: number; y: number } | null) => void

  addSystem: (target: Id | 'pumpRoom', spec: NewFireSystem) => Id | null
  removeSystem: (target: Id | 'pumpRoom', systemId: Id) => void
  renameSystem: (target: Id | 'pumpRoom', systemId: Id, name: string) => void

  /** Pump room / tank drawn on a level (one of each per project). */
  setPumpRoom: (levelId: Id, rect: RectPlacement) => void
  updatePumpRoom: (patch: Parameters<typeof M.updatePumpRoom>[1]) => void
  removePumpRoom: () => void
  setTank: (levelId: Id, rect: RectPlacement, opts?: Parameters<typeof M.setTank>[3]) => void
  updateTank: (patch: Parameters<typeof M.updateTank>[1]) => void
  removeTank: () => void

  /** Sprinkler heads (sub-project 3). */
  addHead: (levelId: Id, roomId: Id, pt: { x: number; y: number }) => Id | null
  moveHead: (levelId: Id, roomId: Id, headId: Id, pt: { x: number; y: number }) => void
  removeHead: (levelId: Id, roomId: Id, headId: Id) => void
  regenerateRoomHeads: (levelId: Id, roomId: Id) => void
  /** Head rule overrides of a room; heads are re-laid when none is manual, otherwise flagged stale. */
  setHeadOverrides: (levelId: Id, roomId: Id, overrides: HeadOverrides | undefined) => void
  /** Floor valve riser point inside a stair area; null returns to the automatic point. */
  setRiserPoint: (levelId: Id, pt: { x: number; y: number } | null) => void

  /** Gaseous agents drawn on the level (sub-project 10). CO2 on an occupied room shows a warning (protection is still set). */
  assignAgent: (levelId: Id, roomId: Id, kind: M.AgentAssignKind) => boolean
  addAgentEnclosure: (levelId: Id, polygon: number[], kind: M.AgentAssignKind) => Id | null
  setAgentCylinder: (levelId: Id, roomId: Id, pt: { x: number; y: number } | null) => void
  moveAgentNozzle: (levelId: Id, roomId: Id, index: number, pt: { x: number; y: number }) => void
  resetAgentLayout: (levelId: Id, roomId: Id) => void
  /** Portable extinguishers: the first use adds the level's extinguishers system; every edit materialises the layout. */
  addExtinguisher: (levelId: Id, pt: { x: number; y: number }) => Id | null
  moveExtinguisher: (levelId: Id, id: Id, pt: { x: number; y: number }) => void
  deleteExtinguisher: (levelId: Id, id: Id) => void
  setExtinguisherUnit: (levelId: Id, id: Id, unitId: string) => void
  resetExtinguishers: (levelId: Id) => void

  setFloorFinished: (levelId: Id, finished: boolean) => void
  setProjectFinished: (finished: boolean) => void

  saveProject: (saveAs?: boolean) => Promise<void>
  openProject: () => Promise<void>
  /** Open the text of a project file. Throws when it cannot be read. */
  loadJson: (json: string, path: string | null) => void
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

const AUTO_LAYER_COLORS = [
  '#94a3b8',
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#f87171',
  '#c084fc',
  '#f472b6',
  '#a78bfa',
  '#4ade80'
]

export function buildLayers(entities: DxfEntity[]): DxfLayerInfo[] {
  const layers = new Map<string, DxfLayerInfo>()
  let colorIdx = 0
  for (const ent of entities) {
    const name = ent.layer || '0'
    let l = layers.get(name)
    if (!l) {
      l = {
        name,
        color: ent.color || AUTO_LAYER_COLORS[colorIdx % AUTO_LAYER_COLORS.length],
        visible: true,
        count: 0
      }
      layers.set(name, l)
      colorIdx++
    }
    l.count++
  }
  return [...layers.values()]
}

/** Project-derived sheet data (sprinkler plans, riser, agent schedule); the same for the Drawings tab and the export package. */
export function projectDrawingExtras(proj: FireProject): DrawingExtras {
  try {
    return {
      sprinklerPlans: sprinklerPlanData(proj),
      systemRiser: systemRiserSheetData(proj),
      agentSchedule: projectAgentDesigns(proj)
    }
  } catch {
    return {}
  }
}

/** Install / clear the tree → engine-input resolver and recompute the fire design. */
function syncResolver(project: FireProject): void {
  const fire = useFireProtectionStore.getState()
  if (project.levels.length > 0) {
    fire.setInputResolver((input: FireDesignInput) =>
      treeToFireInput({ ...useFireProjectStore.getState().project, settings: input })
    )
    fire.setDrawingExtras(() => projectDrawingExtras(useFireProjectStore.getState().project))
  } else {
    fire.setInputResolver(null)
    fire.setDrawingExtras(null)
  }
  fire.setInput({})
}

// Floor finished generates the sprinkler floor piping (registered once, at module load).
const unregisterFloorHook = M.registerFloorFinishedHook(floorFinishedHook)
const unregisterAgentHook = M.registerFloorFinishedHook(agentFloorFinishedHook)
// Project finished generates the system riser and pressure check.
const unregisterRiserHook = M.registerProjectFinishedHook(riserProjectFinishedHook)
import.meta.hot?.dispose(() => {
  unregisterFloorHook()
  unregisterAgentHook()
  unregisterRiserHook()
})

export const useFireProjectStore = create<FireProjectState>((set, get) => {
  const remember = (
    before: FireProject,
    next: FireProject
  ): Partial<Pick<FireProjectState, 'past' | 'future'>> =>
    next === before ? {} : { past: [...get().past, before].slice(-60), future: [] }
  /** Go to an earlier or later project; the project form and the engine settings are not part of the history. */
  const travel = (from: 'past' | 'future', to: 'past' | 'future'): void => {
    const s = get()
    const target = s[from][s[from].length - 1]
    if (!target) return
    const cur = s.project
    const project = { ...target, info: cur.info, building: cur.building, settings: cur.settings, pricing: cur.pricing }
    const movedBack = target.pumpRoom.overrides !== cur.pumpRoom.overrides
    set({
      project,
      [from]: s[from].slice(0, -1),
      [to]: [...s[to], cur],
      overrideHistory: movedBack ? s.overrideHistory.slice(0, -1) : s.overrideHistory,
      dirty: true,
      lastError: null
    } as Partial<FireProjectState>)
    syncResolver(project)
  }
  /** Run a model operation; on success commit the new project, on failure show the error. */
  const apply = (fn: (p: FireProject) => FireProject): boolean => {
    try {
      const before = get().project
      const next = fn(before)
      set({ project: next, dirty: true, lastError: null, ...remember(before, next) })
      syncResolver(next)
      return true
    } catch (e) {
      set({ lastError: errMsg(e) })
      return false
    }
  }
  /** CO2 on a normally occupied room: NFPA 12-2018 §4.3 — show it at once (the protection stays set so the check is visible). */
  const warnIfCo2Occupied = (p: FireProject, levelId: Id, roomId: Id): void => {
    try {
      const d = liveAgentDesigns(p, levelId).find((x) => x.roomId === roomId)
      if (d?.normallyOccupied)
        set({
          lastError: 'CO2 not permitted in a normally occupied space — use FM-200 (NFPA 12)'
        })
    } catch {
      // no design yet: the checks panel reports it
    }
  }
  /** The level's extinguishers system, added on first use. */
  const ensureExtinguisherSystem = (p: FireProject, levelId: Id): FireProject => {
    const l = p.levels.find((x) => x.id === levelId)
    if (!l || l.systems.some((s) => s.kind === 'extinguishers')) return p
    return M.addSystem(p, levelId, { kind: 'extinguishers' }).project
  }
  /** Same, for operations that also return an id. */
  const applyWithId = (fn: (p: FireProject) => { project: FireProject; id: Id }): Id | null => {
    try {
      const before = get().project
      const r = fn(before)
      set({ project: r.project, dirty: true, lastError: null, ...remember(before, r.project) })
      syncResolver(r.project)
      return r.id
    } catch (e) {
      set({ lastError: errMsg(e) })
      return null
    }
  }

  return {
    project: M.createFireProject(),
    selection: { kind: 'project' },
    tool: 'select',
    filePath: null,
    dirty: false,
    lastError: null,
    prTool: 'select',
    prSelected: null,
    prLevelChoice: null,
    alignDraft: null,
    overrideHistory: [],
    past: [],
    future: [],
    pumpFocus: null,
    levelFocus: null,

    setPrTool: (prTool) =>
      set({ prTool, alignDraft: prTool === 'align' ? get().alignDraft : null }),
    setPrSelected: (prSelected) => set({ prSelected }),
    setPrLevelChoice: (prLevelChoice) => set({ prLevelChoice }),
    setAlignDraft: (alignDraft) => set({ alignDraft }),
    importPumpRoomDrawing: async (file) => {
      try {
        const lower = file.name.toLowerCase()
        const isDwg = lower.endsWith('.dwg')
        if (!isDwg && !lower.endsWith('.dxf')) {
          throw new Error('Choose a .dxf or .dwg drawing file.')
        }
        const parsed = isDwg
          ? await parseDwgBuffer(new Uint8Array(await file.arrayBuffer()))
          : parseDxfText(await file.text())
        if (parsed.entities.length === 0)
          throw new Error('The drawing contains no supported entities.')
        apply((p) =>
          M.setPumpRoomDrawing(p, {
            fileName: file.name,
            sourceFormat: isDwg ? 'dwg' : 'dxf',
            entities: parsed.entities,
            layers: buildLayers(parsed.entities),
            insUnits: parsed.insUnits ?? null
          })
        )
      } catch (e) {
        set({ lastError: `Could not import the pump room drawing: ${errMsg(e)}` })
      }
    },
    removePumpRoomDrawing: () => {
      apply((p) => M.setPumpRoomDrawing(p, null))
    },
    setPumpRoomAlignment: (a) => {
      if (apply((p) => M.setPumpRoomAlignment(p, a))) set({ alignDraft: null })
    },
    setPumpRoomPolygon: (polygon, levelId) => {
      const lid = levelId ?? pumpRoomLevelId(get().project, get().prLevelChoice)
      if (!lid) {
        set({ lastError: 'Add a level with a drawing first; the pump room is placed on a level.' })
        return
      }
      if (apply((p) => M.setPumpRoomPolygon(p, lid, polygon)))
        set({ overrideHistory: [], prSelected: null, prTool: 'select' })
    },
    setTankPolygon: (polygon) => {
      // the stored pose belongs to the old tank position: the layout is fitted again
      if (
        apply((p) => {
          const next = M.setTankPolygon(p, polygon)
          return next.pumpRoom.layoutPose ? M.updatePumpRoom(next, { layoutPose: null }) : next
        })
      )
        set({ prTool: 'select' })
    },
    setTankWallEdge: (edge) => {
      apply((p) => M.updatePumpRoom(p, { tankWallEdge: edge }))
    },
    setEquipmentOverride: (tag, o) => {
      const before = get().project.pumpRoom.overrides
      if (apply((p) => M.setEquipmentOverride(p, tag, o)))
        set((s) => ({ overrideHistory: [...s.overrideHistory, before].slice(-100) }))
    },
    resetEquipmentOverrides: () => {
      const before = get().project.pumpRoom.overrides
      if (Object.keys(before).length === 0) return
      if (apply((p) => M.resetEquipmentOverrides(p)))
        set((s) => ({ overrideHistory: [...s.overrideHistory, before].slice(-100) }))
    },
    undo: () => travel('past', 'future'),
    redo: () => travel('future', 'past'),
    commitProject: (project) => {
      apply(() => project)
    },
    undoOverride: () => {
      const hist = get().overrideHistory
      if (hist.length === 0) return
      const prev = hist[hist.length - 1]
      if (apply((p) => ({ ...p, pumpRoom: { ...p.pumpRoom, overrides: { ...prev } } })))
        set({ overrideHistory: hist.slice(0, -1) })
    },
    rotatePrSelected: () => {
      const tag = get().prSelected
      if (!tag || /^(DOOR|LVR)-\d+$/.test(tag)) return
      const cur = get().project.pumpRoom.overrides[tag] ?? { dxMm: 0, dyMm: 0, rotDeg: 0 }
      get().setEquipmentOverride(tag, {
        ...cur,
        rotDeg: ((cur.rotDeg + 90) % 360) as EquipmentOverride['rotDeg']
      })
    },
    resetPrSelected: () => {
      const tag = get().prSelected
      if (tag && get().project.pumpRoom.overrides[tag]) get().setEquipmentOverride(tag, null)
    },
    refitPumpRoom: () => {
      apply((p) => M.updatePumpRoom(p, { layoutPose: null }))
    },
    showPumpRoomAt: (xMm, yMm) => {
      useFireProtectionStore.getState().setActiveView('project')
      set({ selection: { kind: 'pumpRoom' }, pumpFocus: { xMm, yMm, nonce: Date.now() } })
    },
    showLevelAt: (levelId, x, y) => {
      useFireProtectionStore.getState().setActiveView('project')
      set({
        selection: { kind: 'level', levelId },
        levelFocus: { levelId, x, y, nonce: Date.now() }
      })
    },

    select: (selection) => set({ selection }),
    setTool: (tool) => set({ tool }),
    clearError: () => set({ lastError: null }),
    setError: (lastError) => set({ lastError }),

    newProject: () => {
      const project = M.createFireProject()
      set({
        project,
        selection: { kind: 'project' },
        tool: 'select',
        filePath: null,
        lastError: null,
        prTool: 'select',
        prSelected: null,
        prLevelChoice: null,
        alignDraft: null,
        overrideHistory: [],
        past: [],
        future: []
      })
      syncResolver(project)
      set({ dirty: false })
    },

    setPricing: (pricing) => set({ project: { ...get().project, pricing }, dirty: true }),
    updateInfo: (patch) => {
      const project = get().project
      const next = { ...project, info: { ...project.info, ...patch } }
      set({ project: next, dirty: true })
      // The engine form mirrors the project identity fields.
      const sync: Partial<FireDesignInput> = {}
      if (patch.name !== undefined) sync.projectName = patch.name
      if (patch.number !== undefined) sync.projectNumber = patch.number
      if (patch.designer !== undefined) sync.designer = patch.designer
      if (Object.keys(sync).length > 0) useFireProtectionStore.getState().setInput(sync)
    },
    updateBuilding: (patch) => {
      const project = get().project
      const next = { ...project, building: { ...project.building, ...patch } }
      set({ project: next, dirty: true })
      syncResolver(next)
    },

    addLevel: (spec) => {
      const id = applyWithId((p) => M.addLevel(p, spec))
      if (id) set({ selection: { kind: 'level', levelId: id } })
      return id
    },
    updateLevel: (levelId, patch) => {
      apply((p) => M.updateLevel(p, levelId, patch))
    },
    removeLevel: (levelId) => {
      if (apply((p) => M.removeLevel(p, levelId))) set({ selection: { kind: 'project' } })
    },
    makeTypical: (ownerId, coveredIds) => {
      apply((p) => M.makeTypical(p, ownerId, coveredIds))
    },
    removeFromTypical: (levelId) => {
      apply((p) => M.removeFromTypical(p, levelId))
    },

    importDrawing: async (levelId, file) => {
      try {
        const lower = file.name.toLowerCase()
        const isDwg = lower.endsWith('.dwg')
        if (!isDwg && !lower.endsWith('.dxf')) {
          throw new Error('Choose a .dxf or .dwg drawing file.')
        }
        const parsed = isDwg
          ? await parseDwgBuffer(new Uint8Array(await file.arrayBuffer()))
          : parseDxfText(await file.text())
        if (parsed.entities.length === 0)
          throw new Error('The drawing contains no supported entities.')
        apply((p) =>
          M.setDrawing(p, levelId, {
            fileName: file.name,
            sourceFormat: isDwg ? 'dwg' : 'dxf',
            entities: parsed.entities,
            blocks: parsed.blocks,
            layers: buildLayers(parsed.entities),
            insUnits: parsed.insUnits ?? null
          })
        )
      } catch (e) {
        set({ lastError: `Could not import the drawing: ${errMsg(e)}` })
      }
    },
    setPlan: (levelId, plan) => {
      apply((p) => M.setDrawing(p, levelId, {
        fileName: plan.fileName, sourceFormat: plan.fileName.toLowerCase().endsWith('.dwg') ? 'dwg' : 'dxf',
        entities: plan.entities, blocks: plan.blocks, layers: buildLayers(plan.entities), insUnits: plan.sure ? 4 : null
      }))
    },
    calibrate: (levelId, a, b, realLengthM) => {
      apply((p) => M.calibrateLevel(p, levelId, a, b, realLengthM))
    },
    confirmScale: (levelId) => {
      apply((p) => M.confirmScale(p, levelId))
    },

    addRoom: (levelId, spec) => {
      const id = applyWithId((p) => M.addRoom(p, levelId, spec))
      if (id) set({ selection: { kind: 'room', levelId, id } })
      return id
    },
    updateRoom: (levelId, roomId, patch) => {
      apply((p) => M.updateRoom(p, levelId, roomId, patch))
    },
    removeRoom: (levelId, roomId) => {
      if (apply((p) => M.removeRoom(p, levelId, roomId)))
        set({ selection: { kind: 'level', levelId } })
    },
    addFoundRooms: (levelId, rooms, stairs) => {
      apply((p) => M.addFoundRooms(p, levelId, rooms, stairs))
    },
    addStairArea: (levelId, spec) => {
      const id = applyWithId((p) => M.addStairArea(p, levelId, spec))
      if (id) set({ selection: { kind: 'stair', levelId, id } })
      return id
    },
    updateStairArea: (levelId, stairId, patch) => {
      apply((p) => M.updateStairArea(p, levelId, stairId, patch))
    },
    removeStairArea: (levelId, stairId) => {
      if (apply((p) => M.removeStairArea(p, levelId, stairId)))
        set({ selection: { kind: 'level', levelId } })
    },
    setRoutingSettings: (patch) => {
      apply((p) => M.setRoutingSettings(p, patch))
    },
    addNoGoArea: (levelId, polygon, label) => {
      const id = applyWithId((p) => M.addNoGoArea(p, levelId, polygon, label))
      if (id) set({ selection: { kind: 'nogo', levelId, id } })
      return id
    },
    removeNoGoArea: (levelId, areaId) => {
      if (apply((p) => M.removeNoGoArea(p, levelId, areaId)))
        set({ selection: { kind: 'level', levelId } })
    },
    setFdc: (levelId, pt) => {
      apply((p) => M.setFdc(p, levelId, pt))
    },

    addSystem: (target, spec) => {
      const id = applyWithId((p) => M.addSystem(p, target, spec))
      if (id)
        set({
          selection: { kind: 'system', levelId: target === 'pumpRoom' ? undefined : target, id }
        })
      return id
    },
    removeSystem: (target, systemId) => {
      if (apply((p) => M.removeSystem(p, target, systemId))) {
        set({
          selection:
            target === 'pumpRoom' ? { kind: 'pumpRoom' } : { kind: 'level', levelId: target }
        })
      }
    },
    renameSystem: (target, systemId, name) => {
      apply((p) => {
        const rename = (systems: FireSystem[]): FireSystem[] =>
          systems.map((s) => (s.id === systemId ? ({ ...s, name } as FireSystem) : s))
        if (target === 'pumpRoom') {
          return { ...p, pumpRoom: { ...p.pumpRoom, systems: rename(p.pumpRoom.systems) } }
        }
        const l = p.levels.find((x) => x.id === target)
        if (!l) throw new M.FireProjectError(`Unknown level "${target}".`)
        if (l.typicalOf !== null) {
          throw new M.FireProjectError(
            `Level "${l.name}" is covered by a typical floor and is read-only.`
          )
        }
        if (l.status === 'finished') {
          throw new M.FireProjectError(
            `Level "${l.name}" is finished; untick Floor finished to edit it.`
          )
        }
        return {
          ...p,
          levels: p.levels.map((x) => (x.id === target ? { ...x, systems: rename(x.systems) } : x))
        }
      })
    },

    setPumpRoom: (levelId, rect) => {
      if (apply((p) => M.setPumpRoom(p, levelId, rect)))
        set({ selection: { kind: 'pumpRoomRect', levelId } })
    },
    updatePumpRoom: (patch) => {
      apply((p) => M.updatePumpRoom(p, patch))
    },
    removePumpRoom: () => {
      const levelId = get().project.pumpRoom.levelId ?? undefined
      if (apply((p) => M.removePumpRoom(p)))
        set({ selection: levelId ? { kind: 'level', levelId } : { kind: 'pumpRoom' } })
    },
    setTank: (levelId, rect, opts) => {
      if (apply((p) => M.setTank(p, levelId, rect, opts)))
        set({ selection: { kind: 'tank', levelId } })
    },
    updateTank: (patch) => {
      apply((p) => M.updateTank(p, patch))
    },
    removeTank: () => {
      const levelId = get().project.tank?.levelId
      if (apply((p) => M.removeTank(p)))
        set({ selection: levelId ? { kind: 'level', levelId } : { kind: 'project' } })
    },

    addHead: (levelId, roomId, pt) => applyWithId((p) => M.addHead(p, levelId, roomId, pt)),
    moveHead: (levelId, roomId, headId, pt) => {
      apply((p) => M.moveHead(p, levelId, roomId, headId, pt))
    },
    removeHead: (levelId, roomId, headId) => {
      apply((p) => M.removeHead(p, levelId, roomId, headId))
    },
    regenerateRoomHeads: (levelId, roomId) => {
      apply((p) => M.regenerateRoomHeads(p, levelId, roomId))
    },
    setHeadOverrides: (levelId, roomId, overrides) => {
      apply((p) => {
        const l = p.levels.find((x) => x.id === levelId)
        if (!l) throw new M.FireProjectError(`Unknown level "${levelId}".`)
        if (l.typicalOf !== null) {
          throw new M.FireProjectError(
            `Level "${l.name}" is covered by a typical floor and is read-only.`
          )
        }
        if (l.status === 'finished') {
          throw new M.FireProjectError(
            `Level "${l.name}" is finished; untick Floor finished to edit it.`
          )
        }
        const room = l.rooms.find((r) => r.id === roomId)
        if (!room) throw new M.FireProjectError(`Unknown room "${roomId}" on level "${l.name}".`)
        const clean = overrides && Object.keys(overrides).length > 0 ? overrides : undefined
        const rest = { ...room }
        delete rest.headOverrides
        const next = clean ? { ...rest, headOverrides: clean } : rest
        const withRoom: FireProject = {
          ...p,
          levels: p.levels.map((x) =>
            x.id === levelId ? { ...x, rooms: x.rooms.map((r) => (r.id === roomId ? next : r)) } : x
          )
        }
        if (next.sprinklers.some((h) => h.manual)) {
          return {
            ...withRoom,
            levels: withRoom.levels.map((x) =>
              x.id === levelId
                ? {
                    ...x,
                    rooms: x.rooms.map((r) => (r.id === roomId ? { ...r, headsStale: true } : r))
                  }
                : x
            )
          }
        }
        return M.regenerateRoomHeads(withRoom, levelId, roomId)
      })
    },
    setRiserPoint: (levelId, pt) => {
      apply((p) => M.setRiserPoint(p, levelId, pt))
    },

    assignAgent: (levelId, roomId, kind) => {
      if (!apply((p) => M.assignAgentToRoom(p, levelId, roomId, kind))) return false
      if (kind === 'co2') warnIfCo2Occupied(get().project, levelId, roomId)
      return true
    },
    addAgentEnclosure: (levelId, polygon, kind) => {
      const id = applyWithId((p) => M.addAgentEnclosure(p, levelId, polygon, kind))
      if (id && kind === 'co2') warnIfCo2Occupied(get().project, levelId, id)
      return id
    },
    setAgentCylinder: (levelId, roomId, pt) => {
      apply((p) => M.setAgentCylinder(p, levelId, roomId, pt))
    },
    moveAgentNozzle: (levelId, roomId, index, pt) => {
      apply((p) => M.moveAgentNozzle(p, levelId, roomId, index, pt))
    },
    resetAgentLayout: (levelId, roomId) => {
      apply((p) => M.resetAgentLayout(p, levelId, roomId))
    },
    addExtinguisher: (levelId, pt) =>
      applyWithId((p) => M.addExtinguisher(ensureExtinguisherSystem(p, levelId), levelId, pt)),
    moveExtinguisher: (levelId, id, pt) => {
      apply((p) => M.moveExtinguisher(p, levelId, id, pt))
    },
    deleteExtinguisher: (levelId, id) => {
      if (apply((p) => M.deleteExtinguisher(p, levelId, id))) {
        const sel = get().selection
        if (sel.kind === 'extinguisher' && sel.id === id)
          set({ selection: { kind: 'level', levelId } })
      }
    },
    setExtinguisherUnit: (levelId, id, unitId) => {
      apply((p) => M.setExtinguisherUnit(p, levelId, id, unitId))
    },
    resetExtinguishers: (levelId) => {
      if (apply((p) => M.resetExtinguishers(p, levelId))) {
        const sel = get().selection
        if (sel.kind === 'extinguisher') set({ selection: { kind: 'level', levelId } })
      }
    },

    setFloorFinished: (levelId, finished) => {
      apply((p) => M.setFloorFinished(p, levelId, finished))
    },
    setProjectFinished: (finished) => {
      apply((p) => M.setProjectFinished(p, finished))
    },

    saveProject: async (saveAs) => {
      try {
        const st = get()
        const settings = useFireProtectionStore.getState().input
        const project: FireProject = {
          ...st.project,
          settings: {
            ...settings,
            projectName: st.project.info.name,
            projectNumber: st.project.info.number,
            designer: st.project.info.designer
          }
        }
        const res = await saveProjectFile(
          serializeFireProject(project),
          project.info.name || 'fire-project',
          saveAs ? null : st.filePath
        )
        if (res.ok) {
          set({ project, filePath: res.path ?? st.filePath, dirty: false, lastError: null })
        } else if (res.error !== 'cancelled') {
          set({ lastError: `Could not save the project: ${res.error ?? 'unknown error'}` })
        }
      } catch (e) {
        set({ lastError: `Could not save the project: ${errMsg(e)}` })
      }
    },
    loadJson: (json, path) => {
      // Files saved by an older app: rebuild generated data whose shape has changed
      const project = upgradeGeneratedData(parseFireProjectFile(json))
      const settings: FireDesignInput = {
        ...project.settings,
        projectName: project.info.name,
        projectNumber: project.info.number,
        designer: project.info.designer
      }
      set({
        project,
        selection: { kind: 'project' },
        tool: 'select',
        filePath: path,
        lastError: null,
        prTool: 'select',
        prSelected: null,
        prLevelChoice: null,
        alignDraft: null,
        overrideHistory: [],
        past: [],
        future: []
      })
      syncResolver(project)
      useFireProtectionStore.getState().replaceProjectSettings(settings)
      set({ dirty: false })
    },
    openProject: async () => {
      try {
        const res = await openProjectFile()
        if (!res.ok) {
          if (res.error !== 'cancelled')
            set({ lastError: `Could not open the project: ${res.error ?? 'unknown error'}` })
          return
        }
        get().loadJson(res.json ?? '', res.path ?? null)
      } catch (e) {
        set({ lastError: errMsg(e) })
      }
    }
  }
})

// Editing the engine form (hazard, pump set, tank, ...) makes the project dirty as well.
useFireProtectionStore.subscribe((s, prev) => {
  if (s.input !== prev.input && !useFireProjectStore.getState().dirty) {
    useFireProjectStore.setState({ dirty: true })
  }
})

/** The result was designed from the pump room outline the project holds now (not a stale result). */
function resultMatchesPumpRoom(
  project: FireProject,
  outline: NonNullable<FireDesignInput['pumpRoomOutline']>
): boolean {
  const poly = roomPolygonUnits(project)
  const lid = project.pumpRoom.levelId
  if (!poly || !lid) return false
  const l = project.levels.find((x) => x.id === lid)
  if (!l) return false
  let mpu = 0.001
  try {
    mpu = M.resolveLevel(project, lid).drawing?.metresPerUnit ?? 0.001
  } catch {
    /* default scale */
  }
  const mm = mpu * 1000
  if (outline.polygonMm.length !== poly.length) return false
  for (let i = 0; i < poly.length; i++) {
    if (Math.abs(outline.polygonMm[i][0] - poly[i][0] * mm) > 0.5) return false
    if (Math.abs(outline.polygonMm[i][1] - poly[i][1] * mm) > 0.5) return false
  }
  if (outline.tankWallEdge !== project.pumpRoom.tankWallEdge) return false
  const tank = tankPolygonUnits(project)
  if ((outline.tankPolygonMm?.length ?? 0) !== (tank?.length ?? 0)) return false
  return JSON.stringify(outline.overrides) === JSON.stringify(project.pumpRoom.overrides)
}

// The fitter's pose is stored on the pump room the first time (the layout then stays put until Re-fit or a new polygon).
useFireProtectionStore.subscribe((s, prev) => {
  if (s.result === prev.result || !s.result) return
  const st = useFireProjectStore.getState()
  const pr = st.project.pumpRoom
  const pose = s.result.room.pose
  const outline = s.result.input.pumpRoomOutline
  if (!pose || !outline || pr.layoutPose || !pr.roomPolygon) return
  if (!resultMatchesPumpRoom(st.project, outline)) return
  try {
    const next = M.updatePumpRoom(st.project, { layoutPose: pose })
    useFireProjectStore.setState({ project: next })
    syncResolver(next)
  } catch {
    // finished project: the pose stays unstored
  }
})
