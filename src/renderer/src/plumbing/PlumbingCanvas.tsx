import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePlumbingStore } from '../store/plumbingStore'
import { FIXTURES } from '../engine/plumbing/codes'
import { buildingBox, chamberPoints, insertChamber, plantPoint, sewerPoint } from '../engine/plumbing/drainage'
import { FIXTURE_BLOCKS, placeBlock, plId } from '../engine/plumbing/plumbingFile'
import { drawPipes, odOfLabel, type PipeLine } from '../engine/pipes/pipeGeometry'
import type { Fixture, FloorPipe, PlUnderlay, Point } from '../engine/plumbing/plTypes'
import { snapToWall, visible, wallSegments } from '../engine/plumbing/wallSnap'
import { FixtureGlyph } from './FixtureGlyph'
import { usePlumbingMove } from './usePlumbingMove'

const COLORS = { cold: '#38bdf8', hot: '#f87171', return: '#fb923c', drain: '#a3a34a', garage: '#a3a34a' } as const
export const PIPE_COLORS = COLORS
const ARROWS: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }

const Plan = React.memo(({ u }: { u: PlUnderlay }): React.JSX.Element => {
  const { path, texts } = useMemo(() => {
    const out: string[] = []
    const texts: { x: number; y: number; t: string }[] = []
    for (const e of visible(u)) {
      const q = e.points ?? []
      if (e.type === 'LINE') out.push(`M${e.x ?? 0} ${e.y ?? 0}L${q[0]} ${q[1]}`)
      else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
        for (let i = 0; i + 1 < q.length; i += 2) out.push(`${i ? 'L' : 'M'}${q[i]} ${q[i + 1]}`)
      } else if (e.type === 'CIRCLE' && e.radius) out.push(`M${(e.x ?? 0) + e.radius} ${e.y ?? 0}a${e.radius} ${e.radius} 0 1 0 ${-2 * e.radius} 0a${e.radius} ${e.radius} 0 1 0 ${2 * e.radius} 0`)
      else if ((e.type === 'TEXT' || e.type === 'MTEXT') && e.text && texts.length < 400) texts.push({ x: e.x ?? 0, y: e.y ?? 0, t: e.text })
    }
    return { path: out.join(''), texts }
  }, [u])
  return (
    <g pointerEvents="none">
      <path d={path} fill="none" stroke="#6b7280" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {texts.map((t, i) => <text key={i} x={t.x} y={t.y} fontSize={0.25} fill="#6b7280">{t.t}</text>)}
    </g>
  )
})
Plan.displayName = 'Plan'

type Drag = { mode: 'pan'; sx: number; sy: number; vx: number; vy: number } | { mode: 'move' } | { mode: 'box'; from: Point }

/** Pipes of one service with their fittings: at the real diameter once that is a few pixels wide. */
const PipePaths = ({ pipes, drain, color, perPx }: { pipes: FloorPipe[]; drain: boolean; color: string; perPx: number }): React.JSX.Element => {
  const mm = (q: Point): [number, number] => [q.x * 1000, q.y * 1000]
  const g = drawPipes(pipes.map((q) => ({ a: mm(q.a), b: mm(q.b), odMm: odOfLabel(q.label), drain })), perPx * 2500)
  const path = (list: PipeLine[]): string => list.map((l) => `M${l.points.map(([x, y]) => `${(x / 1000).toFixed(3)} ${(y / 1000).toFixed(3)}`).join('L')}`).join('')
  return (
    <g fill="none" stroke={color} strokeLinecap="round">
      <path d={path(g.lines)} strokeWidth={drain ? 1.8 : 1.6} vectorEffect="non-scaling-stroke" />
      <path d={path(g.joints)} strokeWidth={1} opacity={0.8} vectorEffect="non-scaling-stroke" />
    </g>
  )
}

export const PlumbingCanvas: React.FC = () => {
  const s = usePlumbingStore()
  const { tool, selection, change, setSelection } = s
  const underlay = s.project.levels.find((l) => l.id === s.activeLevelId)!.underlay
  const walls = useMemo(() => wallSegments(underlay), [underlay])
  const move = usePlumbingMove(s.activeLevelId, walls)
  const [note, setNote] = useState('')
  // during a drag: the project with the parts at their new place, and its design
  const { project, design } = move.state ?? s
  const level = project.levels.find((l) => l.id === s.activeLevelId)!
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 900, h: 560 })
  const [view, setView] = useState({ x: -3, y: -3, k: 26 })
  const [cursor, setCursor] = useState<Point | null>(null)
  const [turn, setTurn] = useState(0)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [alignFrom, setAlignFrom] = useState<Point | null>(null)

  const isGround = level.id === (project.levels.find((l) => !l.below) ?? project.levels[0]).id
  const isLowest = level.id === project.levels[0].id
  const isTop = level.id === project.levels[project.levels.length - 1].id

  const plant = (['groundTank', 'sump', 'roofTank'] as const).filter((k) => project.shafts.length > 0 && (k === 'groundTank' ? isLowest && design.water.totalUnits > 0 : k === 'sump' ? isLowest && design.drainage.sumps.length > 0 : isTop && !!design.water.roof))

  const fit = useCallback(() => {
    const p = usePlumbingStore.getState().project
    const b = buildingBox(p)
    const e = isGround ? sewerPoint(p) : { x: b.x1, y: b.y1 }
    const x0 = Math.min(b.x0, e.x) - 2
    const y0 = Math.min(b.y0, e.y) - 2
    const w = Math.max(b.x1, e.x) + 2 - x0
    const h = Math.max(b.y1, e.y) + 2 - y0
    const k = Math.min(size.w / w, size.h / h)
    setView({ x: x0 - (size.w / k - w) / 2, y: y0 - (size.h / k - h) / 2, k })
  }, [size, isGround])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The view follows the measured size of the canvas.
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect
  useEffect(fit, [size, s.activeLevelId, level.underlay])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setAlignFrom(null); setTurn(0) }, [tool])

  const moveRef = useRef(move)
  useLayoutEffect(() => { moveRef.current = move })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return
      const st = usePlumbingStore.getState()
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo() }
      else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); st.redo() }
      else if (e.ctrlKey || e.metaKey) return
      else if (k === 'escape') {
        if (moveRef.current.active()) { moveRef.current.cancel(); setDrag(null) } else st.setTool({ kind: 'select' })
      } else if (ARROWS[k] && st.selection.length) {
        e.preventDefault()
        const n = e.shiftKey ? 0.5 : 0.05
        setNote(moveRef.current.nudge(st.selection, { x: ARROWS[k][0] * n, y: ARROWS[k][1] * n }) ?? '')
      }
      else if (k === 'delete' || k === 'backspace') st.removeSelected()
      else if (k === 'r') {
        if (st.selection.length) {
          const sel = new Set(st.selection)
          st.change((p) => ({ ...p, levels: p.levels.map((l) => ({ ...l, fixtures: l.fixtures.map((f) => (sel.has(f.id) ? { ...f, rot: (f.rot + 90) % 360 } : f)) })) }))
        } else setTurn((t) => (t + 90) % 360)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const toModel = (e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect()
    return { x: view.x + (e.clientX - r.left) / view.k, y: view.y + (e.clientY - r.top) / view.k }
  }
  const round = (p: Point): Point => ({ x: Math.round(p.x * 20) / 20, y: Math.round(p.y * 20) / 20 })

  /** Fixtures that a click at p would place. */
  const candidates = (cursor: Point): Fixture[] => {
    if (tool.kind !== 'fixture' && tool.kind !== 'block') return []
    const wall = snapToWall(cursor, walls, 0.8)
    const at = wall ?? { ...round(cursor), rot: 0 }
    const rot = (at.rot + turn) % 360
    if (tool.kind === 'block') return placeBlock(FIXTURE_BLOCKS.find((b) => b.id === tool.id)!, at.x, at.y, rot)
    const flat = ['fd', 'gd', 'rd'].includes(tool.type)
    if (flat) return [{ id: 'new', type: tool.type, ...round(cursor), rot: 0 }]
    const off = wall ? FIXTURES[tool.type].d / 2 : 0
    const a = (at.rot * Math.PI) / 180
    return [{ id: 'new', type: tool.type, x: Math.round((at.x - off * Math.sin(a)) * 1000) / 1000, y: Math.round((at.y + off * Math.cos(a)) * 1000) / 1000, rot }]
  }
  const preview = cursor ? candidates(cursor) : []

  const hit = (p: Point): string | null => {
    const near = (q: Point, r: number): boolean => Math.hypot(q.x - p.x, q.y - p.y) <= Math.max(r, 7 / view.k)
    if (isGround) {
      const c = chamberPoints(project).find((q) => near(q, 0.4))
      if (c) return c.id
      if (near(sewerPoint(project), 0.5)) return 'sewer'
    }
    for (const k of plant) if (near(plantPoint(project, k), 0.6)) return k
    const g = level.guides.find((q) => near(q, 0.2))
    if (g) return g.id
    const shaft = project.shafts.find((q) => near(q, 0.35))
    const f = level.fixtures.map((q) => ({ q, d: Math.hypot(q.x - p.x, q.y - p.y) })).filter(({ q }) => near(q, Math.max(FIXTURES[q.type].w, FIXTURES[q.type].d) / 2)).sort((a, b) => a.d - b.d)[0]
    if (shaft && (!f || Math.hypot(shaft.x - p.x, shaft.y - p.y) < f.d)) return shaft.id
    return f?.q.id ?? null
  }

  const place = (p: Point): void => {
    const q = round(p)
    switch (tool.kind) {
      case 'fixture':
      case 'block':
        return change((pr) => ({ ...pr, levels: pr.levels.map((l) => (l.id === level.id ? { ...l, fixtures: [...l.fixtures, ...candidates(p).map((f) => ({ ...f, id: plId() }))] } : l)) }))
      case 'shaft':
        return change((pr) => ({ ...pr, shafts: [...pr.shafts, { id: plId(), tag: `SH-${Math.max(0, ...pr.shafts.map((x) => parseInt(x.tag.replace(/\D+/g, ''), 10) || 0)) + 1}`, ...q }] }))
      case 'guide-water':
      case 'guide-drain':
        return change((pr) => ({ ...pr, levels: pr.levels.map((l) => (l.id === level.id ? { ...l, guides: [...l.guides, { id: plId(), service: tool.kind === 'guide-water' ? 'water' as const : 'drain' as const, ...q }] } : l)) }))
      case 'chamber':
        return change((pr) => ({ ...pr, site: { ...pr.site, chambers: insertChamber(pr, { id: plId(), ...q }).map((c) => ({ ...c, id: c.id.startsWith('auto-') ? plId() : c.id })) } }))
      case 'sewer':
      case 'groundTank':
      case 'roofTank':
      case 'sump':
        s.setSite({ [tool.kind]: q })
        return s.setTool({ kind: 'select' })
      case 'align':
        if (!alignFrom) return setAlignFrom(p)
        s.moveUnderlay(p.x - alignFrom.x, p.y - alignFrom.y)
        return s.setTool({ kind: 'select' })
    }
  }

  const onDown = (e: React.PointerEvent): void => {
    (document.activeElement as HTMLElement | null)?.blur?.()
    setNote('')
    const p = toModel(e)
    if (tool.kind === 'select' || e.button) e.currentTarget.setPointerCapture(e.pointerId)
    if (e.button === 1 || e.button === 2) return setDrag({ mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y })
    if (tool.kind !== 'select') return place(p)
    const id = hit(p)
    if (!id) {
      if (e.shiftKey) return setDrag({ mode: 'box', from: p })
      setSelection([])
      return setDrag({ mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y })
    }
    const ids = e.shiftKey ? (selection.includes(id) ? selection.filter((q) => q !== id) : [...selection, id]) : selection.includes(id) ? selection : [id]
    setSelection(ids)
    if (!ids.length) return
    move.begin(ids, p)
    setDrag({ mode: 'move' })
  }
  const onMove = (e: React.PointerEvent): void => {
    if (drag?.mode === 'pan') return setView({ ...view, x: drag.vx - (e.clientX - drag.sx) / view.k, y: drag.vy - (e.clientY - drag.sy) / view.k })
    if (drag?.mode === 'move') move.move(toModel(e), 8 / view.k, e.altKey)
    setCursor(toModel(e))
  }
  const onUp = (e: React.PointerEvent): void => {
    if (drag?.mode === 'move') {
      move.end()
    } else if (drag?.mode === 'box') {
      const p = toModel(e)
      const inside = (q: Point): boolean => q.x >= Math.min(p.x, drag.from.x) && q.x <= Math.max(p.x, drag.from.x) && q.y >= Math.min(p.y, drag.from.y) && q.y <= Math.max(p.y, drag.from.y)
      setSelection([...level.fixtures, ...level.guides].filter(inside).map((q) => q.id))
    }
    setDrag(null)
  }
  const zoom = useCallback((e: WheelEvent) => {
    e.preventDefault()
    const r = box.current!.getBoundingClientRect()
    setView((v) => {
      const k = Math.min(400, Math.max(3, v.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))
      const mx = e.clientX - r.left
      const my = e.clientY - r.top
      return { k, x: v.x + mx / v.k - mx / k, y: v.y + my / v.k - my / k }
    })
  }, [])
  useEffect(() => {
    const el = box.current
    el?.addEventListener('wheel', zoom, { passive: false })
    return () => el?.removeEventListener('wheel', zoom)
  }, [zoom])

  const px = 1 / view.k
  const sel = new Set(selection)
  const pipes = design.floorPipes[level.id] ?? []
  const chambers = isGround ? chamberPoints(project) : []
  const sewer = sewerPoint(project)
  const fixture = (f: Fixture, ghost = false): React.ReactNode => (
    <g key={ghost ? `g${f.x},${f.y},${f.type}` : f.id} transform={`translate(${f.x} ${f.y}) rotate(${f.rot})`} data-fixture={ghost ? undefined : f.type} opacity={ghost ? 0.6 : 1} color={sel.has(f.id) ? '#fbbf24' : '#e5e7eb'} stroke="currentColor" strokeWidth={1.4} fill="rgba(23,23,23,.6)" style={{ vectorEffect: 'non-scaling-stroke' }}>
      <g className="[&_*]:[vector-effect:non-scaling-stroke]"><FixtureGlyph type={f.type} /></g>
    </g>
  )
  const marker = (id: string, p: Point, label: string, color: string, shape: 'box' | 'circle'): React.ReactNode => (
    <g key={id} transform={`translate(${p.x} ${p.y})`} stroke={sel.has(id) ? '#fbbf24' : color} fill="rgba(23,23,23,.8)">
      {shape === 'box' ? <rect x={-0.35} y={-0.35} width={0.7} height={0.7} strokeWidth={2 * px} /> : <circle r={0.4} strokeWidth={2 * px} />}
      <text x={0.5} y={-0.4} fontSize={12 * px} stroke="none" fill={sel.has(id) ? '#fbbf24' : color}>{label}</text>
    </g>
  )

  return (
    <div ref={box} data-testid="pl-canvas" className="relative w-full h-[62vh] min-h-[420px] bg-neutral-950 border border-neutral-800 rounded-2xl overflow-hidden touch-none select-none" style={{ cursor: tool.kind === 'select' ? (drag?.mode === 'pan' ? 'grabbing' : 'default') : 'crosshair' }}>
      <svg width={size.w} height={size.h} viewBox={`${view.x} ${view.y} ${size.w / view.k} ${size.h / view.k}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { if (drag?.mode !== 'move') { setCursor(null); setDrag(null) } }} onPointerCancel={() => { move.cancel(); setDrag(null) }} onContextMenu={(e) => e.preventDefault()}>
        <defs>
          <pattern id="pl-grid" width={1} height={1} patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#1f2937" strokeWidth={px} /></pattern>
        </defs>
        {view.k > 9 && <rect x={view.x} y={view.y} width={size.w / view.k} height={size.h / view.k} fill="url(#pl-grid)" />}
        {level.underlay && <Plan u={level.underlay} />}
        <g pointerEvents="none">
          {(['drain', 'garage', 'cold', 'hot', 'return'] as const).map((k) => <PipePaths key={k} pipes={pipes.filter((q) => q.service === k)} drain={k === 'drain' || k === 'garage'} color={COLORS[k]} perPx={px} />)}
          {pipes.map((q, i) => (
            <g key={i}>
              {q.length * view.k > 60 && (
                <text transform={`translate(${(q.a.x + q.b.x) / 2} ${(q.a.y + q.b.y) / 2}) rotate(${q.a.x === q.b.x ? -90 : 0})`} y={(q.service === 'cold' ? -1 : 1) * (odOfLabel(q.label) / 2000) + (q.service === 'cold' ? -4 : 12) * px} fontSize={10 * px} textAnchor="middle" fill={COLORS[q.service]}>{q.label}</text>
              )}
            </g>
          ))}
        </g>
        <g pointerEvents="none">
          {design.mains.filter((q) => q.levelId === level.id).map((q, i) => (
            <line key={i} x1={q.a.x} y1={q.a.y} x2={q.b.x} y2={q.b.y} stroke={COLORS[q.service === 'cold' ? 'cold' : 'drain']} strokeWidth={3} strokeDasharray="10 5" vectorEffect="non-scaling-stroke"><title>{q.label}</title></line>
          ))}
        </g>
        {isGround && chambers.length > 0 && (
          <polyline points={[...chambers, sewer].map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={COLORS.drain} strokeWidth={3} strokeDasharray="10 5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        )}
        {level.fixtures.map((f) => fixture(f))}
        {level.guides.map((g) => (
          <circle key={g.id} cx={g.x} cy={g.y} r={5 * px} fill={sel.has(g.id) ? '#fbbf24' : COLORS[g.service === 'water' ? 'cold' : 'drain']} />
        ))}
        {project.shafts.map((q) => (
          <g key={q.id} data-testid="pl-shaft" transform={`translate(${q.x} ${q.y})`}>
            <rect x={-0.35} y={-0.3} width={0.7} height={0.6} fill="rgba(16,185,129,.15)" stroke={sel.has(q.id) ? '#fbbf24' : '#10b981'} strokeWidth={2 * px} />
            <text x={0.42} y={-0.32} fontSize={12 * px} fill={sel.has(q.id) ? '#fbbf24' : '#10b981'}>{q.tag}</text>
          </g>
        ))}
        {chambers.map((c, i) => marker(c.id, c, design.drainage.chambers[i]?.tag ?? 'IC', '#a3a34a', 'box'))}
        {isGround && marker('sewer', sewer, 'Sewer', '#f59e0b', 'circle')}
        {plant.map((k) => marker(k, plantPoint(project, k), k === 'groundTank' ? 'Tank and pumps' : k === 'sump' ? 'Sump' : 'Roof tank', k === 'sump' ? '#a3a34a' : '#38bdf8', 'box'))}
        {move.state?.guides.x !== undefined && <line x1={move.state.guides.x} x2={move.state.guides.x} y1={view.y} y2={view.y + size.h / view.k} stroke="#22c55e" strokeWidth={px} strokeDasharray={`${6 * px} ${4 * px}`} pointerEvents="none" />}
        {move.state?.guides.y !== undefined && <line y1={move.state.guides.y} y2={move.state.guides.y} x1={view.x} x2={view.x + size.w / view.k} stroke="#22c55e" strokeWidth={px} strokeDasharray={`${6 * px} ${4 * px}`} pointerEvents="none" />}
        {preview.map((f) => fixture(f, true))}
        {tool.kind === 'align' && alignFrom && cursor && <line x1={alignFrom.x} y1={alignFrom.y} x2={cursor.x} y2={cursor.y} stroke="#fbbf24" strokeWidth={2 * px} />}
        {drag?.mode === 'box' && cursor && <rect x={Math.min(drag.from.x, cursor.x)} y={Math.min(drag.from.y, cursor.y)} width={Math.abs(cursor.x - drag.from.x)} height={Math.abs(cursor.y - drag.from.y)} fill="rgba(251,191,36,.1)" stroke="#fbbf24" strokeWidth={px} />}
      </svg>
      <button onClick={fit} className="absolute right-3 top-3 px-3 py-1.5 rounded-lg text-xs font-bold bg-neutral-900 border border-neutral-700 text-neutral-200 cursor-pointer">Fit</button>
      <div className="absolute left-3 bottom-3 right-3 text-[11px] text-neutral-400 pointer-events-none">
        {move.state?.problem || note ? <span className="text-amber-400" data-testid="pl-move-problem">{move.state?.problem ?? note}</span> : hint(tool.kind, !!alignFrom)}
        {cursor && <span className="float-right font-mono">{cursor.x.toFixed(2)}, {cursor.y.toFixed(2)} m</span>}
      </div>
    </div>
  )
}

function hint(kind: string, second: boolean): string {
  switch (kind) {
    case 'fixture':
    case 'block': return 'Click near a wall: the back turns to the wall. R rotates, Esc ends.'
    case 'shaft': return 'Click where the pipes go up. A shaft is shown on all levels.'
    case 'guide-water': return 'Click a point that the water pipes of this level must pass.'
    case 'guide-drain': return 'Click a point that the drains of this level must pass.'
    case 'chamber': return 'Click to add an inspection chamber to the outside drain.'
    case 'align': return second ? 'Click the place where this point belongs.' : 'Click a point of the plan, a column corner for example.'
    case 'select': return 'Drag any part to move it: the pipes follow. Arrow keys: 50 mm, with Shift 500 mm. Alt: no snap. Shift+drag selects an area, R rotates, Delete removes, Ctrl+Z undoes.'
    default: return 'Click the location.'
  }
}
