import React, { useState } from 'react'
import { ArrowUp, ChevronDown, ChevronRight, CopyPlus, RefreshCw, Send, Wand2 } from 'lucide-react'
import { type DiscKey, fireUsed, hvacUsed, plumbingUsed, unlinked } from '../engine/bim/bimLevels'
import { type Band, type BimLevel, BAND_NAMES } from '../engine/bim/bimTypes'
import { Num, btn, card, input } from '../plumbing/plUi'
import { useBimStore } from '../store/bimStore'
import type { BimData } from './BimWorkspace'

const lvl = (z: number): string => `${z >= 0 ? '+' : '-'}${Math.abs(z).toFixed(2)}`

export const LevelsStep: React.FC<{ data: BimData }> = ({ data }) => {
  const { model: m, settings, src } = data
  const s = useBimStore()
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const lost = unlinked(settings.levels, src)
  const used = { hvac: hvacUsed(src), fire: fireUsed(src), plumbing: plumbingUsed(src) }
  const links: { key: DiscKey; name: string; options: [string, string][] }[] = [
    { key: 'hvac', name: 'HVAC level', options: src.hvac.levels.map((l) => [l.id, l.name]) },
    { key: 'fire', name: 'Fire level', options: src.fire.levels.map((l) => [l.id, l.name]) },
    { key: 'plumbing', name: 'Plumbing floor', options: src.plumbing.design.storeys.map((q) => [String(q.index), q.label]) }
  ]
  const setLink = (l: BimLevel, key: DiscKey, v: string): void => s.setLevel(l.id, key === 'plumbing' ? { plumbing: v === '' ? -1 : Number(v) } : { [key]: v })
  const auto = (): void => {
    setBusy(true)
    // let the button show its state before the long work
    setTimeout(() => { useBimStore.getState().autoCoordinate(); setBusy(false) }, 30)
  }
  const worst = { FAIL: 0, WARN: 1, INFO: 2 }
  const notes = [...m.notes].sort((a, b) => worst[a.status] - worst[b.status])
  return (
    <div className="grid grid-cols-1 2xl:grid-cols-4 gap-4 items-start">
      <section className={`${card} 2xl:col-span-3 min-w-0 flex flex-col gap-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-neutral-200 mr-auto">Heights of the building</h2>
          <button className={btn} data-testid="bim-auto" disabled={busy} onClick={auto} title="Tries the order of the layers on every level and steps small pipes around each other"><Wand2 size={14} /> {busy ? 'Coordinating...' : 'Coordinate heights'}</button>
          <button className={btn} onClick={s.relink} title="Read the levels from the projects again"><RefreshCw size={14} /> Levels from projects</button>
          <button className={btn} data-testid="bim-send" onClick={() => window.confirm('Write these heights to the HVAC, fire and plumbing projects? They are designed again with them.') && s.sendHeights()}><Send size={14} /> Send heights to projects</button>
        </div>
        <p className="text-xs text-neutral-400">Enter the floor to floor height, slab, beam depth and ceiling of each level. Every system takes its height from here. Write 0 for no ceiling.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-neutral-300">
            <thead><tr className="text-left text-[11px] text-neutral-400">{['', 'Level', 'Floor at m', 'Floor to floor m', 'Slab above mm', 'Beam depth mm', 'Ceiling at m', 'Services need / space mm', ''].map((t, i) => <th key={i} className="px-2 py-1.5 font-medium whitespace-nowrap">{t}</th>)}</tr></thead>
            <tbody>
              {[...settings.levels].reverse().map((l) => {
                const z = m.zones.find((q) => q.levelId === l.id)
                const short = !!z?.bands.length && z.needed > z.available + 0.005
                return (
                  <React.Fragment key={l.id}>
                    <tr className="border-t border-neutral-800" data-testid="bim-level">
                      <td className="px-1"><button aria-label={`Layers of ${l.name}`} aria-expanded={open === l.id} className="p-1 cursor-pointer text-neutral-400 hover:text-white" onClick={() => setOpen(open === l.id ? null : l.id)}>{open === l.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                      <td className="px-2 py-1.5 font-bold">{l.name}</td>
                      <td className="px-2 tabular-nums">{lvl(l.elev)}</td>
                      <td className="px-2"><Num bare label={`Floor to floor, ${l.name}`} value={l.height} min={2} max={30} step={0.05} className="w-20" onChange={(v) => s.setHeight(l.id, v)} /></td>
                      <td className="px-2"><Num bare label={`Slab, ${l.name}`} value={l.slab * 1000} min={80} max={1500} step={10} className="w-20" onChange={(v) => s.setLevel(l.id, { slab: v / 1000 })} /></td>
                      <td className="px-2"><Num bare label={`Beam, ${l.name}`} value={l.beam * 1000} max={2500} step={50} className="w-20" onChange={(v) => s.setLevel(l.id, { beam: v / 1000 })} /></td>
                      <td className="px-2"><Num bare label={`Ceiling, ${l.name}`} value={l.ceiling ?? 0} max={l.height - l.slab} step={0.05} className="w-20" onChange={(v) => s.setLevel(l.id, { ceiling: v >= 1.5 ? v : null })} /></td>
                      <td className={`px-2 tabular-nums ${short ? 'text-red-300 font-bold' : ''}`}>{z?.bands.length ? `${Math.round(z.needed * 1000)} / ${Math.round(z.available * 1000)}` : '-'}</td>
                      <td className="px-1"><button className="p-1 cursor-pointer text-neutral-400 hover:text-white" title="Use these heights and layers for all floors above" aria-label={`Copy ${l.name} to the floors above`} onClick={() => s.copyUp(l.id)}><CopyPlus size={14} /></button></td>
                    </tr>
                    {open === l.id && <tr><td /><td colSpan={8} className="px-2 pb-3"><Layers l={l} data={data} /><div className="flex flex-wrap gap-3 mt-3">
                      {links.filter((q) => used[q.key]).map((q) => (
                        <label key={q.key} className="flex flex-col gap-1 text-[11px] text-neutral-400">{q.name}
                          <select className={input} value={l[q.key] === null || l[q.key] === -1 ? '' : String(l[q.key])} onChange={(e) => setLink(l, q.key, e.target.value)}><option value="">None</option>{q.options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
                        </label>
                      ))}
                    </div></td></tr>}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
      <div className="flex flex-col gap-4 min-w-0">
        <section className={`${card} flex flex-col gap-2`}>
          <h2 className="text-sm font-bold text-neutral-200">Rules</h2>
          <Num label="Free gap between services" unit="mm" value={settings.clearance * 1000} max={200} step={5} onChange={(v) => s.change({ clearance: v / 1000, offsets: {} })} />
          <label className="flex items-center gap-2 text-xs text-neutral-300"><input type="checkbox" checked={settings.supports} onChange={(e) => s.change({ supports: e.target.checked })} /> Show hangers and supports</label>
          <details className="text-xs text-neutral-300">
            <summary className="cursor-pointer text-neutral-400">Move a whole system on the plan</summary>
            <p className="text-[11px] text-neutral-400 my-2">The plans are placed by their upper left corner. Correct them here if they do not lie on each other.</p>
            {links.filter((q) => used[q.key]).map((q) => (
              <div key={q.key} className="flex items-end gap-2 mb-2"><span className="w-16 pb-1.5 text-[11px]">{q.name.split(' ')[0]}</span>
                {(['x', 'y'] as const).map((k) => <Num key={k} label={k === 'x' ? 'Right' : 'Up'} unit="m" value={settings.shift[q.key][k]} min={-10000} max={10000} step={0.1} className="w-20" onChange={(v) => s.change({ shift: { ...settings.shift, [q.key]: { ...settings.shift[q.key], [k]: v } }, offsets: {} })} />)}
              </div>
            ))}
          </details>
        </section>
        <section className={`${card} flex flex-col gap-2 max-h-[60vh] overflow-y-auto`}>
          <h2 className="text-sm font-bold text-neutral-200">Checks</h2>
          {lost.length > 0 && <Note status="WARN" text={`Not in the model: ${lost.join(', ')}. Link them in the table, or read the levels from the projects again.`} />}
          {notes.map((n, i) => <Note key={i} {...n} />)}
          {!notes.length && !lost.length && <p className="text-xs text-neutral-400">Nothing to report.</p>}
        </section>
      </div>
    </div>
  )
}

const Note: React.FC<{ status: 'INFO' | 'WARN' | 'FAIL'; text: string; ref?: string }> = ({ status, text, ref: source }) => (
  <p className={`text-xs rounded-lg px-3 py-2 border ${status === 'FAIL' ? 'border-red-800 text-red-200 bg-red-950/40' : status === 'WARN' ? 'border-amber-800 text-amber-200 bg-amber-950/30' : 'border-neutral-800 text-neutral-300'}`}>{text}{source ? <span className="block text-[11px] text-neutral-400">{source}</span> : null}</p>
)

/** Order of the services below the beams, top one first; a typed height wins over the order. */
const Layers: React.FC<{ l: BimLevel; data: BimData }> = ({ l, data }) => {
  const s = useBimStore()
  const z = data.model.zones.find((q) => q.levelId === l.id)
  const bands = l.order.flatMap((b) => { const q = z?.bands.find((p) => p.band === b); return q ? [q] : [] })
  if (!bands.length) return <p className="text-[11px] text-neutral-400">No services on this level.</p>
  const up = (b: Band): void => {
    const shown = bands.map((q) => q.band)
    const other = shown[shown.indexOf(b) - 1]
    s.setLevel(l.id, { order: l.order.map((q) => (q === b ? other : q === other ? b : q)) })
  }
  return (
    <div className="flex flex-col gap-1.5 bg-neutral-950/50 border border-neutral-800 rounded-lg p-3">
      <div className="text-[11px] text-neutral-400">Services from the beams down. Type a height to fix a layer, 0 to let the program place it.</div>
      {bands.map((q, i) => (
        <div key={q.band} className="flex items-center gap-3">
          <button aria-label={`Move ${BAND_NAMES[q.band]} up`} disabled={!i} className="p-1 cursor-pointer text-neutral-400 hover:text-white disabled:opacity-25 disabled:cursor-default" onClick={() => up(q.band)}><ArrowUp size={13} /></button>
          <span className="w-32">{BAND_NAMES[q.band]}</span>
          <span className="w-28 text-neutral-400 tabular-nums">{Math.round(q.depth * 1000)} mm deep</span>
          <span className="w-36 text-neutral-400 tabular-nums">centre {lvl(q.z - l.elev)} m</span>
          <Num bare label={`Height of ${BAND_NAMES[q.band]}`} value={l.fixed[q.band] ?? 0} max={l.height} step={0.01} className="w-20" onChange={(v) => { const fixed = { ...l.fixed }; if (v > 0) fixed[q.band] = v; else delete fixed[q.band]; s.setLevel(l.id, { fixed }) }} />
        </div>
      ))}
      <label className="flex items-center gap-2 text-xs text-neutral-300 mt-1"><input type="checkbox" checked={!!l.shared} onChange={(e) => s.setLevel(l.id, { shared: e.target.checked })} /> Small pipes share one layer and step around each other at crossings</label>
    </div>
  )
}
