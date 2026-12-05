/**
 * Fire project store: wraps the pure model functions (engine/fireProtection/project) for the UI.
 * Every action catches model errors into `lastError`, so a refused operation never crashes the app.
 */
import { create } from 'zustand'
import type { DxfEntity, DxfLayerInfo } from './projectStore'
import { useFireProtectionStore } from './fireProtectionStore'
import type { FireDesignInput } from '../engine/fireProtection/fpTypes'
import type {
  BuildingInfo,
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
import { upgradeGeneratedData } from '../engine/fireProtection/project/upgradeGenerated'

export type SelectionKind =
  'project' | 'pumpRoom' | 'pumpRoomRect' | 'tank' | 'level' | 'room' | 'stair' | 'nogo' | 'system'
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
  | 'calibrate'
  | 'pumproom'
  | 'tank'

interface FireProjectState {
  project: FireProject
  selection: Selection
  tool: FireTool
  filePath: string | null
  dirty: boolean
  lastError: string | null

  select: (s: Selection) => void
  setTool: (t: FireTool) => void
  clearError: () => void
  setError: (msg: string) => void

  newProject: () => void
  updateInfo: (patch: Partial<FireProject['info']>) => void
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

  setFloorFinished: (levelId: Id, finished: boolean) => void
  setProjectFinished: (finished: boolean) => void

  saveProject: (saveAs?: boolean) => Promise<void>
  openProject: () => Promise<void>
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
  /** Run a model operation; on success commit the new project, on failure show the error. */
  const apply = (fn: (p: FireProject) => FireProject): boolean => {
    try {
      const next = fn(get().project)
      set({ project: next, dirty: true, lastError: null })
      syncResolver(next)
      return true
    } catch (e) {
      set({ lastError: errMsg(e) })
      return false
    }
  }
  /** Same, for operations that also return an id. */
  const applyWithId = (fn: (p: FireProject) => { project: FireProject; id: Id }): Id | null => {
    try {
      const r = fn(get().project)
      set({ project: r.project, dirty: true, lastError: null })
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
        lastError: null
      })
      syncResolver(project)
      set({ dirty: false })
    },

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
            layers: buildLayers(parsed.entities),
            insUnits: parsed.insUnits ?? null
          })
        )
      } catch (e) {
        set({ lastError: `Could not import the drawing: ${errMsg(e)}` })
      }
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
    openProject: async () => {
      try {
        const res = await openProjectFile()
        if (!res.ok) {
          if (res.error !== 'cancelled')
            set({ lastError: `Could not open the project: ${res.error ?? 'unknown error'}` })
          return
        }
        // Files saved by an older app: rebuild generated data whose shape has changed
        const project = upgradeGeneratedData(parseFireProjectFile(res.json ?? ''))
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
          filePath: res.path ?? null,
          lastError: null
        })
        syncResolver(project)
        useFireProtectionStore.getState().replaceProjectSettings(settings)
        set({ dirty: false })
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
