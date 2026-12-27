/** Plumbing project: one immutable project object, undo by keeping the earlier ones, design made again after each change. */
import { create } from 'zustand'
import type { BoundingBox, DxfEntity } from './projectStore'
import { guessCadUnit, placeUnderlay, rescaleUnderlay, type CadUnit } from '../engine/hvacProject/underlay'
import { designPlumbing } from '../engine/plumbing/design'
import { chamberPoints } from '../engine/plumbing/drainage'
import { choiceOf, roomPoints } from '../engine/plumbing/plantRoom'
import { plantIds } from '../engine/plumbing/moveParts'
import { newLevel, newProject, parsePlumbing, plId, serializePlumbing } from '../engine/plumbing/plumbingFile'
import type { Fixture, FixtureType, PlantChoice, PlantKind, PlLevel, PlSettings, PlSite, PlumbingDesign, PlumbingProject } from '../engine/plumbing/plTypes'
import type { ServicePricing } from '../engine/pricing/servicePricing'
import { openProjectFile, saveProjectFile } from '../fire/project/projectFileIO'

export type PlStep = 'project' | 'plans' | 'design' | 'drawings' | 'cost'
export type PlTool =
  | { kind: 'select' | 'shaft' | 'guide-water' | 'guide-drain' | 'chamber' | 'sewer' | 'groundTank' | 'roofTank' | 'sump' | 'align' | 'outfall' | 'interceptor' | 'room-ground' | 'room-roof' }
  | { kind: 'fixture'; type: FixtureType }
  | { kind: 'block'; id: string }

interface PlumbingState {
  project: PlumbingProject
  design: PlumbingDesign
  activeLevelId: string
  step: PlStep
  tool: PlTool
  /** Selected fixtures, shafts, guide points, chambers. */
  selection: string[]
  past: PlumbingProject[]
  future: PlumbingProject[]
  dirty: boolean
  filePath: string | null
  fileError: string | null

  setStep: (step: PlStep) => void
  setTool: (tool: PlTool) => void
  setSelection: (ids: string[]) => void
  setActiveLevel: (id: string) => void
  change: (fn: (p: PlumbingProject) => PlumbingProject) => void
  setInfo: (v: Partial<PlumbingProject>) => void
  /** Prices do not change the design and are not part of the undo history. */
  setPricing: (pricing: ServicePricing) => void
  setSettings: (v: Partial<PlSettings>) => void
  setSite: (v: Partial<PlSite>) => void
  /** Room, place and material of a tank. */
  setPlant: (kind: PlantKind, v: Partial<PlantChoice>) => void
  updateLevel: (id: string, v: Partial<PlLevel>) => void
  addLevel: (position: 'below' | 'above', use?: PlLevel['use']) => void
  copyLevel: (id: string) => void
  /** Copy fixtures, guide points and plan of a level to another one. */
  copyLayout: (from: string, to: string) => void
  deleteLevel: (id: string) => void
  importUnderlay: (parsed: { entities: DxfEntity[]; blocks?: DxfEntity[]; bbox: BoundingBox; insUnits: number | null }, fileName: string) => void
  setUnderlayUnit: (unit: CadUnit) => void
  moveUnderlay: (dx: number, dy: number) => void
  /** Fixtures and shafts read from the floor plan. Those already there stay as they are. */
  addFound: (fixtures: Omit<Fixture, 'id'>[], shafts: { x: number; y: number }[]) => void
  removeSelected: () => void
  undo: () => void
  redo: () => void
  newProject: () => void
  loadProject: (p: PlumbingProject, path?: string | null) => void
  saveProject: (saveAs?: boolean) => Promise<void>
  openProject: () => Promise<void>
}

const first = newProject()
const firstOccupied = (p: PlumbingProject): string => (p.levels.find((l) => !l.below) ?? p.levels[0]).id

export const usePlumbingStore = create<PlumbingState>((set, get) => {
  const apply = (project: PlumbingProject, extra: Partial<PlumbingState> = {}): void => {
    const activeLevelId = project.levels.some((l) => l.id === get().activeLevelId) ? get().activeLevelId : firstOccupied(project)
    try {
      set({ project, design: designPlumbing(project), dirty: true, activeLevelId, ...extra })
    } catch (e) {
      set({ fileError: `The change was not made: ${e instanceof Error ? e.message : String(e)}` })
    }
  }
  const change: PlumbingState['change'] = (fn) => {
    const { project, past } = get()
    const next = fn(project)
    if (next !== project) apply(next, { past: [...past.slice(-59), project], future: [], fileError: null })
  }
  const active = (): PlLevel => get().project.levels.find((l) => l.id === get().activeLevelId)!
  const level = (id: string, v: Partial<PlLevel>): void => change((p) => ({ ...p, levels: p.levels.map((l) => (l.id === id ? { ...l, ...v } : l)) }))
  return {
    project: first,
    design: designPlumbing(first),
    activeLevelId: firstOccupied(first),
    step: 'project',
    tool: { kind: 'select' },
    selection: [],
    past: [],
    future: [],
    dirty: false,
    filePath: null,
    fileError: null,

    setStep: (step) => set({ step }),
    setTool: (tool) => set({ tool, selection: [] }),
    setSelection: (selection) => set({ selection }),
    setActiveLevel: (activeLevelId) => set({ activeLevelId, selection: [] }),
    change,
    setInfo: (v) => change((p) => ({ ...p, ...v })),
    setPricing: (pricing) => set({ project: { ...get().project, pricing }, dirty: true }),
    setSettings: (v) => change((p) => ({ ...p, settings: { ...p.settings, ...v } })),
    setSite: (v) => change((p) => ({ ...p, site: { ...p.site, ...v } })),
    setPlant: (kind, v) => change((p) => ({ ...p, site: { ...p.site, plant: { ...p.site.plant, [kind]: { ...p.site.plant?.[kind], ...v } } } })),
    updateLevel: level,
    addLevel: (position, use = position === 'below' ? 'garage' : 'occupied') => {
      const p = get().project
      const n = p.levels.filter((l) => l.below).length
      const made = position === 'below'
        ? newLevel(`Basement ${n + 1}`, { below: true, use, floorToFloor: 3.2, areaM2: use === 'garage' ? 500 : 0 })
        : newLevel(use === 'roof' ? 'Roof' : `Floor ${p.levels.length - n}`, { use, publicUse: p.levels.some((l) => l.publicUse), areaM2: use === 'roof' ? 300 : 0 })
      const roof = p.levels.findIndex((l) => l.use === 'roof')
      const levels = position === 'below' ? [made, ...p.levels] : roof >= 0 && use !== 'roof' ? [...p.levels.slice(0, roof), made, ...p.levels.slice(roof)] : [...p.levels, made]
      change((q) => ({ ...q, levels }))
      set({ activeLevelId: made.id, selection: [] })
    },
    copyLevel: (id) => {
      const src = get().project.levels.find((l) => l.id === id)
      if (!src) return
      const made: PlLevel = { ...src, id: plId(), name: `${src.name} copy`, count: 1, fixtures: src.fixtures.map((f) => ({ ...f, id: plId() })), guides: src.guides.map((g) => ({ ...g, id: plId() })) }
      change((p) => ({ ...p, levels: p.levels.flatMap((l) => (l.id === id ? (l.below ? [made, l] : [l, made]) : [l])) }))
      set({ activeLevelId: made.id, selection: [] })
    },
    copyLayout: (from, to) => {
      const src = get().project.levels.find((l) => l.id === from)
      if (src && from !== to) level(to, { fixtures: src.fixtures.map((f) => ({ ...f, id: plId() })), guides: src.guides.map((g) => ({ ...g, id: plId() })), underlay: get().project.levels.find((l) => l.id === to)?.underlay ?? src.underlay })
    },
    deleteLevel: (id) => change((p) => (p.levels.length > 1 ? { ...p, levels: p.levels.filter((l) => l.id !== id) } : p)),

    importUnderlay: (parsed, fileName) => {
      if (parsed.entities.length === 0) throw new Error('The file has no lines to show.')
      const { unit, sure } = guessCadUnit(parsed.insUnits, parsed.bbox)
      const placed = placeUnderlay(parsed.entities, parsed.bbox, unit, 1)
      const layers = Object.fromEntries([...new Set(placed.entities.map((e) => e.layer || '0'))].map((name) => [name, { name, visible: true, count: placed.entities.filter((e) => (e.layer || '0') === name).length }]))
      level(active().id, { underlay: { fileName, unit, sure, entities: placed.entities, blocks: parsed.blocks && placeUnderlay(parsed.blocks, parsed.bbox, unit, 1).entities, bbox: placed.bbox, layers } })
    },
    setUnderlayUnit: (unit) => {
      const u = active().underlay
      if (!u) return
      const r = rescaleUnderlay(u.entities, u.bbox, u.unit, unit)
      level(active().id, { underlay: { ...u, unit, sure: true, entities: r.entities, blocks: u.blocks && rescaleUnderlay(u.blocks, u.bbox, u.unit, unit).entities, bbox: r.bbox } })
    },
    moveUnderlay: (dx, dy) => {
      const u = active().underlay
      if (!u) return
      const move = (list: DxfEntity[]): DxfEntity[] => list.map((e) => ({ ...e, ...(e.x === undefined ? {} : { x: e.x + dx }), ...(e.y === undefined ? {} : { y: e.y + dy }), ...(e.points ? { points: e.points.map((v, i) => v + (i % 2 ? dy : dx)) } : {}) }))
      level(active().id, { underlay: { ...u, entities: move(u.entities), blocks: u.blocks && move(u.blocks), bbox: { minX: u.bbox.minX + dx, maxX: u.bbox.maxX + dx, minY: u.bbox.minY + dy, maxY: u.bbox.maxY + dy } } })
    },
    addFound: (fixtures, shafts) => change((p) => {
      const l = active()
      const near = (a: { x: number; y: number }, b: { x: number; y: number }, d: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) < d
      const items = fixtures.filter((q) => !l.fixtures.some((f) => f.type === q.type && near(f, q, 0.3))).map((q) => ({ ...q, id: plId() }))
      let n = Math.max(0, ...p.shafts.map((q) => parseInt(q.tag.replace(/\D/g, '')) || 0))
      const more = shafts.filter((q) => !p.shafts.some((t) => near(t, q, 1))).map((q) => ({ id: plId(), tag: `SH-${++n}`, x: q.x, y: q.y }))
      if (items.length + more.length === 0) return p
      return { ...p, shafts: [...p.shafts, ...more], levels: p.levels.map((q) => (q.id === l.id ? { ...q, fixtures: [...q.fixtures, ...items] } : q)) }
    }),
    removeSelected: () => {
      const gone = new Set(get().selection)
      if (gone.size === 0) return
      /** Rooms and tanks go back to the automatic place; a corner goes out of the outline. */
      const plant = (p: PlumbingProject): PlSite['plant'] => {
        const out = { ...p.site.plant }
        for (const k of ['ground', 'roof'] as const) {
          const c = choiceOf(p, k)
          if (gone.has(plantIds.room(k))) out[k] = { ...out[k], outline: null, tank: null, rot: null }
          else if (gone.has(plantIds.tank(k))) out[k] = { ...out[k], tank: null, rot: null }
          else {
            const left = roomPoints(c).filter((_, i) => !gone.has(plantIds.corner(k, i)))
            if (c.outline && left.length >= 3 && left.length * 2 < c.outline.length) out[k] = { ...out[k], outline: left.flatMap((q) => [q.x, q.y]) }
          }
        }
        return out
      }
      change((p) => ({
        ...p,
        shafts: p.shafts.filter((q) => !gone.has(q.id)),
        levels: p.levels.map((l) => ({
          ...l,
          fixtures: l.fixtures.filter((q) => !gone.has(q.id)).map((q) => (q.shaftId && gone.has(q.shaftId) ? { ...q, shaftId: undefined } : q)),
          guides: l.guides.filter((q) => !gone.has(q.id))
        })),
        site: {
          ...p.site,
          chambers: chamberPoints(p).some((q) => gone.has(q.id)) ? chamberPoints(p).filter((q) => !gone.has(q.id)) : p.site.chambers,
          plant: plant(p),
          leaders: Object.fromEntries(Object.entries(p.site.leaders ?? {}).filter(([id]) => !gone.has(plantIds.leader(id)))),
          ...Object.fromEntries((['sewer', 'groundTank', 'roofTank', 'sump', 'interceptor', 'outfall'] as const).filter((k) => gone.has(k)).map((k) => [k, null]))
        }
      }))
      set({ selection: [] })
    },
    undo: () => {
      const { past, future, project } = get()
      if (past.length) apply({ ...past[past.length - 1], pricing: project.pricing }, { past: past.slice(0, -1), future: [project, ...future], selection: [] })
    },
    redo: () => {
      const { past, future, project } = get()
      if (future.length) apply({ ...future[0], pricing: project.pricing }, { past: [...past, project], future: future.slice(1), selection: [] })
    },
    newProject: () => get().loadProject(newProject()),
    loadProject: (project, path = null) => set({ project, design: designPlumbing(project), activeLevelId: firstOccupied(project), past: [], future: [], selection: [], tool: { kind: 'select' }, dirty: false, filePath: path, fileError: null }),
    saveProject: async (saveAs) => {
      const { project, filePath } = get()
      try {
        const res = await saveProjectFile(serializePlumbing(project), project.name || 'plumbing-project', saveAs ? null : filePath, 'plumbing')
        if (res.ok) set({ filePath: res.path ?? filePath, dirty: get().project !== project, fileError: null })
        else if (res.error !== 'cancelled') set({ fileError: `Could not save the project: ${res.error ?? 'unknown error'}` })
      } catch (e) {
        set({ fileError: `Could not save the project: ${e instanceof Error ? e.message : String(e)}` })
      }
    },
    openProject: async () => {
      try {
        const res = await openProjectFile('plumbing')
        if (res.ok) get().loadProject(parsePlumbing(res.json ?? ''), res.path ?? null)
        else if (res.error !== 'cancelled') set({ fileError: `Could not open the project: ${res.error ?? 'unknown error'}` })
      } catch (e) {
        set({ fileError: e instanceof Error ? e.message : String(e) })
      }
    }
  }
})
