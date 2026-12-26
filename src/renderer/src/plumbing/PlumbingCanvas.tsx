import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePlumbingStore } from '../store/plumbingStore'
import { FIXTURES } from '../engine/plumbing/codes'
import { connections } from '../engine/plumbing/floors'
import { buildingBox, chamberPoints, insertChamber, outfallPoint, plantPoint, sewerPoint, trapPoint } from '../engine/plumbing/drainage'
import { crossed, plantIds, turnAgainst } from '../engine/plumbing/moveParts'
import { insideRoom, TANK_FAMILIES } from '../engine/plumbing/plantRoom'
import { PlantShape } from './PlantShape'
import { FIXTURE_BLOCKS, placeBlock, plId } from '../engine/plumbing/plumbingFile'
import { drawPipes, odOfLabel, type PipeLine } from '../engine/pipes/pipeGeometry'
import type { Fixture, FloorPipe, PipeService, PlUnderlay, Point } from '../engine/plumbing/plTypes'
import { snapToWall, visible, wallSegments } from '../engine/plumbing/wallSnap'
import { FixtureGlyph } from './FixtureGlyph'
import { usePlumbingMove } from './usePlumbingMove'

const COLORS = { cold: '#38bdf8', hot: '#f87171', return: '#fb923c', drain: '#a3a34a', garage: '#a3a34a' } as const
export const PIPE_COLORS = COLORS
const NO_PIPES: FloorPipe[] = []
const ARROWS: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }

interface View { x: number; y: number; k: number }
/** Side of the tiles of the imported plan, m: only the tiles in view are drawn. */
const TILE = 8
/** The imported plan on its own canvas under the parts: a large file stays quick to move and zoom. */
const Plan = React.memo(({ u, view, size }: { u: PlUnderlay; view: View; size: { w: number; h: number } }): React.JSX.Element => {
  const ref = useRef<HTMLCanvasElement>(null)
  const { tiles, texts } = useMemo(() => {
    const tiles = new Map<string, { path: Path2D; x0: number; y0: number; x1: number; y1: number }>()
    const texts: { x: number; y: number; t: string }[] = []
    const line = (x0: number, y0: number, x1: number, y1: number, draw: (p: Path2D) => void): void => {
      const key = `${Math.floor((x0 + x1) / 2 / TILE)},${Math.floor((y0 + y1) / 2 / TILE)}`
      let t = tiles.get(key)
      if (!t) tiles.set(key, (t = { path: new Path2D(), x0, y0, x1, y1 }))
      draw(t.path)
      t.x0 = Math.min(t.x0, x0, x1)
      t.y0 = Math.min(t.y0, y0, y1)
      t.x1 = Math.max(t.x1, x0, x1)
      t.y1 = Math.max(t.y1, y0, y1)
    }
    const seg = (a: number, b: number, c: number, d: number): void => line(a, b, c, d, (p) => { p.moveTo(a, b); p.lineTo(c, d) })
    for (const e of visible(u)) {
      const q = e.points ?? []
      const [x, y] = [e.x ?? 0, e.y ?? 0]
      if (e.type === 'LINE') seg(x, y, q[0], q[1])
      else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
        for (let i = 2; i + 1 < q.length; i += 2) seg(q[i - 2], q[i - 1], q[i], q[i + 1])
      } else if (e.type === 'CIRCLE' && e.radius) {
        const r = e.radius
        line(x - r, y - r, x + r, y + r, (p) => { p.moveTo(x + r, y); p.arc(x, y, r, 0, 2 * Math.PI) })
      } else if ((e.type === 'TEXT' || e.type === 'MTEXT') && e.text) texts.push({ x, y, t: e.text })
    }
    return { tiles: [...tiles.values()], texts }
  }, [u])
  useLayoutEffect(() => {
    const el = ref.current
    const c = el?.getContext('2d')
    if (!el || !c) return
    const dpr = window.devicePixelRatio || 1
    const [w, h] = [Math.round(size.w * dpr), Math.round(size.h * dpr)]
    if (el.width !== w || el.height !== h) { el.width = w; el.height = h }
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, w, h)
    const k = view.k * dpr
    c.setTransform(k, 0, 0, k, -view.x * k, -view.y * k)
    const [x1, y1] = [view.x + size.w / view.k, view.y + size.h / view.k]
    c.strokeStyle = c.fillStyle = '#6b7280'
    c.lineWidth = 1 / view.k
    for (const t of tiles) if (t.x1 >= view.x && t.x0 <= x1 && t.y1 >= view.y && t.y0 <= y1) c.stroke(t.path)
    // text below 4 pixels cannot be read
    if (0.25 * view.k < 4) return
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.font = `${0.25 * view.k}px sans-serif`
    for (const t of texts) if (t.x > view.x - 5 && t.x < x1 && t.y > view.y && t.y < y1 + 1) c.fillText(t.t, (t.x - view.x) * view.k, (t.y - view.y) * view.k)
  }, [tiles, texts, view, size])
  return <canvas ref={ref} className="absolute inset-0 w-full h-full pointer-events-none" />
})
Plan.displayName = 'Plan'

type Drag = { mode: 'pan'; sx: number; sy: number; vx: number; vy: number; k: number } | { mode: 'move' } | { mode: 'box'; from: Point }

/** Pipes of one service with their fittings: at the real diameter once that is a few pixels wide. */
const PipePaths = React.memo(({ pipes, drain, color, perPx }: { pipes: FloorPipe[]; drain: boolean; color: string; perPx: number }): React.JSX.Element => {
  const mm = (q: Point): [number, number] => [q.x * 1000, q.y * 1000]
  const g = drawPipes(pipes.map((q) => ({ a: mm(q.a), b: mm(q.b), odMm: odOfLabel(q.label), drain })), perPx * 2500)
  const path = (list: PipeLine[]): string => list.map((l) => `M${l.points.map(([x, y]) => `${(x / 1000).toFixed(3)} ${(y / 1000).toFixed(3)}`).join('L')}`).join('')
  return (
    <g fill="none" stroke={color} strokeLinecap="round">
      <path d={path(g.lines)} strokeWidth={drain ? 1.8 : 1.6} vectorEffect="non-scaling-stroke" />
      <path d={path(g.joints)} strokeWidth={1} opacity={0.8} vectorEffect="non-scaling-stroke" />
    </g>
  )
})
PipePaths.displayName = 'PipePaths'

/** Waits for the next frame and keeps only the last call: a fast mouse sends many events for each frame. */
function useFrame(): (f: () => void) => void {
  const id = useRef(0)
  const next = useRef<(() => void)[]>([])
  useEffect(() => () => cancelAnimationFrame(id.current), [])
  return useCallback((f) => {
    next.current.push(f)
    if (!id.current) id.current = requestAnimationFrame(() => { id.current = 0; const all = next.current; next.current = []; all.forEach((q) => q()) })
  }, [])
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
  const onFrame = useFrame()
  const [turn, setTurn] = useState(0)
  const [drag, setDrag] = useState<Drag | null>(null)
  /** Corners of the tank room that is being drawn. */
  const [corners, setCorners] = useState<Point[]>([])
  const [alignFrom, setAlignFrom] = useState<Point | null>(null)

  const isGround = level.id === (project.levels.find((l) => !l.below) ?? project.levels[0]).id
  const isLowest = level.id === project.levels[0].id
  const isTop = level.id === project.levels[project.levels.length - 1].id

  const plant = isLowest && project.shafts.length > 0 && design.drainage.sumps.length > 0 ? (['sump'] as const) : []

  const fit = useCallback(() => {
    const { project: p, design: d } = usePlumbingStore.getState()
    const b = buildingBox(p)
    const all = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y1 }, ...(isGround ? [sewerPoint(p)] : []), ...[d.plant.ground, d.plant.roof].flatMap((r) => (r?.levelId === s.activeLevelId ? r.room : []))]
    const x0 = Math.min(...all.map((q) => q.x)) - 2
    const y0 = Math.min(...all.map((q) => q.y)) - 2
    const w = Math.max(...all.map((q) => q.x)) + 2 - x0
    const h = Math.max(...all.map((q) => q.y)) + 2 - y0
    const k = Math.min(size.w / w, size.h / h)
    setView({ x: x0 - (size.w / k - w) / 2, y: y0 - (size.h / k - h) / 2, k })
  }, [size, isGround, s.activeLevelId])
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
  useEffect(() => { setAlignFrom(null); setTurn(0); setCorners([]) }, [tool, s.activeLevelId])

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
        const kind = (['ground', 'roof'] as const).find((q) => st.selection.includes(plantIds.tank(q)))
        const r = kind && st.design.plant[kind]
        if (r) st.setPlant(kind, { outline: r.room.flatMap((q) => [q.x, q.y]), tank: { x: r.body.x, y: r.body.y }, rot: turnAgainst(r) ? 0 : 90 })
        else if (st.selection.length) {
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

  const rooms = [design.plant.ground, design.plant.roof].filter((r) => !!r && r.levelId === level.id && project.shafts.length > 0) as NonNullable<typeof design.plant.ground>[]
  const leaders = isTop || isGround ? design.leaders : []
  const garage = isLowest && !!design.drainage.interceptor
  const roomKind = tool.kind === 'room-ground' ? 'ground' as const : tool.kind === 'room-roof' ? 'roof' as const : null
  /** A corner of the drawn room: on a wall end when one is near, else in line with the corners before it. */
  const cornerAt = (p: Point): Point => {
    const reach = 10 / view.k
    const near = (q: Point): boolean => Math.hypot(q.x - p.x, q.y - p.y) < reach
    if (corners.length > 2 && near(corners[0])) return corners[0]
    const end = walls.flatMap((w) => [{ x: w[0], y: w[1] }, { x: w[2], y: w[3] }]).filter(near).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0]
    if (end) return { x: Math.round(end.x * 1000) / 1000, y: Math.round(end.y * 1000) / 1000 }
    const q = round(p)
    for (const k of ['x', 'y'] as const) {
      const line = [corners[corners.length - 1], corners[0]].find((c) => c && Math.abs(c[k] - p[k]) < reach)
      if (line) q[k] = line[k]
    }
    return q
  }
  const closeRoom = (list: Point[]): void => {
    if (!roomKind) return
    if (list.length < 3 || crossed(list)) return setNote('The sides of the room cross. Draw it again.'), setCorners([])
    s.setPlant(roomKind, { outline: list.flatMap((q) => [q.x, q.y]), tank: null, rot: null, levelId: roomKind === 'ground' ? level.id : null })
    s.setTool({ kind: 'select' })
    setSelection([plantIds.room(roomKind)])
  }

  const hit = (p: Point): string | null => {
    const near = (q: Point, r: number): boolean => Math.hypot(q.x - p.x, q.y - p.y) <= Math.max(r, 7 / view.k)
    for (const r of rooms) {
      // corners can be taken once the room is selected
      const i = selection.some((id) => id.startsWith(`room:${r.kind}`) || id.startsWith(`corner:${r.kind}`)) ? r.room.findIndex((q) => near(q, 0)) : -1
      if (i >= 0) return plantIds.corner(r.kind, i)
    }
    const leader = leaders.find((q) => near(q.at, 0.12))
    if (leader) return plantIds.leader(leader.id)
    if (garage && near(trapPoint(project), 0.6)) return 'interceptor'
    if (isGround && leaders.length && near(outfallPoint(project), 0.5)) return 'outfall'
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
    if (f) return f.q.id
    for (const r of rooms) {
      const a = (-r.body.rot * Math.PI) / 180
      const [dx, dy] = [p.x - r.body.x, p.y - r.body.y]
      if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < r.body.w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < r.body.d / 2) return r.drawn ? plantIds.tank(r.kind) : plantIds.room(r.kind)
      if (insideRoom(p, r.room)) return plantIds.room(r.kind)
    }
    return null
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
      case 'sump':
      case 'outfall':
      case 'interceptor':
        s.setSite({ [tool.kind]: q })
        return s.setTool({ kind: 'select' })
      case 'groundTank':
      case 'roofTank': {
        const kind = tool.kind === 'groundTank' ? 'ground' as const : 'roof' as const
        change((pr) => ({ ...pr, site: { ...pr.site, [tool.kind]: q, plant: { ...pr.site.plant, [kind]: { ...pr.site.plant?.[kind], outline: null, tank: null, rot: null, levelId: kind === 'ground' ? level.id : null } } } }))
        s.setTool({ kind: 'select' })
        return setSelection([plantIds.room(kind)])
      }
      case 'room-ground':
      case 'room-roof': {
        const c = cornerAt(p)
        if (corners.length > 2 && c === corners[0]) return closeRoom(corners)
        if (corners.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < 0.05)) return
        return setCorners([...corners, c])
      }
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
    if (e.button === 1 || e.button === 2) return setDrag({ mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, k: view.k })
    if (tool.kind !== 'select') return place(p)
    const id = hit(p)
    if (!id) {
      if (e.shiftKey) return setDrag({ mode: 'box', from: p })
      setSelection([])
      return setDrag({ mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, k: view.k })
    }
    const ids = e.shiftKey ? (selection.includes(id) ? selection.filter((q) => q !== id) : [...selection, id]) : selection.includes(id) ? selection : [id]
    setSelection(ids)
    if (!ids.length) return
    move.begin(ids, p)
    setDrag({ mode: 'move' })
  }
  const onMove = (e: React.PointerEvent): void => {
    if (drag?.mode === 'pan') {
      const [cx, cy] = [e.clientX, e.clientY]
      return onFrame(() => setView((v) => ({ ...v, x: drag.vx - (cx - drag.sx) / drag.k, y: drag.vy - (cy - drag.sy) / drag.k })))
    }
    if (drag?.mode === 'move') move.move(toModel(e), 8 / view.k, e.altKey)
    const at = toModel(e)
    onFrame(() => setCursor(at))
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
    const [cx, cy, dy] = [e.clientX, e.clientY, e.deltaY]
    onFrame(() => setView((v) => {
      const k = Math.min(400, Math.max(3, v.k * (dy < 0 ? 1.15 : 1 / 1.15)))
      const mx = cx - r.left
      const my = cy - r.top
      return { k, x: v.x + mx / v.k - mx / k, y: v.y + my / v.k - my / k }
    }))
  }, [onFrame])
  useEffect(() => {
    const el = box.current
    el?.addEventListener('wheel', zoom, { passive: false })
    return () => el?.removeEventListener('wheel', zoom)
  }, [zoom])

  const px = 1 / view.k
  const sel = new Set(selection)
  const pipes = design.floorPipes[level.id] ?? NO_PIPES
  const chambers = isGround ? chamberPoints(project) : []
  const sewer = sewerPoint(project)
  const fixture = (f: Fixture, ghost = false): React.ReactNode => (
    <g key={ghost ? `g${f.x},${f.y},${f.type}` : f.id} transform={`translate(${f.x} ${f.y}) rotate(${f.rot})`} data-fixture={ghost ? undefined : f.type} opacity={ghost ? 0.6 : 1} color={sel.has(f.id) ? '#fbbf24' : '#e5e7eb'} stroke="currentColor" strokeWidth={1.4} fill="rgba(23,23,23,.3)" style={{ vectorEffect: 'non-scaling-stroke' }}>
      <g className="[&_*]:[vector-effect:non-scaling-stroke]"><FixtureGlyph type={f.type} /></g>
    </g>
  )
  const marker = (id: string, p: Point, label: string, color: string, shape: 'box' | 'circle'): React.ReactNode => (
    <g key={id} transform={`translate(${p.x} ${p.y})`} stroke={sel.has(id) ? '#fbbf24' : color} fill="rgba(23,23,23,.8)">
      {shape === 'box' ? <rect x={-0.35} y={-0.35} width={0.7} height={0.7} strokeWidth={2 * px} /> : <circle r={0.4} strokeWidth={2 * px} />}
      <text x={0.5} y={-0.4} fontSize={12 * px} stroke="none" fill={sel.has(id) ? '#fbbf24' : color}>{label}</text>
    </g>
  )

  // only what depends on the parts and the zoom: the pointer and a move of the view leave it as it is
  const links = useMemo(() => connections(level, pipes), [level, pipes])
  const byService = useMemo(() => {
    const of = (k: PipeService): FloorPipe[] => pipes.filter((q) => q.service === k)
    return { cold: of('cold'), hot: of('hot'), return: of('return'), drain: of('drain'), garage: of('garage') }
  }, [pipes])
  const scene = useMemo(() => (
    <>
        <g pointerEvents="none">
          {(['drain', 'garage', 'cold', 'hot', 'return'] as const).map((k) => <PipePaths key={k} pipes={byService[k]} drain={k === 'drain' || k === 'garage'} color={COLORS[k]} perPx={px} />)}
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
            <line key={i} x1={q.a.x} y1={q.a.y} x2={q.b.x} y2={q.b.y} stroke={q.service === 'storm' ? '#2dd4bf' : COLORS[q.service]} strokeWidth={3} strokeDasharray="10 5" vectorEffect="non-scaling-stroke"><title>{q.label}</title></line>
          ))}
        </g>
        {isGround && chambers.length > 0 && (
          <polyline points={[...chambers, sewer].map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={COLORS.drain} strokeWidth={3} strokeDasharray="10 5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        )}
        {level.fixtures.map((f) => fixture(f))}
        <g pointerEvents="none" data-testid="pl-links">
          {links.map((q) => (
            <g key={q.service + q.fixtureId} stroke={COLORS[q.service]} fill="none" strokeWidth={1.6}>
              <path d={`M${q.a.x} ${q.a.y}L${q.b.x} ${q.b.y}`} vectorEffect="non-scaling-stroke" />
              <circle cx={q.a.x} cy={q.a.y} r={0.02} fill={COLORS[q.service]} vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </g>
        {level.guides.map((g) => (
          <circle key={g.id} cx={g.x} cy={g.y} r={5 * px} fill={sel.has(g.id) ? '#fbbf24' : COLORS[g.service === 'water' ? 'cold' : 'drain']} />
        ))}
        {project.shafts.map((q) => (
          <g key={q.id} data-testid="pl-shaft" transform={`translate(${q.x} ${q.y})`}>
            <rect x={-0.35} y={-0.3} width={0.7} height={0.6} fill="rgba(16,185,129,.15)" stroke={sel.has(q.id) ? '#fbbf24' : '#10b981'} strokeWidth={2 * px} />
            <text x={0.42} y={-0.32} fontSize={12 * px} fill={sel.has(q.id) ? '#fbbf24' : '#10b981'}>{q.tag}</text>
          </g>
        ))}
        {rooms.map((r) => <PlantShape key={r.kind} r={r} px={px} selected={sel} name={TANK_FAMILIES[r.tank.material].short} />)}
        {leaders.map((q) => (
          <g key={q.id} data-testid="pl-leader" stroke={sel.has(plantIds.leader(q.id)) ? '#fbbf24' : '#2dd4bf'} fill="none" strokeWidth={1.6 * px}>
            {isTop && <line x1={q.drain.x} y1={q.drain.y} x2={q.at.x} y2={q.at.y} strokeDasharray={`${5 * px} ${3 * px}`} />}
            <circle cx={q.at.x} cy={q.at.y} r={Math.max(0.08, 5 * px)} />
            <text x={q.at.x + 8 * px} y={q.at.y - 6 * px} fontSize={11 * px} stroke="none" fill={sel.has(plantIds.leader(q.id)) ? '#fbbf24' : '#2dd4bf'}>{q.tag}</text>
          </g>
        ))}
        {garage && marker('interceptor', trapPoint(project), 'Sand trap and oil interceptor', '#a3a34a', 'box')}
        {isGround && leaders.length > 0 && marker('outfall', outfallPoint(project), 'Storm outfall', '#2dd4bf', 'circle')}
        {chambers.map((c, i) => marker(c.id, c, design.drainage.chambers[i]?.tag ?? 'IC', '#a3a34a', 'box'))}
        {isGround && marker('sewer', sewer, 'Sewer', '#f59e0b', 'circle')}
        {plant.map((k) => marker(k, plantPoint(project, k), 'Sump', '#a3a34a', 'box'))}
    </>
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [project, design, level, pipes, links, byService, view.k, selection])

  return (
    <div ref={box} data-testid="pl-canvas" className="relative w-full h-[62vh] min-h-[420px] bg-neutral-950 border border-neutral-800 rounded-2xl overflow-hidden touch-none select-none" style={{ cursor: tool.kind === 'select' ? (drag?.mode === 'pan' ? 'grabbing' : 'default') : 'crosshair' }}>
      {level.underlay && <Plan u={level.underlay} view={view} size={size} />}
      <svg className="relative" width={size.w} height={size.h} viewBox={`${view.x} ${view.y} ${size.w / view.k} ${size.h / view.k}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { if (drag?.mode !== 'move') { onFrame(() => setCursor(null)); setDrag(null) } }} onPointerCancel={() => { move.cancel(); setDrag(null) }} onContextMenu={(e) => e.preventDefault()}>
        <defs>
          <pattern id="pl-grid" width={1} height={1} patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#1f2937" strokeWidth={px} /></pattern>
        </defs>
        {view.k > 9 && <rect x={view.x} y={view.y} width={size.w / view.k} height={size.h / view.k} fill="url(#pl-grid)" />}
        {scene}
        {corners.length > 0 && cursor && (
          <g>
            <polyline points={[...corners, cornerAt(cursor)].map((q) => `${q.x},${q.y}`).join(' ')} fill="rgba(56,189,248,.08)" stroke="#38bdf8" strokeWidth={2 * px} />
            {corners.map((q, i) => <circle key={i} cx={q.x} cy={q.y} r={(i ? 3 : 6) * px} fill="#38bdf8" />)}
            <text x={cornerAt(cursor).x + 10 * px} y={cornerAt(cursor).y - 10 * px} fontSize={12 * px} fill="#fde047">{Math.hypot(cornerAt(cursor).x - corners[corners.length - 1].x, cornerAt(cursor).y - corners[corners.length - 1].y).toFixed(2)} m</text>
          </g>
        )}
        {move.state?.guides.x !== undefined && <line x1={move.state.guides.x} x2={move.state.guides.x} y1={view.y} y2={view.y + size.h / view.k} stroke="#22c55e" strokeWidth={px} strokeDasharray={`${6 * px} ${4 * px}`} pointerEvents="none" />}
        {move.state?.guides.y !== undefined && <line y1={move.state.guides.y} y2={move.state.guides.y} x1={view.x} x2={view.x + size.w / view.k} stroke="#22c55e" strokeWidth={px} strokeDasharray={`${6 * px} ${4 * px}`} pointerEvents="none" />}
        {preview.map((f) => fixture(f, true))}
        {tool.kind === 'align' && alignFrom && cursor && <line x1={alignFrom.x} y1={alignFrom.y} x2={cursor.x} y2={cursor.y} stroke="#fbbf24" strokeWidth={2 * px} />}
        {drag?.mode === 'box' && cursor && <rect x={Math.min(drag.from.x, cursor.x)} y={Math.min(drag.from.y, cursor.y)} width={Math.abs(cursor.x - drag.from.x)} height={Math.abs(cursor.y - drag.from.y)} fill="rgba(251,191,36,.1)" stroke="#fbbf24" strokeWidth={px} />}
      </svg>
      <button onClick={fit} className="absolute right-3 top-3 px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 border border-neutral-700 text-neutral-200 cursor-pointer">Fit</button>
      <div className="absolute left-3 bottom-3 right-3 text-[11px] text-neutral-400 pointer-events-none">
        {move.state?.problem || note ? <span className="text-amber-400" data-testid="pl-move-problem">{move.state?.problem ?? note}</span> : hint(tool.kind, !!alignFrom)}
        {cursor && <span className="float-right">{cursor.x.toFixed(2)}, {cursor.y.toFixed(2)} m</span>}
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
    case 'room-ground':
    case 'room-roof': return 'Click the inside corners of the room, then the first corner again. The corners snap to the walls. Esc ends.'
    case 'groundTank':
    case 'roofTank': return 'Click the place. The program makes a room of the needed size around it.'
    case 'align': return second ? 'Click the place where this point belongs.' : 'Click a point of the plan, a column corner for example.'
    case 'select': return 'Drag any part to move it: the pipes follow. Arrow keys: 50 mm, with Shift 500 mm. Alt: no snap. Shift+drag selects an area, R rotates, Delete removes, Ctrl+Z undoes.'
    default: return 'Click the location.'
  }
}
