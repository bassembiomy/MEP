import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Focus, RotateCcw, RotateCw, ZoomIn, ZoomOut, ExternalLink } from 'lucide-react'
import type { ClashStatus } from '../engine/bim/bimLevels'
import { type BimElement, type BimModel, type SystemId, SYSTEMS, boundsOf } from '../engine/bim/bimTypes'
import type { ClashGroup } from '../engine/bim/clash'
import type { ModelGeometry } from '../engine/bim/modelGeometry'
import { Working } from '../components/Working'
import { JobStopped, bimJob } from './bimClient'
import { safeFileName } from '../fire/download'
import { btn, card, input } from '../plumbing/plUi'
import { useBimStore } from '../store/bimStore'
import { useFireProtectionStore } from '../store/fireProtectionStore'
import type { BimData } from './BimWorkspace'
import { useBuildingStore } from '../store/buildingStore'
import { ModelView, type ModelViewHandle, type ViewName } from './ModelView'

const VIEWS: [ViewName, string][] = [['3d', '3D'], ['top', 'Top'], ['south', 'South'], ['east', 'East']]
const STATUS: [ClashStatus, string][] = [['new', 'New'], ['active', 'Active'], ['reviewed', 'Reviewed'], ['approved', 'Accepted'], ['resolved', 'Resolved']]
const KIND = { hard: 'Overlap', clearance: 'Too close', access: 'Service access' }

interface Shown { model: BimModel; solids: ModelGeometry }
/** Solids of the last model, so that a change of step shows the 3D view at once. */
let last: Shown | null = null
function useGeometry({ model, settings, src, busy }: BimData): { geometry: Shown | null; failed: string | null } {
  const [shown, setShown] = useState(last)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (busy || last?.model === model) return
    let live = true
    bimJob('geometry', { settings }, src, { key: 'geometry' })
      .then((solids) => { last = { model, solids }; if (live) { setShown(last); setFailed(null) } })
      .catch((e: Error) => live && !(e instanceof JobStopped) && setFailed(e.message))
    return () => { live = false }
    // the settings and projects belong to this model as long as it is not busy
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, busy])
  return { geometry: shown, failed }
}

export const ModelStep: React.FC<{ data: BimData; clashMode: boolean }> = ({ data, clashMode }) => {
  const { model, clashes } = data
  const view = useRef<ModelViewHandle>(null)
  const { geometry, failed } = useGeometry(data)
  const [hidden, setHidden] = useState<ReadonlySet<SystemId>>(new Set())
  const shown = useBuildingStore((s) => s.shown)
  const level = model.levels.some((l) => l.id === shown) ? shown : null
  const setLevel = (shown: string | null): void => useBuildingStore.setState({ shown })
  const [picked, setPicked] = useState<string | null>(null)
  const { clash: key, setClash } = useBimStore()
  const clash = clashMode ? clashes.find((c) => c.key === key) ?? null : null
  const systems = useMemo(() => [...new Set(model.elements.map((e) => e.system))], [model])
  const selected = useMemo(() => model.elements.find((e) => e.id === picked) ?? null, [model, picked])
  const pair = useMemo(() => (clash ? { a: clash.a, b: clash.b } : null), [clash])
  useEffect(() => { if (clash) view.current?.zoomTo(clash.at, 1.6) }, [clash?.key, !geometry]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (s: SystemId): void => setHidden((h) => { const n = new Set(h); if (!n.delete(s)) n.add(s); return n })
  const only = (s: SystemId): void => setHidden((h) => (h.size === systems.length - 1 && !h.has(s) ? new Set() : new Set(systems.filter((q) => q !== s))))
  const save = (): void => {
    const a = document.createElement('a')
    a.href = view.current?.picture() ?? ''
    a.download = `${safeFileName(model.name || 'building')}_3D.png`
    a.click()
  }
  return (
    <div className="flex-1 grid grid-cols-1 xl:grid-cols-4 gap-4 min-h-0">
      <div className="xl:col-span-3 relative rounded-2xl overflow-hidden border border-neutral-800 min-h-[60vh] xl:min-h-[calc(100vh-220px)]">
        {failed ? <div role="alert" className="p-6 text-sm text-red-200">The 3D view could not be made: {failed}</div>
          : !geometry ? <Working text="Making the 3D view..." />
          : <ModelView ref={view} model={geometry.model} geometry={geometry.solids} hidden={hidden} level={level} selected={clashMode ? null : selected} clash={pair} onSelect={(e) => setPicked(e?.id ?? null)} />}
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          {VIEWS.map(([v, t]) => <button key={v} className={btn} data-testid={`bim-look-${v}`} onClick={() => view.current?.look(v)}>{t}</button>)}
          <select aria-label="Level" className={input} value={level ?? ''} onChange={(e) => setLevel(e.target.value || null)}><option value="">All levels</option>{[...model.levels].reverse().map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          <button className={btn} aria-label="Zoom in" title="Zoom in (+)" data-testid="bim-zoom-in" onClick={() => view.current?.zoom(0.65)}><ZoomIn size={14} /></button>
          <button className={btn} aria-label="Zoom out" title="Zoom out (-)" data-testid="bim-zoom-out" onClick={() => view.current?.zoom(1 / 0.65)}><ZoomOut size={14} /></button>
          <button className={btn} aria-label="Turn left" title="Turn left" onClick={() => view.current?.turn(-30)}><RotateCcw size={14} /></button>
          <button className={btn} aria-label="Turn right" title="Turn right" onClick={() => view.current?.turn(30)}><RotateCw size={14} /></button>
          <button className={btn} disabled={!selected || clashMode} title="Zoom to the selected part" onClick={() => selected && view.current?.toPart(selected)}><Focus size={14} /> Selected part</button>
          <button className={btn} onClick={save}><Camera size={14} /> Picture</button>
        </div>
        <div className="absolute bottom-3 left-3 text-[11px] text-neutral-600 bg-white/80 rounded px-2 py-1">Drag to turn about the part under the pointer. Right drag, or Shift and drag, to move. Wheel to zoom to the pointer. Double click for a close view.</div>
      </div>
      <aside className="flex flex-col gap-4 min-w-0">
        {clashMode ? <ClashList list={clashes} model={data.model} active={clash} onPick={setClash} /> : (
          <>
            <section className={`${card} flex flex-col gap-1`}>
              <h2 className="text-sm font-semibold text-neutral-200 mb-1">Systems</h2>
              {systems.map((s) => (
                <div key={s} className="flex items-center gap-2 text-xs text-neutral-300">
                  <label className="flex items-center gap-2 flex-1 cursor-pointer"><input type="checkbox" checked={!hidden.has(s)} onChange={() => toggle(s)} /><span className="w-3 h-3 rounded-sm shrink-0" style={{ background: SYSTEMS[s].color }} />{SYSTEMS[s].name}</label>
                  <button className="text-[11px] text-neutral-400 hover:text-white cursor-pointer" onClick={() => only(s)}>Only</button>
                </div>
              ))}
            </section>
            {selected ? <PartData e={selected} data={data} /> : <section className={`${card} text-xs text-neutral-400`}>Click a part in the model to see its family, size, height and reference.</section>}
          </>
        )}
      </aside>
    </div>
  )
}

const PartData: React.FC<{ e: BimElement; data: BimData }> = ({ e, data }) => {
  const setDiscipline = useFireProtectionStore((s) => s.setDiscipline)
  const l = data.model.levels.find((q) => q.id === e.levelId)
  const b = boundsOf(e.parts)
  const base = l?.elev ?? 0
  const rows: [string, string][] = [
    ['System', SYSTEMS[e.system].name], ['Size', e.type], ['Level', l?.name ?? ''], ['Bottom above floor', `${(b[2] - base).toFixed(3)} m`], ['Top above floor', `${(b[5] - base).toFixed(3)} m`],
    ...(e.ins ? [['Insulation', `${Math.round(e.ins * 1000)} mm`] as [string, string]] : []),
    ...Object.entries(e.props ?? {}).filter(([k, v]) => v !== '' && !k.startsWith('Cut ')).map(([k, v]): [string, string] => [k, String(v)]), ['Reference', e.ref]
  ]
  const to = e.disc === 'HVAC' ? 'hvac' : e.disc === 'FIRE' ? 'fire' : e.disc === 'PLUMBING' ? 'plumbing' : null
  return (
    <section className={`${card} flex flex-col gap-2`} data-testid="bim-part">
      <h2 className="text-sm font-semibold text-neutral-200">{e.family}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">{rows.map(([k, v]) => <React.Fragment key={k}><dt className="text-neutral-400">{k}</dt><dd className="text-neutral-200 break-words min-w-0">{v}</dd></React.Fragment>)}</dl>
      {to && <button className={`${btn} self-start`} onClick={() => setDiscipline(to)}><ExternalLink size={14} /> Change it in {to === 'hvac' ? 'HVAC' : to === 'fire' ? 'Fire Fighting' : 'Plumbing'}</button>}
    </section>
  )
}

const ClashList: React.FC<{ list: ClashGroup[]; model: BimData['model']; active: ClashGroup | null; onPick: (key: string | null) => void }> = ({ list, model, active, onPick }) => {
  const review = useBimStore((s) => s.review)
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const shown = list.filter((c) => filter === 'all' || (c.status !== 'approved' && c.status !== 'resolved') || c === active)
  // thousands of rows would make every click slow: more are added on demand
  const [rows, setRows] = useState(100)
  const part = shown.slice(0, Math.max(rows, active ? shown.indexOf(active) + 1 : 0))
  const name = new Map(model.levels.map((l) => [l.id, l.name]))
  return (
    <section className={`${card} flex flex-col gap-2 min-h-0 xl:max-h-[calc(100vh-220px)]`}>
      <div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-neutral-200 mr-auto">{list.length ? `${list.length} clashes` : 'No clashes'}</h2>
        {list.length > 0 && <select aria-label="Show clashes" className={input} value={filter} onChange={(e) => setFilter(e.target.value as 'open' | 'all')}><option value="open">Open</option><option value="all">All</option></select>}
      </div>
      {!list.length && <p className="text-xs text-neutral-400">Every service keeps the free gap to the others, the columns and the slabs.</p>}
      <ul className="flex flex-col gap-1.5 overflow-y-auto min-h-0">
        {part.map((c) => (
          <li key={c.key} className={`rounded-lg border text-xs ${c === active ? 'border-violet-600 bg-violet-950/40' : 'border-neutral-800 bg-neutral-950/40'}`}>
            <button data-testid="bim-clash" aria-expanded={c === active} className="w-full text-left px-3 py-2 cursor-pointer" onClick={() => onPick(c === active ? null : c.key)}>
              <span className="flex items-center gap-2"><b className="text-neutral-200">{c.tag}</b><span className={c.kind === 'hard' ? 'text-red-300' : 'text-amber-300'}>{KIND[c.kind]} {Math.round(c.depth * 1000)} mm</span><span className="ml-auto text-neutral-400">{STATUS.find((q) => q[0] === c.status)![1]}</span></span>
              <span className="block text-neutral-300">{SYSTEMS[c.a.system].name} {c.a.type} and {SYSTEMS[c.b.system].name} {c.b.type}</span>
              <span className="block text-neutral-400">{name.get(c.levelId)}{c.room ? `, ${c.room}` : ''}</span>
            </button>
            {c === active && (
              <div className="px-3 pb-3 flex flex-col gap-2">
                <p className="text-neutral-200">{c.advice}</p>
                <select aria-label="Status" className={input} value={c.status} onChange={(e) => review(c.key, { status: e.target.value as ClashStatus })}>{STATUS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
                <textarea key={c.key} aria-label="Note" placeholder="Note for the report" className={`${input} resize-y`} rows={2} defaultValue={c.note} onBlur={(e) => e.target.value !== c.note && review(c.key, { note: e.target.value })} />
              </div>
            )}
          </li>
        ))}
        {part.length < shown.length && <li><button className={`${btn} w-full justify-center`} onClick={() => setRows(part.length + 200)}>Show more ({shown.length - part.length} left)</button></li>}
      </ul>
    </section>
  )
}
