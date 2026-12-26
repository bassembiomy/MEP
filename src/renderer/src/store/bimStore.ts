/** Settings of the building model: levels, heights of the layers, shifts, reviews of clashes. The model itself is made from the three projects. */
import { headsMoved, standpipesMoved } from '../engine/bim/moveHeads'
import { withPlaces } from '../engine/bim/places'
import { create } from 'zustand'
import { type BimSettings, type BimSources, type DiscKey, keepLinks, levelsFromProjects, setHeight, storeyKey, withMissing } from '../engine/bim/bimLevels'
import type { BimLevel } from '../engine/bim/bimTypes'
import { JobStopped, bimJob, stopBimJob } from '../bim/bimClient'
import { parseBimFile, serializeBimFile } from '../engine/bim/bimFile'
import { serializeFireProject } from '../engine/fireProtection/project/projectFile'
import { serializeHvacProject } from '../engine/hvacProject/hvacProjectFile'
import { parsePlumbing, serializePlumbing } from '../engine/plumbing/plumbingFile'
import { openProjectFile, saveProjectFile } from '../fire/project/projectFileIO'
import { useFireProjectStore } from './fireProjectStore'
import { usePlumbingStore } from './plumbingStore'
import { allLevels, useProjectStore } from './projectStore'

export type BimStep = 'levels' | 'model' | 'clashes' | 'drawings' | 'cost'
export const defaultBimSettings = (): BimSettings => ({ levels: [], shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} })

interface BimState {
  /** `levels` stays empty until the user changes one: until then they follow the projects. */
  settings: BimSettings
  step: BimStep
  /** Clash shown in the model. */
  clash: string | null
  dirty: boolean
  filePath: string | null
  message: { text: string; bad: boolean } | null
  /** Part of the coordination that is done, 0 to 1; null when it does not run. */
  coordinating: number | null
  setStep: (step: BimStep) => void
  setClash: (key: string | null) => void
  change: (v: Partial<BimSettings>) => void
  setLevel: (id: string, v: Partial<BimLevel>) => void
  /** Puts a level of a discipline (storey number for plumbing) on a floor; null leaves it out of the building. */
  link: (id: string, disc: DiscKey, to: string | number | null) => void
  setHeight: (id: string, height: number) => void
  /** Same heights and layers for every floor above this one, without the roof. */
  copyUp: (id: string) => void
  relink: () => void
  review: (key: string, v: Partial<BimSettings['review'][string]>) => void
  autoCoordinate: () => Promise<void>
  stopCoordination: () => void
  /** Write the heights of the levels to the HVAC, fire and plumbing projects. */
  sendHeights: () => void
  save: (saveAs?: boolean) => Promise<void>
  open: () => Promise<void>
}

export function bimSources(): BimSources {
  const h = useProjectStore.getState()
  const p = usePlumbingStore.getState()
  return { hvac: { project: h.project, levels: allLevels(h) }, fire: useFireProjectStore.getState().project, plumbing: { project: p.project, design: p.design } }
}
export const effectiveSettings = (s: BimSettings, src: BimSources): BimSettings => ({ ...s, levels: s.levels.length ? withMissing(keepLinks(s.levels, src, s.leftOut), src, s.leftOut) : levelsFromProjects(src) })
const DISCS: DiscKey[] = ['hvac', 'fire', 'plumbing']
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export const useBimStore = create<BimState>((set, get) => {
  const now = (): BimSettings => effectiveSettings(get().settings, bimSources())
  const change: BimState['change'] = (v) => set((s) => ({
    settings: { ...s.settings, ...v }, dirty: true,
    message: v.offsets && !Object.keys(v.offsets).length && Object.keys(s.settings.offsets).length ? { bad: false, text: 'The pipe offsets belonged to the old heights and were removed. Press Coordinate heights again when the heights are final.' } : null
  }))
  return {
    settings: defaultBimSettings(),
    step: 'levels',
    clash: null,
    dirty: false,
    filePath: null,
    message: null,
    coordinating: null,
    setStep: (step) => set({ step }),
    setClash: (clash) => set({ clash }),
    change,
    // offsets belong to the old heights
    setLevel: (id, v) => change({ levels: now().levels.map((l) => (l.id === id ? { ...l, ...v } : l)), offsets: {} }),
    link: (id, disc, to) => {
      const src = bimSources()
      const { levels, leftOut = [] } = now()
      const at = levels.find((l) => l.id === id)
      if (!at) return
      const old = at[disc] === '' || at[disc] === -1 ? null : at[disc]
      const put = (l: BimLevel, v: string | number | null): BimLevel => (disc === 'plumbing' ? { ...l, plumbing: v as number | null, plumbingOn: typeof v === 'number' && v >= 0 ? storeyKey(src, v) : undefined } : { ...l, [disc]: v })
      const key = (v: string | number): string => `${disc}:${disc === 'plumbing' ? storeyKey(src, v as number) : v}`
      // the two floors change places, so no level is lost
      const next = levels.map((l) => (l.id === id ? put(l, to ?? (disc === 'plumbing' ? -1 : '')) : to !== null && l[disc] === to ? put(l, old) : l))
      // a floor that gave its only level away is not a floor any more
      const bare = (l: BimLevel): boolean => l.id !== id && l[disc] === null && DISCS.every((d) => l[d] === null || l[d] === '' || l[d] === -1) && levels.some((o) => o.id === l.id && o[disc] === to)
      change({ levels: next.filter((l) => to === null || !bare(l)), offsets: {}, leftOut: to === null ? (old === null ? leftOut : [...leftOut, key(old)]) : leftOut.filter((k) => k !== key(to)) })
    },
    setHeight: (id, height) => change({ levels: setHeight(now().levels, id, height), offsets: {} }),
    copyUp: (id) => {
      let levels = now().levels
      const at = levels.findIndex((l) => l.id === id)
      const src = levels[at]
      const above = levels.slice(at + 1).filter((l) => !(l.id === levels[levels.length - 1].id && /roof/i.test(l.name)))
      for (const l of above) levels = setHeight(levels, l.id, src.height)
      const ids = new Set(above.map((l) => l.id))
      change({ levels: levels.map((l) => (ids.has(l.id) ? { ...l, slab: src.slab, beam: src.beam, ceiling: src.ceiling, order: src.order, fixed: src.fixed, shared: src.shared } : l)), offsets: {} })
    },
    relink: () => change({ levels: [], offsets: {}, leftOut: [] }),
    review: (key, v) => set((s) => ({ settings: { ...s.settings, review: { ...s.settings.review, [key]: { ...(s.settings.review[key] ?? { status: 'new' }), ...v } } }, dirty: true })),
    autoCoordinate: async () => {
      if (get().coordinating !== null) return
      const src = bimSources()
      const settings = now()
      const asked = get().settings
      set({ coordinating: 0, message: null })
      try {
        const r = await bimJob('coordinate', { settings }, src, { key: 'coordinate', progress: (coordinating) => set({ coordinating }) })
        const [a, b] = [bimSources(), get().settings]
        const moved = a.fire !== src.fire || a.plumbing.design !== src.plumbing.design || a.hvac.project !== src.hvac.project || a.hvac.levels.length !== src.hvac.levels.length || a.hvac.levels.some((l, i) => l.zones !== src.hvac.levels[i].zones || l.elevation !== src.hvac.levels[i].elevation)
        if (moved || (['levels', 'shift', 'clearance', 'offsets', 'supports'] as const).some((k) => b[k] !== asked[k])) {
          set({ message: { bad: true, text: 'The project changed while the heights were being coordinated, so the result was not used. Press Coordinate heights again.' } })
          return
        }
        change({ levels: r.settings.levels, offsets: r.settings.offsets, routes: r.settings.routes })
        const riser = r.riser
        if (riser) useProjectStore.setState((s) => ({ project: { ...s.project, condensateRiser: riser }, dirty: true }))
        const { rooms, outdoor, groundTank, sump, leaders, fire, chwRiser } = r.places ?? {}
        if (chwRiser) useProjectStore.setState((s) => ({ project: { ...s.project, chilledWater: { ...s.project.chilledWater, riser: chwRiser } }, dirty: true }))
        const heads = fire ? headsMoved(src.fire, fire) : 0
        const pipes = fire ? standpipesMoved(src.fire, fire) : 0
        const rain = Object.keys(leaders ?? {}).length
        if (fire) useFireProjectStore.getState().commitProject(fire)
        if (rooms?.length || outdoor?.length) {
          const h = useProjectStore.getState()
          const next = withPlaces(src, { rooms, outdoor }).hvac.levels
          const zonesOf = (id: string) => next.find((q) => q.id === id)?.zones
          useProjectStore.setState({ zones: zonesOf(h.activeLevelId) ?? h.zones, levels: h.levels.map((l) => ({ ...l, zones: zonesOf(l.id) ?? l.zones })), dirty: true })
        }
        if (groundTank || sump || leaders) usePlumbingStore.getState().setSite({ ...(leaders ? { leaders: { ...src.plumbing.project.site.leaders, ...leaders } } : {}), ...(groundTank ? { groundTank } : {}), ...(sump ? { sump } : {}) })
        const equipment = [rain ? `${rain} rain leader${rain > 1 ? 's' : ''}` : '', chwRiser ? 'the chilled water riser' : '', heads ? `${heads} sprinkler${heads > 1 ? 's' : ''} within the NFPA 13 spacing` : '', rooms?.length ? `a unit or grille in ${rooms.length} room${rooms.length > 1 ? 's' : ''}` : '', outdoor?.length ? `${outdoor.length} outdoor unit${outdoor.length > 1 ? 's' : ''}` : '', groundTank ? 'the water tank and its pumps' : '', sump ? 'the sump pit' : ''].filter(Boolean).join(', ')
        const did = [pipes ? `${pipes} standpipe${pipes > 1 ? 's' : ''} moved within the stair` : '', equipment ? `moved to a free place: ${equipment} (drag them on the plans to change it)` : '', riser ? 'condensate riser moved along the outside wall (drag it on the HVAC plan to change it)' : '', r.reordered.length ? `new layer order on ${r.reordered.length} level${r.reordered.length > 1 ? 's' : ''}` : '', r.offsets ? `${r.offsets} pipe offsets at crossings` : ''].filter(Boolean).join(', ')
        set({ message: { bad: false, text: `Clashes before: ${r.before}, after: ${r.after}. Levels without enough height before: ${r.shortBefore}, after: ${r.shortAfter}. ${did ? `Made: ${did}.` : 'Nothing better was found.'}` } })
      } catch (e) {
        set({ message: e instanceof JobStopped ? { bad: false, text: 'The coordination was stopped. Nothing was changed.' } : { bad: true, text: `The model could not be coordinated: ${errText(e)}` } })
      } finally {
        set({ coordinating: null })
      }
    },
    stopCoordination: () => stopBimJob('coordinate'),
    sendHeights: () => {
      const levels = now().levels
      const fire = useFireProjectStore.getState()
      const pl = usePlumbingStore.getState()
      const done: string[] = []
      const left: string[] = []
      for (const l of levels) {
        if (l.hvac) useProjectStore.getState().updateLevel(l.hvac, { elevation: l.elev })
      }
      // the fire roof has to stay above the other floors at every step
      const roof = fire.project.levels.find((q) => q.isRoof)
      const top = levels.find((l) => l.fire && l.fire === roof?.id)
      if (top) fire.updateLevel(roof!.id, { elevationM: Math.max(roof!.elevationM, ...levels.map((l) => l.elev)) + 1 })
      for (const l of levels) if (l.fire && l !== top) fire.updateLevel(l.fire, { elevationM: l.elev, floorToFloorM: l.height })
      if (top) fire.updateLevel(roof!.id, { elevationM: top.elev })
      if (levels.some((l) => l.hvac)) done.push('HVAC')
      const after = useFireProjectStore.getState()
      const refused = levels.filter((l) => l.fire && Math.abs((after.project.levels.find((q) => q.id === l.fire)?.elevationM ?? l.elev) - l.elev) > 1e-6)
      if (levels.some((l) => l.fire)) { if (refused.length) left.push(`${refused.map((l) => l.name).join(', ')} in Fire Fighting (${after.lastError ?? 'the level is locked'})`); else done.push('Fire Fighting') }
      const st = pl.design.storeys
      const byLevel = new Map<string, number[]>()
      for (const l of levels) { const q = l.plumbing === null ? undefined : st[l.plumbing]; if (q) byLevel.set(q.levelId, [...(byLevel.get(q.levelId) ?? []), l.height]) }
      const same = [...byLevel].filter(([id, h]) => { const ok = h.every((v) => Math.abs(v - h[0]) < 1e-6); if (!ok) left.push(`${pl.project.levels.find((q) => q.id === id)?.name ?? ''} in Plumbing, one typical floor there but with different heights here`); return ok })
      if (same.length) {
        const to = new Map(same.map(([id, h]) => [id, h[0]]))
        pl.change((p) => ({ ...p, levels: p.levels.map((q) => (to.has(q.id) ? { ...q, floorToFloor: to.get(q.id)! } : q)) }))
        done.push('Plumbing')
      }
      set({ message: { bad: left.length > 0, text: `Heights sent to ${done.join(', ') || 'no project'}.${left.length ? ` Not sent: ${left.join('; ')}.` : ''}` } })
    },
    save: async (saveAs) => {
      try {
        const h = useProjectStore.getState()
        const settings = get().settings
        const json = serializeBimFile({
          settings,
          hvac: serializeHvacProject({ project: h.project, levels: allLevels(h), activeLevelId: h.activeLevelId }),
          fire: serializeFireProject(useFireProjectStore.getState().project),
          plumbing: serializePlumbing(usePlumbingStore.getState().project)
        })
        const res = await saveProjectFile(json, h.project.name || 'building', saveAs ? null : get().filePath, 'bim')
        if (res.ok) set({ filePath: res.path ?? get().filePath, dirty: get().settings !== settings, message: { bad: false, text: 'Saved the building file: the three projects and the coordination settings.' } })
        else if (res.error !== 'cancelled') set({ message: { bad: true, text: `Could not save the building: ${res.error ?? 'unknown error'}` } })
      } catch (e) {
        set({ message: { bad: true, text: `Could not save the building: ${errText(e)}` } })
      }
    },
    open: async () => {
      try {
        const res = await openProjectFile('bim')
        if (!res.ok) {
          if (res.error !== 'cancelled') set({ message: { bad: true, text: `Could not open the building: ${res.error ?? 'unknown error'}` } })
          return
        }
        const f = parseBimFile(res.json ?? '')
        const plumbing = parsePlumbing(f.plumbing)
        // plumbing is checked first, the others throw before they change anything
        useProjectStore.getState().loadJson(f.hvac, null)
        useFireProjectStore.getState().loadJson(f.fire, null)
        usePlumbingStore.getState().loadProject(plumbing)
        set({ settings: f.settings, filePath: res.path ?? null, dirty: false, clash: null, message: null })
      } catch (e) {
        set({ message: { bad: true, text: `Could not open the building: ${errText(e)}` } })
      }
    }
  }
})
