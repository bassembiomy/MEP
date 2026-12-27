/** The floors of the building, shared by HVAC, fire, plumbing and BIM. A floor is made once, with its name, height and plan, and each discipline works on it. */
import { create } from 'zustand'
import { type BimSources, type DiscKey, discLevels, nextId, plumbingTouched, setHeight, storeyKey } from '../engine/bim/bimLevels'
import { BANDS, type BimLevel } from '../engine/bim/bimTypes'
import { type FloorPlan, planOf, pxPerMetre } from '../engine/building/floorPlan'
import { mapPlan } from '../engine/hvacProject/underlay'
import { newLevel } from '../engine/plumbing/plumbingFile'
import type { DxfLayerInfo } from './projectStore'
import { bimSources, effectiveSettings, useBimStore } from './bimStore'
import { useFireProjectStore } from './fireProjectStore'
import { usePlumbingStore } from './plumbingStore'
import { useProjectStore } from './projectStore'

export type Place = DiscKey | 'bim'
export const DISC_NAMES: Record<DiscKey, string> = { hvac: 'HVAC', fire: 'Fire Fighting', plumbing: 'Plumbing' }
export const DISC_KEYS: DiscKey[] = ['hvac', 'fire', 'plumbing']

interface BuildingState {
  /** Links of the floor worked on last, to open the same one in the next discipline. */
  last: Pick<BimLevel, 'id' | 'hvac' | 'fire' | 'plumbing'> | null
  /** Floor shown alone in the 3D model. */
  shown: string | null
  message: { text: string; bad: boolean } | null
  open: boolean
}
export const useBuildingStore = create<BuildingState>(() => ({ last: null, shown: null, message: null, open: true }))
const say = (text: string, bad = false): void => useBuildingStore.setState({ message: { text, bad } })

export const floorsNow = (): BimLevel[] => effectiveSettings(useBimStore.getState().settings, bimSources()).levels
/** Level id of a discipline on a floor. */
export function levelOn(f: Pick<BimLevel, 'hvac' | 'fire' | 'plumbing'>, d: DiscKey, s: BimSources): string | null {
  if (d === 'plumbing') return f.plumbing === null || f.plumbing < 0 ? null : s.plumbing.design.storeys.find((q) => q.index === f.plumbing)?.levelId ?? null
  return f[d] || null
}
/** Level that is open in a discipline. */
export function openLevel(d: DiscKey): string | null {
  if (d === 'hvac') return useProjectStore.getState().activeLevelId
  if (d === 'plumbing') return usePlumbingStore.getState().activeLevelId
  const { selection } = useFireProjectStore.getState()
  return 'levelId' in selection && selection.levelId ? selection.levelId : null
}
const activate = (d: DiscKey, level: string): void => {
  if (openLevel(d) === level) return
  if (d === 'hvac') useProjectStore.getState().setActiveLevel(level)
  else if (d === 'plumbing') { usePlumbingStore.getState().setActiveLevel(level) } else useFireProjectStore.getState().select({ kind: 'level', levelId: level })
}
const keep = (levels: BimLevel[]): void => useBimStore.getState().change({ levels, offsets: {} })
/** How many parts of a discipline stand on a floor. */
export function contentOn(f: BimLevel, d: DiscKey, s: BimSources): number {
  const id = levelOn(f, d, s)
  if (!id) return 0
  if (d === 'hvac') return s.hvac.levels.find((l) => l.id === id)?.zones.length ?? 0
  if (d === 'plumbing') return s.plumbing.project.levels.find((l) => l.id === id)?.fixtures.length ?? 0
  const l = s.fire.levels.find((q) => q.id === id)
  return (l?.typicalOf ? s.fire.levels.find((q) => q.id === l.typicalOf) : l)?.rooms.length ?? 0
}
/** First plan found on a floor, the discipline asked for first. */
export function planOn(f: BimLevel, s: BimSources, first?: DiscKey): (FloorPlan & { from: DiscKey }) | null {
  for (const d of [...(first ? [first] : []), ...DISC_KEYS.filter((q) => q !== first)]) {
    const id = levelOn(f, d, s)
    const p = id && planOf(s, d, id)
    if (p) return { ...p, from: d }
  }
  return null
}
function setPlan(d: DiscKey, level: string, p: FloorPlan): void {
  if (d === 'hvac') {
    const k = pxPerMetre(bimSources())
    useProjectStore.getState().setLevelPlan(level, { dxfEntities: mapPlan(p.entities, k, k, 0, 0), dxfBoundingBox: { minX: 0, minY: 0, maxX: p.w * k, maxY: p.h * k }, underlay: { fileName: p.fileName, unit: p.unit, sure: p.sure, blocks: p.blocks && mapPlan(p.blocks, k, k, 0, 0) } })
  } else if (d === 'plumbing') {
    const layers: Record<string, DxfLayerInfo> = {}
    for (const e of p.entities) { const name = e.layer || '0'; (layers[name] ??= { name, visible: true, count: 0 }).count++ }
    usePlumbingStore.getState().updateLevel(level, { underlay: { fileName: p.fileName, unit: p.unit, sure: p.sure, entities: p.entities, blocks: p.blocks, bbox: { minX: 0, minY: 0, maxX: p.w, maxY: p.h }, layers } })
  } else useFireProjectStore.getState().setPlan(level, { fileName: p.fileName, sure: p.sure, entities: mapPlan(p.entities, 1000, -1000, 0, 0), blocks: p.blocks && mapPlan(p.blocks, 1000, -1000, 0, 0) })
}

const isRoof = (f: BimLevel): boolean => /roof|سطح/i.test(f.name)
const plLevel = (f: BimLevel): ReturnType<typeof newLevel> => newLevel(f.name, { floorToFloor: f.height, below: f.elev < -0.01, use: isRoof(f) ? 'roof' : /garage|parking|جراج/i.test(f.name) ? 'garage' : 'occupied', areaM2: isRoof(f) ? 300 : /garage|parking|جراج/i.test(f.name) ? 500 : 0 })

/** The untouched floors of a new plumbing project give way to the floors of the building. */
export function plumbingFollows(): void {
  const src = bimSources()
  if (plumbingTouched(src)) return
  const others = src.hvac.levels.some((l) => l.zones.length > 0 || l.underlay) || src.hvac.levels.length > 1 || src.fire.levels.length > 0
  const floors = floorsNow()
  if (!others && !useBimStore.getState().settings.levels.length) return
  const made = floors.map(plLevel)
  if (!floors.some(isRoof)) made.push(newLevel('Roof', { use: 'roof', areaM2: 300 }))
  // the pumps and drains are designed from the ground floor up
  if (!made.some((l) => !l.below)) return
  usePlumbingStore.getState().change((p) => ({ ...p, levels: made }))
  usePlumbingStore.getState().setActiveLevel(made.find((l) => !l.below)!.id)
  const now = bimSources()
  keep(floors.map((f, i) => { const q = now.plumbing.design.storeys.find((o) => o.levelId === made[i].id); return q ? { ...f, plumbing: q.index, plumbingOn: storeyKey(now, q.index) } : f }))
  plans(floors.map((f) => f.id), 'plumbing')
  say('Plumbing now has the floors of the building and their plans.')
}
/** Gives a discipline the plan of the floor where it has none. */
function plans(ids: string[], d: DiscKey): void {
  for (const id of ids) {
    const src = bimSources()
    const f = floorsNow().find((q) => q.id === id)
    const level = f && levelOn(f, d, src)
    if (!level || planOf(src, d, level)) continue
    const p = planOn(f, src)
    if (p) setPlan(d, level, p)
  }
}

/** Puts a floor in a discipline that does not have it yet, with its plan. */
export function addTo(id: string, d: DiscKey): string | null {
  const floors = floorsNow()
  const f = floors.find((q) => q.id === id)
  if (!f) return null
  const had = levelOn(f, d, bimSources())
  if (had) return had
  let level: string | null
  if (d === 'hvac') {
    const h = useProjectStore.getState()
    // the one empty level of a new project is taken instead of a second one
    const spare = h.levels.length === 1 && !h.zones.length && !h.underlay && !floors.some((q) => q.hvac === h.levels[0].id) ? h.levels[0].id : null
    if (spare) h.updateLevel(spare, { name: f.name, elevation: f.elev })
    level = spare ?? h.insertLevel(f.name, f.elev)
  } else if (d === 'fire') {
    const fire = useFireProjectStore.getState()
    const roof = fire.project.levels.find((l) => l.isRoof)
    level = fire.addLevel({ name: f.name, elevationM: f.elev, floorToFloorM: f.height, isRoof: isRoof(f) && !roof })
    if (!level) { say(`${f.name} could not be added to Fire Fighting: ${useFireProjectStore.getState().lastError ?? 'the project refused it'}`, true); return null }
  } else {
    const made = plLevel(f)
    level = made.id
    const src = bimSources()
    // before the first level whose lowest storey is higher
    usePlumbingStore.getState().change((p) => {
      const at = p.levels.findIndex((l) => (src.plumbing.design.storeys.find((q) => q.levelId === l.id)?.z ?? 0) > f.elev - 0.01 || (l.use === 'roof' && made.use !== 'roof'))
      return { ...p, levels: at < 0 ? [...p.levels, made] : [...p.levels.slice(0, at), made, ...p.levels.slice(at)] }
    })
  }
  const now = bimSources()
  const storey = d === 'plumbing' ? now.plumbing.design.storeys.find((q) => q.levelId === level)!.index : 0
  keep(floors.map((q) => (q.id !== id ? q : d === 'plumbing' ? { ...q, plumbing: storey, plumbingOn: storeyKey(now, storey) } : { ...q, [d]: level })))
  plans([id], d)
  return level
}

/** Opens a floor; a discipline that does not have it yet gets it. */
export function openFloor(id: string, at: Place): void {
  if (at === 'bim') { useBuildingStore.setState((s) => ({ shown: s.shown === id ? null : id })); return }
  const f = floorsNow().find((q) => q.id === id)
  if (!f) return
  const had = levelOn(f, at, bimSources())
  const level = had ?? addTo(id, at)
  if (!level) return
  activate(at, level)
  if (at === 'plumbing' && usePlumbingStore.getState().step === 'project') usePlumbingStore.getState().setStep('plans')
  if (!had) say(`${f.name} was added to ${DISC_NAMES[at]}${planOn(floorsNow().find((q) => q.id === id) ?? f, bimSources(), at) ? ' with its plan' : ''}.`)
  remember(at)
}
/** The floor that is open in a discipline. */
export function floorIn(d: DiscKey, floors: readonly BimLevel[], s: BimSources): BimLevel | null {
  const level = openLevel(d)
  return level ? floors.find((f) => levelOn(f, d, s) === level) ?? null : null
}
export function remember(d: Place): void {
  const f = d === 'bim' ? null : floorIn(d, floorsNow(), bimSources())
  if (f) useBuildingStore.setState({ last: { id: f.id, hvac: f.hvac, fire: f.fire, plumbing: f.plumbing } })
}
/** On entering a discipline: the same floor as in the one before. */
export function follow(to: Place): void {
  if (to === 'bim') return
  if (to === 'plumbing') plumbingFollows()
  const { last } = useBuildingStore.getState()
  if (!last) return
  const f = floorsNow().find((q) => (last.hvac && q.hvac === last.hvac) || (last.fire && q.fire === last.fire) || (last.plumbing !== null && last.plumbing >= 0 && q.plumbing === last.plumbing) || q.id === last.id)
  const level = f && levelOn(f, to, bimSources())
  // a tool or a part picked on the same level stays
  if (level) activate(to, level)
}

export function renameFloor(id: string, name: string): void {
  const floors = floorsNow()
  const f = floors.find((q) => q.id === id)
  const to = name.trim()
  if (!f || !to || to === f.name) return
  const src = bimSources()
  keep(floors.map((q) => (q.id === id ? { ...q, name: to } : q)))
  if (f.hvac) useProjectStore.getState().updateLevel(f.hvac, { name: to })
  if (f.fire) useFireProjectStore.getState().updateLevel(f.fire, { name: to })
  const pl = levelOn(f, 'plumbing', src)
  if (pl && src.plumbing.project.levels.find((l) => l.id === pl)!.count === 1) usePlumbingStore.getState().updateLevel(pl, { name: to })
}
/** Writes the heights of the building to every discipline. */
export function matchHeights(): void {
  keep(floorsNow())
  useBimStore.getState().sendHeights()
  const m = useBimStore.getState().message
  if (m) useBuildingStore.setState({ message: m })
}
export function setFloorHeight(id: string, height: number): void {
  keep(setHeight(floorsNow(), id, height))
  matchHeights()
}
/** A new floor below the roof or under the lowest one, made in the open discipline. */
export function addFloor(at: Place, o: { name: string; height: number; below: boolean; plan?: FloorPlan }): string {
  const floors = floorsNow()
  const roof = floors.findIndex((f) => isRoof(f) || bimSources().fire.levels.some((l) => l.isRoof && l.id === f.fire))
  const i = o.below ? 0 : roof > 0 ? roof : floors.length
  const under = floors[i - 1]
  const made: BimLevel = { id: nextId(floors), name: o.name.trim() || `Floor ${floors.length}`, elev: o.below ? (floors[0]?.elev ?? 0) - o.height : under ? under.elev + under.height : 0, height: o.height, slab: 0.2, beam: o.height < 3.3 ? 0 : 0.4, ceiling: /garage|basement|parking|جراج|بدروم/i.test(o.name) ? null : Math.min(2.6, Math.round((o.height - 0.65) * 1000) / 1000), hvac: null, fire: null, plumbing: null, order: [...BANDS], fixed: {} }
  const list = [...floors.slice(0, i), made, ...floors.slice(i)]
  // the floors above move up; the floor at zero stays
  keep(setHeight(list, made.id, o.height))
  const above = floors.slice(i).some((f) => f.hvac || f.fire || (f.plumbing ?? -1) >= 0)
  if (above && !o.below) useBimStore.getState().sendHeights()
  const home = at === 'bim' ? 'hvac' : at
  const level = addTo(made.id, home)
  if (level && o.plan) setPlan(home, level, o.plan)
  if (at !== 'bim' && level) { activate(at, level); remember(at) }
  say(`${made.name} was added at ${floorsNow().find((f) => f.id === made.id)?.elev.toFixed(2) ?? ''} m. Open it in another discipline to work on the same floor.`)
  return made.id
}
/** One plan for a floor in every discipline that has the floor. */
export function setFloorPlan(id: string, plan: FloorPlan, at: Place): void {
  const home = at === 'bim' ? 'hvac' : at
  if (!DISC_KEYS.some((d) => levelOn(floorsNow().find((f) => f.id === id)!, d, bimSources()))) addTo(id, home)
  else if (at !== 'bim') addTo(id, at)
  const f = floorsNow().find((q) => q.id === id)!
  const src = bimSources()
  const done = DISC_KEYS.filter((d) => { const level = levelOn(f, d, src); if (level) setPlan(d, level, plan); return !!level })
  say(`${plan.fileName} is the plan of ${f.name} in ${done.map((d) => DISC_NAMES[d]).join(', ')}: ${plan.w.toFixed(1)} x ${plan.h.toFixed(1)} m.${plan.sure ? '' : ' The file does not give its unit, so check this size.'}`, !plan.sure)
}
export function deleteFloor(id: string): void {
  const floors = floorsNow()
  const f = floors.find((q) => q.id === id)
  if (!f || floors.length < 2) return
  const src = bimSources()
  const last: string[] = []
  if (f.hvac) { if (src.hvac.levels.length > 1) useProjectStore.getState().deleteLevel(f.hvac); else last.push('HVAC') }
  if (f.fire) { useFireProjectStore.getState().removeLevel(f.fire); if (useFireProjectStore.getState().project.levels.some((l) => l.id === f.fire)) last.push(`Fire Fighting (${useFireProjectStore.getState().lastError ?? 'locked'})`) }
  const pl = levelOn(f, 'plumbing', src)
  // a typical level stands for other floors too
  if (pl) { if (src.plumbing.project.levels.length > 1 && src.plumbing.project.levels.find((l) => l.id === pl)!.count === 1) usePlumbingStore.getState().deleteLevel(pl); else last.push('Plumbing') }
  if (last.length) { say(`${f.name} stays in ${last.join(', ')}: it is the only level there, locked, or part of a typical floor.`, true); keep(floorsNow()); return }
  const rest = floorsNow().filter((q) => q.id !== id)
  keep(rest.length ? setHeight(rest, rest[0].id, rest[0].height) : rest)
  useBimStore.getState().sendHeights()
  useBuildingStore.setState((s) => ({ shown: s.shown === id ? null : s.shown }))
  say(`${f.name} was deleted.`)
}
/** Disciplines whose own height of this floor is not the height of the building. */
export function heightGaps(f: BimLevel, s: BimSources): DiscKey[] {
  return DISC_KEYS.filter((d) => { const key = d === 'plumbing' ? (f.plumbing ?? -1) >= 0 ? String(f.plumbing) : null : f[d]; const q = key && discLevels(s, d).find((l) => l.key === key); return !!q && Math.abs(q.elev - f.elev) > 0.02 })
}
