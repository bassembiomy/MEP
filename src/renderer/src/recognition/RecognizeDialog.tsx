import React, { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import type { DxfEntity } from '../store/projectStore'
import { FIXTURES, FIXTURE_TYPES } from '../engine/plumbing/codes'
import type { FixtureType } from '../engine/plumbing/plTypes'
import { blockGroups, placeFixtures, shaftPoints, type FoundFixture } from '../engine/recognition/fixtures'
import { KIND_LIST, ROOM_KINDS, type RoomKind } from '../engine/recognition/kinds'
import { centreOf, findRooms, inside, type FoundRoom } from '../engine/recognition/rooms'

export interface RecognizePlan {
  entities: readonly DxfEntity[]
  /** Undefined: the plan was imported by an older version and has no block names. */
  blocks?: readonly DxfEntity[]
  metresPerUnit: number
  hidden: ReadonlySet<string>
  /** The drawing has y up. */
  yUp?: boolean
}
interface Props {
  plan: RecognizePlan
  mode: 'hvac' | 'fire' | 'plumbing'
  /** Rooms that are already there, in drawing units. */
  existing: readonly number[][]
  onClose: () => void
  onRooms?: (rooms: FoundRoom[]) => void
  onFixtures?: (fixtures: FoundFixture[], shafts: { x: number; y: number }[]) => void
}
interface Row { room: FoundRoom; use: boolean; there: boolean }

const COLORS: Partial<Record<RoomKind, string>> = { bathroom: '#22d3ee', toilet: '#22d3ee', kitchen: '#fb923c', corridor: '#a3a3a3', stair: '#f87171', lift: '#f87171', shaft: '#c084fc', garage: '#94a3b8', balcony: '#4ade80' }
const field = 'bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1 text-xs text-neutral-200'
const action = 'px-3 py-2 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default'

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`
const isUsed = (mode: Props['mode'], kind: RoomKind): boolean => (mode === 'hvac' ? ROOM_KINDS[kind].hvac !== null : mode === 'fire' ? kind === 'stair' || ROOM_KINDS[kind].fire !== null : true)

export function RecognizeDialog({ plan, mode, existing, onClose, onRooms, onFixtures }: Props): React.JSX.Element {
  const k = plan.metresPerUnit
  const [layers, setLayers] = useState<string[] | undefined>()
  const [ticked, setTicked] = useState<string[] | null>(null)
  const found = useMemo(() => findRooms({ entities: plan.entities, blocks: plan.blocks, metresPerUnit: k, isVisible: (l) => !plan.hidden.has(l), wallLayers: layers }), [plan, k, layers])
  const groups = useMemo(() => (mode === 'plumbing' ? blockGroups(plan.blocks ?? [], k, found.rooms) : []), [mode, plan, k, found])
  const fresh = (): Row[] => found.rooms.map((room) => {
    const c = centreOf(room.polygon)
    const there = existing.some((p) => inside(p, c.x, c.y))
    return { room, there, use: !there && isUsed(mode, room.kind) }
  })
  const [state, setState] = useState(() => ({ found, rows: fresh(), types: {} as Record<string, FixtureType | null>, shafts: true }))
  // a new search starts a new list
  if (state.found !== found) setState({ found, rows: fresh(), types: {}, shafts: true })
  const { rows } = state
  const types = Object.fromEntries(groups.map((g) => [g.name, g.name in state.types ? state.types[g.name] : g.guess]))
  const patch = (i: number, v: { use?: boolean; name?: string; kind?: RoomKind }): void =>
    setState({ ...state, rows: rows.map((r, n) => (n !== i ? r : { ...r, use: v.use ?? (v.kind ? isUsed(mode, v.kind) : r.use), room: { ...r.room, ...(v.name === undefined ? {} : { name: v.name, check: undefined }), ...(v.kind === undefined ? {} : { kind: v.kind, check: undefined }) } })) })

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const box = useMemo(() => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    const add = (p: readonly number[]): void => {
      for (let i = 0; i + 1 < p.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, p[i]), Math.min(y0, p[i + 1]), Math.max(x1, p[i]), Math.max(y1, p[i + 1])]
    }
    found.rooms.forEach((r) => add(r.polygon))
    if (x0 > x1) for (const e of plan.entities) if (e.points) add(e.points)
    return x0 > x1 ? [0, 0, 1, 1] : [x0, y0, x1, y1]
  }, [found, plan])
  const size = Math.max(box[2] - box[0], box[3] - box[1])
  const m = size * 0.06
  const lines = useMemo(() => {
    let d = ''
    for (const e of plan.entities) {
      if (plan.hidden.has(e.layer || '0') || !e.points || (e.type !== 'LINE' && e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE')) continue
      if (e.type === 'LINE') d += `M${e.x} ${e.y}L${e.points[0]} ${e.points[1]}`
      else for (let i = 0; i + 1 < e.points.length; i += 2) d += `${i ? 'L' : 'M'}${e.points[i]} ${e.points[i + 1]}`
    }
    return d
  }, [plan])
  const fixtures = mode === 'plumbing' ? placeFixtures(plan.blocks ?? [], k, types, rows.map((r) => r.room)) : []
  const shafts = mode === 'plumbing' && state.shafts ? shaftPoints(rows.map((r) => r.room), k) : []
  const chosen = rows.filter((r) => r.use)
  const all = [...new Set(plan.entities.filter((e) => e.type !== 'TEXT' && e.type !== 'MTEXT' && !plan.hidden.has(e.layer || '0')).map((e) => e.layer || '0'))].sort()
  const on = ticked ?? found.wallLayers
  const apply = (): void => {
    if (mode === 'plumbing') onFixtures?.(fixtures, shafts)
    else onRooms?.(chosen.map((r) => r.room))
    onClose()
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Read the floor plan" data-testid="recognize-dialog" className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="bg-neutral-900 border border-neutral-800 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col text-neutral-200">
        <div className="flex items-start gap-3 px-5 py-4 border-b border-neutral-800">
          <div className="flex-1">
            <h2 className="text-sm font-semibold">Read the floor plan</h2>
            <p className="text-xs text-neutral-400 mt-1">
              {count(found.rooms.length, 'room')} found{found.byName ? ' from the wall layers' : layers ? ' from your layers' : ' from all lines, because no layer is named as walls'}. Check the names and types, then add them.
            </p>
          </div>
          <button aria-label="Close" onClick={onClose} className="p-1 text-neutral-400 hover:text-white cursor-pointer"><X size={16} /></button>
        </div>
        <div className="flex gap-4 p-5 min-h-0 flex-1">
          <div className="flex-1 min-w-0 flex flex-col gap-3">
            <svg viewBox={`${box[0] - m} ${(plan.yUp ? -box[3] : box[1]) - m} ${box[2] - box[0] + 2 * m} ${box[3] - box[1] + 2 * m}`} className="w-full h-[50vh] bg-neutral-950 rounded-xl border border-neutral-800">
              <g transform={plan.yUp ? 'scale(1 -1)' : undefined}>
                <path d={lines} fill="none" stroke="#525252" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                {rows.map((r, i) => <polygon key={i} points={r.room.polygon.join(' ')} fill={COLORS[r.room.kind] ?? '#60a5fa'} fillOpacity={mode === 'plumbing' || r.use ? 0.3 : 0.06} stroke={r.room.check ? '#fbbf24' : COLORS[r.room.kind] ?? '#60a5fa'} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
                {fixtures.map((q, i) => (
                  <g key={i} transform={`translate(${q.x / k} ${q.y / k}) rotate(${q.rot}) scale(${1 / k})`}>
                    <rect x={-FIXTURES[q.type].w / 2} y={-FIXTURES[q.type].d / 2} width={FIXTURES[q.type].w} height={FIXTURES[q.type].d} fill="#22d3ee" fillOpacity={0.5} stroke="#a5f3fc" vectorEffect="non-scaling-stroke" />
                    <line x1={-FIXTURES[q.type].w / 2} x2={FIXTURES[q.type].w / 2} y1={-FIXTURES[q.type].d / 2} y2={-FIXTURES[q.type].d / 2} stroke="#fff" strokeWidth={3} vectorEffect="non-scaling-stroke" />
                  </g>
                ))}
              </g>
              {rows.map((r, i) => {
                const c = centreOf(r.room.polygon)
                return <text key={i} x={c.x} y={plan.yUp ? -c.y : c.y} fontSize={size / 62} fill="#fff" textAnchor="middle">{r.room.name}</text>
              })}
            </svg>
            {found.open.length > 0 && (
              <p role="status" className="text-xs text-amber-300">
                No closed room around: {[...new Set(found.open.map((q) => q.name))].slice(0, 12).join(', ')}. The walls there do not meet. Try other layers, or draw these by hand.
              </p>
            )}
            <details className="text-xs text-neutral-400" open={found.rooms.length === 0}>
              <summary className="cursor-pointer">Layers of the walls ({on.length})</summary>
              <div className="flex flex-wrap gap-x-4 gap-y-1 max-h-32 overflow-y-auto my-2">
                {all.map((l) => (
                  <label key={l} className="flex items-center gap-1.5"><input type="checkbox" checked={on.includes(l)} onChange={(e) => setTicked(e.target.checked ? [...on, l] : on.filter((q) => q !== l))} />{l}</label>
                ))}
              </div>
              <button data-testid="recognize-again" disabled={!ticked || on.length === 0} onClick={() => { setLayers(on); setTicked(null) }} className={`${action} bg-neutral-800 text-neutral-200`}>Search again</button>
            </details>
          </div>
          <div className="w-[400px] shrink-0 overflow-y-auto flex flex-col gap-3">
            {mode === 'plumbing' && (
              <>
                <h3 className="text-xs font-semibold text-neutral-400">Blocks and fixtures</h3>
                {!plan.blocks && <p className="text-xs text-amber-300">This plan was imported by an older version without its block names. Import the file again to find the fixtures.</p>}
                {plan.blocks && groups.length === 0 && <p className="text-xs text-neutral-400">No sanitary blocks in this file. They may be drawn as loose lines; place the fixtures by hand.</p>}
                {groups.map((g) => (
                  <label key={g.name} className="flex items-center gap-2 text-xs">
                    <span className="flex-1 truncate" title={g.name}>{g.name} <span className="text-neutral-400">×{g.count}, {g.w} x {g.d} m</span></span>
                    <select aria-label={`Fixture for ${g.name}`} className={`${field} w-40`} value={types[g.name] ?? ''} onChange={(e) => setState({ ...state, types: { ...state.types, [g.name]: (e.target.value || null) as FixtureType | null } })}>
                      <option value="">Not a fixture</option>
                      {FIXTURE_TYPES.map((t) => <option key={t} value={t}>{FIXTURES[t].label}</option>)}
                    </select>
                  </label>
                ))}
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={state.shafts} onChange={(e) => setState({ ...state, shafts: e.target.checked })} />Add the shafts named on the plan ({shaftPoints(rows.map((r) => r.room), k).length})</label>
              </>
            )}
            <h3 className="text-xs font-semibold text-neutral-400">Rooms</h3>
            {rows.map((r, i) => (
              <div key={i} data-testid="found-room" className="flex items-center gap-2 text-xs">
                {mode !== 'plumbing' && <input type="checkbox" aria-label={`Add ${r.room.name}`} disabled={r.there} checked={r.use} onChange={(e) => patch(i, { use: e.target.checked })} />}
                <input aria-label="Room name" className={`${field} flex-1 min-w-0 ${r.room.check ? '!border-amber-600' : ''}`} value={r.room.name} onChange={(e) => patch(i, { name: e.target.value })} />
                <span className="w-14 text-right text-neutral-400">{r.room.areaM2.toFixed(1)} m²</span>
                {r.there ? <span className="w-32 text-neutral-400">Already added</span> : (
                  <select aria-label="Room type" className={`${field} w-32`} value={r.room.kind} onChange={(e) => patch(i, { kind: e.target.value as RoomKind })}>
                    {KIND_LIST.map((q) => <option key={q} value={q}>{ROOM_KINDS[q].label}</option>)}
                  </select>
                )}
              </div>
            ))}
            {rows.some((r) => r.room.check) && <p className="text-xs text-amber-300">Orange: no name on the plan, or several names in one open space.</p>}
            {mode === 'hvac' && <p className="text-xs text-neutral-400">Baths, kitchens, stairs, shafts and stores are left out of the cooling. Tick them to add them.</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-neutral-800">
          <button onClick={onClose} className={`${action} text-neutral-400 hover:text-neutral-200`}>Cancel</button>
          <button data-testid="recognize-apply" disabled={mode === 'plumbing' ? fixtures.length + shafts.length === 0 : chosen.length === 0} onClick={apply} className={`${action} bg-emerald-700 text-white`}>
            {mode === 'plumbing' ? `Add ${count(fixtures.length, 'fixture')}${shafts.length ? ` and ${count(shafts.length, 'shaft')}` : ''}` : `Add ${count(chosen.length, 'room')}`}
          </button>
        </div>
      </div>
    </div>
  )
}
