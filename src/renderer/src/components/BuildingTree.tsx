import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Building2, ChevronDown, ChevronRight, FileUp, Layers, Plus, Trash2, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { type BimSources, type DiscKey, discLevels } from '../engine/bim/bimLevels'
import type { BimLevel } from '../engine/bim/bimTypes'
import { type FloorPlan, planFromFile } from '../engine/building/floorPlan'
import { parseDwgBuffer } from '../engine/dwgParser'
import { parseDxfText } from '../engine/dxfParser'
import { Num, btn, input } from '../plumbing/plUi'
import { effectiveSettings, useBimStore } from '../store/bimStore'
import { DISC_KEYS, DISC_NAMES, type Place, addFloor, addTo, contentOn, deleteFloor, floorIn, heightGaps, levelOn, matchHeights, openFloor, planOn, remember, renameFloor, setFloorHeight, setFloorPlan, useBuildingStore } from '../store/buildingStore'
import { useFireProjectStore } from '../store/fireProjectStore'
import { usePlumbingStore } from '../store/plumbingStore'
import { allLevels, useProjectStore } from '../store/projectStore'

const MARK: Record<DiscKey, { letter: string; on: string }> = { hvac: { letter: 'H', on: 'bg-sky-600 text-white' }, fire: { letter: 'F', on: 'bg-red-600 text-white' }, plumbing: { letter: 'P', on: 'bg-emerald-600 text-white' } }
const WHAT: Record<DiscKey, string> = { hvac: 'rooms', fire: 'rooms', plumbing: 'fixtures' }

async function readPlan(f: File): Promise<FloorPlan> {
  const dwg = /\.dwg$/i.test(f.name)
  if (!dwg && !/\.dxf$/i.test(f.name)) throw new Error('Choose a DXF or DWG file.')
  return planFromFile(dwg ? await parseDwgBuffer(new Uint8Array(await f.arrayBuffer())) : parseDxfText(await f.text()), f.name)
}

/** The floors of the building, the same in every discipline. */
export const BuildingTree: React.FC<{ at: Place; className?: string }> = ({ at, className = '' }) => {
  const h = useProjectStore(useShallow((s) => ({ project: s.project, levels: s.levels, activeLevelId: s.activeLevelId, zones: s.zones, dxfEntities: s.dxfEntities, dxfBoundingBox: s.dxfBoundingBox, dxfLayers: s.dxfLayers, underlay: s.underlay })))
  const fire = useFireProjectStore((s) => s.project)
  const pick = useFireProjectStore((s) => s.selection)
  const pl = usePlumbingStore(useShallow((s) => ({ project: s.project, design: s.design, activeLevelId: s.activeLevelId })))
  const settings = useBimStore((s) => s.settings)
  const { shown, message, open } = useBuildingStore()
  const src = useMemo<BimSources>(() => ({ hvac: { project: h.project, levels: allLevels(h) }, fire, plumbing: { project: pl.project, design: pl.design } }), [h, fire, pl.project, pl.design])
  const floors = useMemo(() => effectiveSettings(settings, src).levels, [settings, src])
  const here = useMemo(() => (at === 'bim' ? floors.find((f) => f.id === shown) ?? null : floorIn(at, floors, src)), [at, floors, src, shown, pick, h.activeLevelId, pl.activeLevelId]) // eslint-disable-line react-hooks/exhaustive-deps
  const [detail, setDetail] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  // also when the floor was changed with the level buttons of the discipline
  useEffect(() => { if (at !== 'bim' && here) remember(at) }, [at, here?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = async (f: File, use: (p: FloorPlan) => void): Promise<void> => {
    setBusy(true)
    try { use(await readPlan(f)) } catch (e) { useBuildingStore.setState({ message: { bad: true, text: `Could not read ${f.name}: ${e instanceof Error ? e.message : String(e)}` } }) } finally { setBusy(false) }
  }
  return (
    <section data-testid="building-tree" aria-label="Building floors" className={`bg-neutral-900 border border-neutral-800 rounded-2xl p-3 flex flex-col gap-2 ${className}`}>
      <div className="flex items-center gap-1.5">
        <button className="flex items-center gap-1.5 text-xs font-semibold text-neutral-200 cursor-pointer min-w-0 mr-auto" aria-expanded={open} onClick={() => useBuildingStore.setState({ open: !open })}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<Building2 size={14} className="text-blue-400 shrink-0" /> <span className="truncate">Building floors</span>
        </button>
        <button className={btn} data-testid="floor-add" aria-expanded={adding} onClick={() => { setAdding(!adding); useBuildingStore.setState({ open: true }) }}><Plus size={13} /> Floor</button>
      </div>
      {open && adding && <NewFloor busy={busy} floors={floors} onClose={() => setAdding(false)} onMake={(o, file) => {
        const make = (plan?: FloorPlan): void => { setDetail(null); addFloor(at, { ...o, plan }); setAdding(false) }
        if (file) void load(file, make); else make()
      }} />}
      {open && message && (
        <div role={message.bad ? 'alert' : 'status'} data-testid="floor-message" className={`flex gap-2 text-[11px] rounded-lg px-2.5 py-2 border ${message.bad ? 'border-amber-800 text-amber-200 bg-amber-950/30' : 'border-neutral-800 text-neutral-300 bg-neutral-950'}`}>
          <span className="flex-1">{message.text}</span><button aria-label="Close message" className="self-start cursor-pointer" onClick={() => useBuildingStore.setState({ message: null })}><X size={12} /></button>
        </div>
      )}
      {open && <ul className="flex flex-col gap-0.5 max-h-[46vh] overflow-y-auto" role="tree" aria-label="Floors, top one first">
        {at === 'bim' && <li role="treeitem" aria-selected={!here}><button data-testid="floor-all" onClick={() => useBuildingStore.setState({ shown: null })} className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs text-left cursor-pointer ${here ? 'text-neutral-300 hover:bg-neutral-800' : 'bg-blue-600/25 text-white'}`}><Layers size={13} /> Whole building</button></li>}
        {[...floors].reverse().map((f) => {
          const on = here?.id === f.id
          const gaps = heightGaps(f, src)
          return (
            <li key={f.id} role="treeitem" aria-selected={on} data-testid="floor">
              <div className={`flex items-center gap-1 rounded-lg pr-1.5 ${on ? 'bg-blue-600/25' : 'hover:bg-neutral-800'}`}>
                <button aria-label={`Details of ${f.name}`} aria-expanded={detail === f.id} data-testid="floor-details" className="p-1.5 text-neutral-400 hover:text-white cursor-pointer" onClick={() => setDetail(detail === f.id ? null : f.id)}>{detail === f.id ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
                <button data-testid="floor-open" title={at === 'bim' ? `Show ${f.name} alone` : `Work on ${f.name}`} className={`flex-1 min-w-0 flex items-baseline gap-1.5 py-1.5 text-left text-xs cursor-pointer ${on ? 'text-white font-semibold' : 'text-neutral-300'}`} onClick={() => openFloor(f.id, at)}>
                  <span className="truncate">{f.name}</span><span className="text-[10px] tabular-nums text-neutral-500 shrink-0">{f.elev >= 0 ? '+' : ''}{f.elev.toFixed(2)}</span>
                </button>
                {gaps.length > 0 && <span title={`${gaps.map((d) => DISC_NAMES[d]).join(', ')}: another height`} className="text-amber-400"><AlertTriangle size={12} /></span>}
                {DISC_KEYS.map((d) => {
                  const n = contentOn(f, d, src)
                  const there = levelOn(f, d, src) !== null
                  return <span key={d} data-testid={`mark-${d}`} data-state={n ? 'used' : there ? 'empty' : 'none'} title={`${DISC_NAMES[d]}: ${n ? `${n} ${WHAT[d]}` : there ? 'nothing drawn yet' : 'not on this floor'}`} className={`w-4 h-4 rounded text-[9px] font-bold grid place-items-center shrink-0 ${n ? MARK[d].on : there ? 'border border-neutral-500 text-neutral-300' : 'text-neutral-600'}`}>{MARK[d].letter}</span>
                })}
              </div>
              {detail === f.id && <Details f={f} at={at} src={src} gaps={gaps} floors={floors} busy={busy} onPlan={(file) => void load(file, (p) => setFloorPlan(f.id, p, at))} />}
            </li>
          )
        })}
      </ul>}
      {open && at !== 'bim' && !here && <p className="text-[11px] text-neutral-400">Pick a floor to work on it in {DISC_NAMES[at]}.</p>}
    </section>
  )
}

const FileButton: React.FC<{ label: string; busy: boolean; onFile: (f: File) => void; testId?: string }> = ({ label, busy, onFile, testId }) => {
  const ref = useRef<HTMLInputElement>(null)
  return <>
    <input ref={ref} type="file" accept=".dxf,.dwg" className="hidden" data-testid={testId} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
    <button type="button" disabled={busy} className={btn} onClick={() => ref.current?.click()}><FileUp size={13} /> {busy ? 'Reading...' : label}</button>
  </>
}

const NewFloor: React.FC<{ busy: boolean; floors: readonly BimLevel[]; onClose: () => void; onMake: (o: { name: string; height: number; below: boolean }, file: File | null) => void }> = ({ busy, floors, onClose, onMake }) => {
  const [name, setName] = useState('')
  const [height, setHeight] = useState(3.5)
  const [below, setBelow] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const taken = floors.some((f) => f.name.trim().toLowerCase() === name.trim().toLowerCase())
  return (
    <form className="flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-950 p-2.5" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !taken && !busy) onMake({ name, height, below }, file) }}>
      <label className="flex flex-col gap-1 text-[11px] text-neutral-400">Name<input autoFocus data-testid="floor-name" className={input} value={name} placeholder={below ? 'Basement' : 'First Floor'} onChange={(e) => setName(e.target.value)} /></label>
      {taken && name.trim() !== '' && <span role="alert" className="text-[11px] text-amber-300">There is a floor with this name.</span>}
      <div className="flex items-end gap-2">
        <Num label="Floor to floor" unit="m" value={height} min={2} max={30} step={0.1} className="w-20" onChange={setHeight} />
        <label className="flex flex-col gap-1 text-[11px] text-neutral-400 flex-1">Place<select className={input} value={below ? 'below' : 'above'} onChange={(e) => setBelow(e.target.value === 'below')}><option value="above">Top, under the roof</option><option value="below">Bottom</option></select></label>
      </div>
      <div className="flex flex-wrap items-center gap-2"><FileButton testId="floor-new-file" label={file ? 'Other plan' : 'Plan (DXF, DWG)'} busy={busy} onFile={setFile} />{file && <span className="text-[11px] text-neutral-300 truncate max-w-full">{file.name}</span>}</div>
      <div className="flex gap-2"><button type="submit" data-testid="floor-make" disabled={!name.trim() || taken || busy} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white disabled:opacity-40 cursor-pointer">Add floor</button><button type="button" className={btn} onClick={onClose}>Cancel</button></div>
    </form>
  )
}

const Details: React.FC<{ f: BimLevel; at: Place; src: BimSources; gaps: DiscKey[]; floors: readonly BimLevel[]; busy: boolean; onPlan: (f: File) => void }> = ({ f, at, src, gaps, floors, busy, onPlan }) => {
  const plan = useMemo(() => planOn(f, src, at === 'bim' ? undefined : at), [f, src, at])
  const link = useBimStore((s) => s.link)
  const parts = DISC_KEYS.map((d) => ({ d, n: contentOn(f, d, src) })).filter((q) => q.n)
  return (
    <div className="ml-6 my-1 pl-2 border-l border-neutral-800 flex flex-col gap-2 text-[11px] text-neutral-400">
      <div className="flex gap-2">
        <label className="flex flex-col gap-1 flex-1 min-w-0">Name<input key={f.name} aria-label={`Name of ${f.name}`} className={`${input} w-full`} defaultValue={f.name} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => renameFloor(f.id, e.target.value)} /></label>
        <Num label="Height" unit="m" value={f.height} min={2} max={30} step={0.05} className="w-16" onChange={(v) => setFloorHeight(f.id, v)} />
      </div>
      <div className="flex flex-col gap-1">
        <span className="truncate" title={plan?.fileName}>{plan ? <>Plan: <b className="text-neutral-200 font-medium">{plan.fileName}</b>, {plan.w.toFixed(1)} x {plan.h.toFixed(1)} m</> : 'No plan yet'}</span>
        <FileButton testId="floor-file" label={plan ? 'Replace in all' : 'Import plan for all'} busy={busy} onFile={onPlan} />
      </div>
      {DISC_KEYS.map((d) => {
        const n = contentOn(f, d, src)
        const id = levelOn(f, d, src)
        const value = id === null ? '' : String(f[d])
        return (
          <div key={d} className="flex flex-col gap-1">
            <span className="text-neutral-300">{DISC_NAMES[d]}: {n ? `${n} ${WHAT[d]}` : id ? 'nothing drawn yet' : 'not on this floor'}</span>
            <div className="flex gap-1.5">
              <select aria-label={`${DISC_NAMES[d]} level of ${f.name}`} data-testid={`floor-link-${d}`} className={`${input} flex-1 min-w-0`} value={value} onChange={(e) => link(f.id, d, e.target.value === '' ? null : d === 'plumbing' ? Number(e.target.value) : e.target.value)}>
                <option value="">None</option>{discLevels(src, d).map((q) => <option key={q.key} value={q.key}>{q.name} ({q.elev.toFixed(2)})</option>)}
              </select>
              {!id && <button className={btn} data-testid={`floor-put-${d}`} onClick={() => addTo(f.id, d)}><Plus size={12} /> Add</button>}
            </div>
          </div>
        )
      })}
      {gaps.length > 0 && <div className="flex flex-col gap-1 text-amber-300">{gaps.map((d) => DISC_NAMES[d]).join(', ')} {gaps.length > 1 ? 'have' : 'has'} another height for this floor.<button className={btn} data-testid="floor-match" onClick={matchHeights}>Use {f.elev.toFixed(2)} m everywhere</button></div>}
      {floors.length > 1 && <button className={`${btn} self-start`} data-testid="floor-delete" onClick={() => { if (window.confirm(`Delete ${f.name} from every discipline${parts.length ? `, with ${parts.map((q) => `${q.n} ${WHAT[q.d]} in ${DISC_NAMES[q.d]}`).join(', ')}` : ''}? This cannot be undone in HVAC.`)) deleteFloor(f.id) }}><Trash2 size={12} /> Delete floor</button>}
    </div>
  )
}
