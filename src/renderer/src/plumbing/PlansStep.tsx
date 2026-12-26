import React, { useMemo, useRef, useState } from 'react'
import { Redo2, Undo2 } from 'lucide-react'
import { CAD_UNITS, type CadUnit } from '../engine/hvacProject/underlay'
import { parseDwgBuffer } from '../engine/dwgParser'
import { parseDxfText } from '../engine/dxfParser'
import { FIXTURES } from '../engine/plumbing/codes'
import { FIXTURE_BLOCKS, plId } from '../engine/plumbing/plumbingFile'
import { type LevelLinks, levelLinks, placeHeaters } from '../engine/plumbing/connect'
import type { FixtureType, PlUnderlay } from '../engine/plumbing/plTypes'
import { RecognizeDialog } from '../recognition/RecognizeDialog'
import { type PlTool, usePlumbingStore } from '../store/plumbingStore'
import { FixtureGlyph } from './FixtureGlyph'
import { PIPE_COLORS, PlumbingCanvas } from './PlumbingCanvas'
import { PlantPanel } from './PlantPanel'
import { btn, card, input } from './plUi'

const SINGLE: FixtureType[] = ['wc', 'wcv', 'urinal', 'lav', 'shower', 'bath', 'bidet', 'sink', 'dw', 'wm', 'mop', 'hose', 'df', 'fd', 'heater', 'gd', 'rd']
const same = (a: PlTool, b: PlTool): boolean => JSON.stringify(a) === JSON.stringify(b)

const FixtureFinder = ({ u, onFound, onClose }: { u: PlUnderlay; onFound: ReturnType<typeof usePlumbingStore.getState>['addFound']; onClose: () => void }): React.JSX.Element => {
  const plan = useMemo(() => ({ entities: u.entities, blocks: u.blocks, metresPerUnit: 1, hidden: new Set(Object.values(u.layers).filter((l) => !l.visible).map((l) => l.name)) }), [u])
  return <RecognizeDialog plan={plan} mode="plumbing" existing={[]} onClose={onClose} onFixtures={onFound} />
}

export const PlansStep: React.FC = () => {
  const s = usePlumbingStore()
  const { project, design, activeLevelId, tool, setTool, selection } = s
  const level = project.levels.find((l) => l.id === activeLevelId)!
  const file = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const ground = project.levels.find((l) => !l.below) ?? project.levels[0]
  const top = project.levels[project.levels.length - 1]

  const load = async (f: File | undefined): Promise<void> => {
    if (!f) return
    setBusy(true)
    setError(null)
    try {
      const parsed = f.name.toLowerCase().endsWith('.dwg') ? await parseDwgBuffer(new Uint8Array(await f.arrayBuffer())) : parseDxfText(await f.text())
      s.importUnderlay(parsed, f.name)
    } catch (e) {
      setError(`The file could not be read: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
      if (file.current) file.current.value = ''
    }
  }
  const toolButton = (t: PlTool, children: React.ReactNode, title?: string): React.JSX.Element => (
    <button title={title} aria-pressed={same(tool, t)} onClick={() => setTool(same(tool, t) ? { kind: 'select' } : t)} className={`${btn} ${same(tool, t) ? '!bg-blue-600 !text-white' : ''}`}>{children}</button>
  )
  const links = useMemo(() => levelLinks(project, level, design.floorPipes[level.id] ?? []), [project, level, design])
  const picked = level.fixtures.filter((f) => selection.includes(f.id))
  const head = 'text-[11px] font-bold text-neutral-400 mt-1'
  const others = project.levels.filter((l) => l.id !== level.id && l.fixtures.length)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {project.levels.map((l) => (
          <button key={l.id} onClick={() => s.setActiveLevel(l.id)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${l.id === level.id ? 'bg-blue-600 text-white' : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200'}`}>
            {l.name}{l.count > 1 ? ` ×${l.count}` : ''} <span className="font-normal opacity-70">({l.fixtures.length})</span>
          </button>
        ))}
        <span className="flex-1" />
        {others.length > 0 && level.fixtures.length === 0 && (
          <select aria-label="Copy layout from" value="" onChange={(e) => s.copyLayout(e.target.value, level.id)} className={input}>
            <option value="" disabled>Copy layout from…</option>
            {others.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <button className={btn} aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!s.past.length} onClick={s.undo}><Undo2 size={13} /></button>
        <button className={btn} aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!s.future.length} onClick={s.redo}><Redo2 size={13} /></button>
      </div>
      {error && <div role="alert" className="text-xs rounded-lg px-3 py-2 border border-red-800 text-red-200 bg-red-950/40">{error}</div>}
      <div className="flex gap-3 items-start">
        <div className={`${card} !p-3 w-60 shrink-0 flex flex-col gap-2 max-h-[62vh] overflow-y-auto`}>
          <span className={head}>Floor plan</span>
          <input ref={file} type="file" accept=".dxf,.dwg" className="hidden" data-testid="pl-plan-file" onChange={(e) => void load(e.target.files?.[0])} />
          <button className={btn} disabled={busy} onClick={() => file.current?.click()}>{busy ? 'Reading…' : level.underlay ? 'Replace plan (DXF, DWG)' : 'Import plan (DXF, DWG)'}</button>
          {level.underlay && (
            <>
              <span className="text-[11px] text-neutral-400 truncate" title={level.underlay.fileName}>{level.underlay.fileName}, {level.underlay.bbox.maxX - level.underlay.bbox.minX > 0 ? `${(level.underlay.bbox.maxX - level.underlay.bbox.minX).toFixed(1)} × ${(level.underlay.bbox.maxY - level.underlay.bbox.minY).toFixed(1)} m` : ''}</span>
              <label className="text-[11px] text-neutral-400 flex items-center gap-2">Unit
                <select aria-label="Plan unit" value={level.underlay.unit} onChange={(e) => s.setUnderlayUnit(e.target.value as CadUnit)} className={`${input} flex-1`}>{CAD_UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select>
              </label>
              {!level.underlay.sure && <span className="text-[11px] text-amber-300">The file does not give its unit. Check the size above.</span>}
              <button data-testid="find-fixtures" className={`${btn} !bg-emerald-700 !text-white`} onClick={() => setReading(true)}>Find the fixtures</button>
              {reading && <FixtureFinder u={level.underlay} onFound={s.addFound} onClose={() => setReading(false)} />}
              {toolButton({ kind: 'align' }, 'Align with other levels', 'Move the plan so that it lies over the other levels')}
              <details className="text-[11px] text-neutral-400"><summary className="cursor-pointer">Layers</summary>
                {Object.values(level.underlay.layers).map((l) => (
                  <label key={l.name} className="flex gap-2 items-center"><input type="checkbox" checked={l.visible} onChange={(e) => s.updateLevel(level.id, { underlay: { ...level.underlay!, layers: { ...level.underlay!.layers, [l.name]: { ...l, visible: e.target.checked } } } })} /><span className="truncate">{l.name}</span></label>
                ))}
              </details>
            </>
          )}
          <span className={head}>Groups</span>
          <div className="grid grid-cols-2 gap-1.5">{FIXTURE_BLOCKS.map((b) => <React.Fragment key={b.id}>{toolButton({ kind: 'block', id: b.id }, b.label)}</React.Fragment>)}</div>
          <span className={head}>Fixtures</span>
          <div className="grid grid-cols-4 gap-1.5">
            {SINGLE.map((t) => (
              <React.Fragment key={t}>{toolButton({ kind: 'fixture', type: t }, <>
                <span className="flex flex-col items-center w-full gap-0.5">
                  <svg width={26} height={26} viewBox={`${-Math.max(FIXTURES[t].w, FIXTURES[t].d) * 0.62} ${-Math.max(FIXTURES[t].w, FIXTURES[t].d) * 0.62} ${Math.max(FIXTURES[t].w, FIXTURES[t].d) * 1.24} ${Math.max(FIXTURES[t].w, FIXTURES[t].d) * 1.24}`} stroke="currentColor" fill="none" strokeWidth={Math.max(FIXTURES[t].w, FIXTURES[t].d) * 0.05}><FixtureGlyph type={t} /></svg>
                  <span className="text-[11px]">{FIXTURES[t].tag}</span>
                </span>
              </>, FIXTURES[t].label)}</React.Fragment>
            ))}
          </div>
          <span className={head}>Pipes</span>
          {toolButton({ kind: 'shaft' }, 'Shaft')}
          <div className="grid grid-cols-2 gap-1.5">
            {toolButton({ kind: 'guide-water' }, 'Water route', 'Point that the water pipes must pass')}
            {toolButton({ kind: 'guide-drain' }, 'Drain route', 'Point that the drains must pass')}
          </div>
          {(level.id === ground.id || level.id === project.levels[0].id) && <span className={head}>Site and plant</span>}
          <div className="grid grid-cols-2 gap-1.5">
            {level.id === ground.id && <>{toolButton({ kind: 'chamber' }, 'Chamber')}{toolButton({ kind: 'sewer' }, 'Sewer')}</>}
            {level.id === ground.id && toolButton({ kind: 'outfall' }, 'Storm outfall', 'End of the rain water drain')}
            {level.id === project.levels[0].id && <>{toolButton({ kind: 'sump' }, 'Sump pit')}{toolButton({ kind: 'interceptor' }, 'Interceptor', 'Sand trap and oil interceptor of the garage')}</>}
          </div>
          {(level.use !== 'roof' && level.count === 1 || level.id === top.id) && <span className={head}>Tank and pump room</span>}
          {level.use !== 'roof' && level.count === 1 && (
            <div className="grid grid-cols-2 gap-1.5">
              {toolButton({ kind: 'room-ground' }, 'Draw room', 'Draw the ground tank and pump room on this level')}
              {toolButton({ kind: 'groundTank' }, 'Set place', 'A room of the needed size at this place')}
            </div>
          )}
          {level.id === top.id && (
            <div className="grid grid-cols-2 gap-1.5">
              {toolButton({ kind: 'room-roof' }, 'Draw roof area', 'Draw the area for the roof tank and its pumps')}
              {toolButton({ kind: 'roofTank' }, 'Set place', 'An area of the needed size at this place')}
            </div>
          )}
          {project.site.chambers.length > 0 && level.id === ground.id && <button className={btn} onClick={() => s.setSite({ chambers: [] })}>Arrange chambers automatically</button>}
        </div>
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <PlantPanel levelId={level.id} />
          <PlumbingCanvas />
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-400 min-h-8">
            {([['cold', 'Cold water'], ['hot', 'Hot water'], ['drain', 'Drainage']] as const).map(([k, t]) => <span key={k} className="flex items-center gap-1.5"><span className="w-5 h-1 rounded" style={{ background: PIPE_COLORS[k] }} />{t}</span>)}
            <span className="flex-1" />
            {selection.length > 0 && <span>{selection.length} selected</span>}
            {picked.length > 0 && project.shafts.length > 1 && (
              <label className="flex items-center gap-1.5">Shaft
                <select aria-label="Shaft of the selection" value={picked.every((f) => f.shaftId === picked[0].shaftId) ? picked[0].shaftId ?? '' : ''} onChange={(e) => s.updateLevel(level.id, { fixtures: level.fixtures.map((f) => (selection.includes(f.id) ? { ...f, shaftId: e.target.value || undefined } : f)) })} className={input}>
                  <option value="">Nearest</option>{project.shafts.map((q) => <option key={q.id} value={q.id}>{q.tag}</option>)}
                </select>
              </label>
            )}
            {selection.length > 0 && <button className={btn} onClick={s.removeSelected}>Delete</button>}
          </div>
        </div>
      </div>
      <LevelLinksBar links={links} addHeaters={() => s.change((p) => ({ ...p, levels: p.levels.map((l) => (l.id === level.id ? { ...l, fixtures: [...l.fixtures, ...placeHeaters(p, l, plId)] } : l)) }))} select={s.setSelection} />
    </div>
  )
}

/** Says whether every fixture of the level has its cold water, hot water and drain, and corrects what is missing. */
const LevelLinksBar: React.FC<{ links: LevelLinks; addHeaters: () => void; select: (ids: string[]) => void }> = ({ links: q, addHeaters, select }) => {
  if (!q.cold[0] && !q.drain[0]) return null
  if (q.noShaft) return <div data-testid="pl-links-bar" data-ok={false} className="text-xs rounded-lg px-3 py-2 border border-amber-800 text-amber-200 bg-amber-950/30">Place a shaft. No pipe is drawn without it: the pipes run from the shaft to each fixture.</div>
  const ok = !q.open.length && !q.idle.length
  const part = (name: string, [need, have]: [number, number]): string => (need ? `${name} ${have} of ${need}` : '')
  return (
    <div data-testid="pl-links-bar" data-ok={ok} className={`flex flex-wrap items-center gap-3 text-xs rounded-lg px-3 py-2 border ${ok ? 'border-emerald-900 text-emerald-200 bg-emerald-950/20' : 'border-amber-800 text-amber-200 bg-amber-950/30'}`}>
      <span>Connected fixtures: {[part('cold water', q.cold), part('hot water', q.hot), part('drain', q.drain)].filter(Boolean).join(', ')}.</span>
      {q.noHeater && <span>No water heater on this level.</span>}
      {q.noHeater && <button className={btn} data-testid="pl-add-heaters" onClick={addHeaters}>Add water heaters</button>}
      {q.open.length > 0 && <button className={btn} onClick={() => select(q.open)}>Show the {q.open.length} without a pipe</button>}
      {q.idle.length > 0 && <button className={btn} title="No fixture of the level takes hot water from it" onClick={() => select(q.idle)}>Show {q.idle.length} unused heater{q.idle.length > 1 ? 's' : ''}</button>}
    </div>
  )
}
