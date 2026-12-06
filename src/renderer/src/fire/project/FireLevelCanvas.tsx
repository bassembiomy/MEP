/**
 * Level drawing canvas (react-konva): renders the imported DXF/DWG entities with the y-axis flipped,
 * the level's rooms (hazard colours) and stair areas (hatched), and the drawing tools
 * (room / stair polygons, select + vertex editing, two-point calibration).
 *
 * All pointer / keyboard handling is done with DOM events on the container so tests and users get the
 * same behaviour; the Konva layers are display-only.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Circle, Layer, Line, Shape, Stage, Text } from 'react-konva'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import { pumpRoomOverlay, rectCorners } from '../../engine/fireProtection/project/pumpRoomPlacement'
import { floorPipingOverlay } from '../../engine/fireProtection/floor/floorPipingOverlay'
import { riserPlanOverlay } from '../../engine/fireProtection/riser/riserPlanOverlay'
import { agentOverlay } from '../../engine/fireProtection/agent/agentOverlay'
import { feedMainOverlay } from '../../engine/fireProtection/routing/feedMainOverlay'
import { obstacleOverlay } from '../../engine/fireProtection/routing/obstacleOverlay'
import { autoRiserPoint } from '../../engine/fireProtection/floor/riserPlacement'
import { FLOOR_OVERLAY_COLOR } from './floorLayers'
import { expandInsert } from '../../engine/fireProtection/drawing/symbolLibrary'
import type { DrawEntity } from '../../engine/fireProtection/drawing/drawingTypes'
import { findRoomType } from '../../engine/fireProtection/project/roomTypes'
import {
  pointInPolygon,
  polygonArea,
  polygonAreaM2,
  polygonBounds
} from '../../engine/fireProtection/project/levelGeometry'
import type { DxfEntity } from '../../store/projectStore'
import type { HazardClass } from '../../engine/fireProtection/fpTypes'
import type {
  Id,
  OverlayLayer,
  OverlayPrimitive,
  RectPlacement,
  Room,
  StairArea,
  NoGoArea
} from '../../engine/fireProtection/project/fireProjectTypes'
import { useLevelEditState } from './levelEditState'
import { ConfirmDialog, ValueDialog } from './Dialogs'

const SNAP_PX = 8
const OVERLAY_COLOR: Record<OverlayLayer, string> = {
  'FP-ROOM': '#f5f5f5',
  'FP-EQUIP': '#fb923c',
  'FP-PIPE-SUCTION': '#3b82f6',
  'FP-PIPE-DISCHARGE': '#ef4444',
  'FP-PIPE-TEST': '#22c55e',
  'FP-PIPE-DRAIN': '#22d3ee',
  'FP-PIPE-SENSING': '#facc15',
  'FP-VALVE': '#e879f9',
  'FP-TANK': '#38bdf8',
  'FP-DIM': '#9ca3af',
  'FP-MIN': '#ef4444',
  'FP-SPKR': '#fb923c',
  'FP-PIPE-MAIN': '#ef4444',
  'FP-PIPE-BRANCH': '#f97316',
  'FP-REMOTE': '#f43f5e',
  'FP-SIZE': '#fde68a',
  'FP-CHECK': '#ff2d2d',
  'FP-STANDPIPE': '#ef4444',
  'FP-AGENT': '#a3e635',
  'FP-FEED': '#ef4444',
  'FP-OBST': '#6b7280',
  ...FLOOR_OVERLAY_COLOR
}
const OVERLAY_FILL: Partial<Record<OverlayLayer, string>> = {
  'FP-SPKR': '#fb923c66',
  // 25 % fill for the remote area
  'FP-REMOTE': '#f43f5e40'
}
const OVERLAY_WIDTH: Partial<Record<OverlayLayer, number>> = {
  'FP-MIN': 1.8,
  'FP-PIPE-MAIN': 2.4,
  'FP-PIPE-BRANCH': 1.6,
  'FP-CHECK': 2.2,
  'FP-STANDPIPE': 2.0,
  'FP-FEED': 3.0
}
const RISER_COLOR = '#e879f9'
/** Smallest overlay text height: 150 mm in drawing units (× 1 / metresPerUnit). */
const MIN_TEXT_M = 0.15

/** Rect from three clicks: c0, c1 (angle + length), then a point whose signed perpendicular distance is the width. */
function rectFromClicks(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  mpu: number
): RectPlacement | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  if (len * mpu < 0.05) return null
  const ux = dx / len
  const uy = dy / len
  const vx = -uy
  const vy = ux
  const w = (c.x - a.x) * vx + (c.y - a.y) * vy
  if (Math.abs(w) * mpu < 0.05) return null
  // a negative width flips the origin so the stored rect stays anticlockwise
  const origin = w < 0 ? { x: a.x + w * vx, y: a.y + w * vy } : { x: a.x, y: a.y }
  return { origin, angleRad: Math.atan2(dy, dx), lengthM: len * mpu, widthM: Math.abs(w) * mpu }
}

const HAZARD_FILL: Record<HazardClass, string> = {
  light: '#22c55e33',
  'ordinary-1': '#eab30833',
  'ordinary-2': '#f9731633',
  'extra-1': '#ef444433',
  'extra-2': '#ef444433'
}
const HAZARD_STROKE: Record<HazardClass, string> = {
  light: '#22c55e',
  'ordinary-1': '#eab308',
  'ordinary-2': '#f97316',
  'extra-1': '#ef4444',
  'extra-2': '#ef4444'
}

interface Vec {
  x: number
  y: number
}
interface View {
  zoom: number
  /** Screen position of the world origin; screen y = y0 - worldY * zoom (y axis flipped). */
  x: number
  y: number
}

function entityBounds(
  entities: DxfEntity[]
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  for (const e of entities) {
    if (e.type === 'LINE') {
      add(e.x ?? 0, e.y ?? 0)
      add(e.points?.[0] ?? 0, e.points?.[1] ?? 0)
    } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.points) {
      for (let i = 0; i + 1 < e.points.length; i += 2) add(e.points[i], e.points[i + 1])
    } else if ((e.type === 'CIRCLE' || e.type === 'ARC') && typeof e.radius === 'number') {
      add((e.x ?? 0) - e.radius, (e.y ?? 0) - e.radius)
      add((e.x ?? 0) + e.radius, (e.y ?? 0) + e.radius)
    }
  }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null
}

function polygonCentroid(poly: number[]): Vec {
  let a = 0
  let cx = 0
  let cy = 0
  const n = poly.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const f = poly[2 * i] * poly[2 * j + 1] - poly[2 * j] * poly[2 * i + 1]
    a += f
    cx += (poly[2 * i] + poly[2 * j]) * f
    cy += (poly[2 * i + 1] + poly[2 * j + 1]) * f
  }
  if (Math.abs(a) < 1e-12) {
    const b = polygonBounds(poly)
    return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
  }
  const c = { x: cx / (3 * a), y: cy / (3 * a) }
  return pointInPolygon(c.x, c.y, poly)
    ? c
    : (() => {
        const b = polygonBounds(poly)
        return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
      })()
}

function tracePath(
  ctx: {
    moveTo: (x: number, y: number) => void
    lineTo: (x: number, y: number) => void
    closePath: () => void
  },
  poly: number[]
): void {
  ctx.moveTo(poly[0], poly[1])
  for (let i = 2; i + 1 < poly.length; i += 2) ctx.lineTo(poly[i], poly[i + 1])
  ctx.closePath()
}

type Drag = { target: 'room' | 'stair'; id: Id; index: number; poly: number[]; moved: boolean }
type HeadDrag = { roomId: Id; headId: Id; pt: Vec; moved: boolean }
type RiserDrag = { pt: Vec; moved: boolean }

export const FireLevelCanvas: React.FC<{
  levelId: Id
  hiddenLayers: Set<string>
  fitSignal: number
  showOverlay: boolean
}> = ({ levelId, hiddenLayers, fitSignal, showOverlay }) => {
  const {
    tool,
    setTool,
    selection,
    select,
    addRoom,
    addStairArea,
    addNoGoArea,
    removeNoGoArea,
    setFdc,
    updateRoom,
    updateStairArea,
    removeRoom,
    removeStairArea,
    calibrate,
    setPumpRoom,
    setTank,
    removePumpRoom,
    removeTank,
    addHead,
    moveHead,
    removeHead,
    setRiserPoint,
    project
  } = useFireProjectStore(
    useShallow((s) => ({
      tool: s.tool,
      setTool: s.setTool,
      selection: s.selection,
      select: s.select,
      addRoom: s.addRoom,
      addStairArea: s.addStairArea,
      addNoGoArea: s.addNoGoArea,
      removeNoGoArea: s.removeNoGoArea,
      setFdc: s.setFdc,
      updateRoom: s.updateRoom,
      updateStairArea: s.updateStairArea,
      removeRoom: s.removeRoom,
      removeStairArea: s.removeStairArea,
      calibrate: s.calibrate,
      setPumpRoom: s.setPumpRoom,
      setTank: s.setTank,
      removePumpRoom: s.removePumpRoom,
      removeTank: s.removeTank,
      addHead: s.addHead,
      moveHead: s.moveHead,
      removeHead: s.removeHead,
      setRiserPoint: s.setRiserPoint,
      project: s.project
    }))
  )
  const fireResult = useFireProtectionStore((s) => s.result)
  const edit = useLevelEditState(levelId)
  const resolved = edit.resolved
  const drawing = resolved?.drawing ?? null
  const rooms = useMemo(() => resolved?.rooms ?? [], [resolved])
  const stairs = useMemo(() => resolved?.stairAreas ?? [], [resolved])
  const noGos = useMemo(() => resolved?.noGoAreas ?? [], [resolved])
  const isPolyTool = tool === 'room' || tool === 'stair' || tool === 'nogo'
  const manualFdc =
    project.fdc && project.fdc.manual && project.fdc.levelId === levelId ? project.fdc : null
  const mpu = drawing?.metresPerUnit ?? 0.001
  const canEdit = !edit.locked && !!drawing
  /** Pump room / tank placement: owner level with a drawing, project not finished (a finished floor is fine). */
  const canPlace = !edit.covered && !!drawing && project.status !== 'finished'
  const roomRect = useMemo(
    () =>
      project.pumpRoom.rect && project.pumpRoom.levelId === levelId
        ? rectCorners(project.pumpRoom.rect, mpu)
        : null,
    [project.pumpRoom, levelId, mpu]
  )
  const tankRect = useMemo(
    () =>
      project.tank && project.tank.levelId === levelId ? rectCorners(project.tank.rect, mpu) : null,
    [project.tank, levelId, mpu]
  )
  const pumpOverlay = useMemo((): OverlayPrimitive[] => {
    if (!showOverlay || !fireResult || (!project.pumpRoom.rect && !project.tank)) return []
    try {
      return pumpRoomOverlay(project, fireResult).filter((p) => p.levelId === levelId)
    } catch {
      return []
    }
  }, [showOverlay, fireResult, project, levelId])
  const floorOverlay = useMemo((): OverlayPrimitive[] => {
    const safe = (fn: () => OverlayPrimitive[]): OverlayPrimitive[] => {
      try {
        return fn()
      } catch {
        return []
      }
    }
    return [
      ...safe(() => floorPipingOverlay(project, levelId)),
      ...safe(() => riserPlanOverlay(project, levelId)),
      ...safe(() => agentOverlay(project, levelId)),
      ...safe(() => feedMainOverlay(project, levelId)),
      ...safe(() => obstacleOverlay(project, levelId))
    ]
  }, [project, levelId])
  const overlay = useMemo(
    (): OverlayPrimitive[] => [
      ...pumpOverlay,
      ...floorOverlay.filter((p) => !hiddenLayers.has(p.layer))
    ],
    [pumpOverlay, floorOverlay, hiddenLayers]
  )
  /** Riser / floor valve handle: the manual point or the automatic one; only on levels with a stair. */
  const riserPt = useMemo(() => {
    if (stairs.length === 0) return null
    try {
      return autoRiserPoint(project, levelId)
    } catch {
      return null
    }
  }, [project, levelId, stairs.length])
  const overlayShapes = useMemo(() => {
    const m = new Map<
      string,
      { layer: OverlayLayer; dashed: boolean; prims: OverlayPrimitive[]; symbols: DrawEntity[] }
    >()
    for (const p of overlay) {
      if (p.kind === 'text') continue
      const key = `${p.layer}|${p.dashed ? 1 : 0}`
      let g = m.get(key)
      if (!g) {
        g = { layer: p.layer, dashed: !!p.dashed, prims: [], symbols: [] }
        m.set(key, g)
      }
      if (p.kind === 'symbol') {
        // library block expanded to plain entities in level units (scale = metres per symbol unit / metres per level unit)
        if (p.block && p.center && p.sizeM && mpu > 0) {
          try {
            g.symbols.push(
              ...expandInsert({
                kind: 'insert',
                layer: p.layer,
                block: p.block,
                x: p.center.x,
                y: p.center.y,
                rotationDeg: p.rotationDeg ?? 0,
                scale: p.sizeM / mpu,
                attrs: p.attrs ?? {}
              })
            )
          } catch {
            // unknown block: draw nothing
          }
        }
      } else g.prims.push(p)
    }
    return [...m.entries()]
  }, [overlay, mpu])
  /** Text of the expanded symbols (block text such as FS / PG, and visible attributes), drawn in screen space. */
  const symbolTexts = useMemo(() => {
    const out: { layer: OverlayLayer; e: Extract<DrawEntity, { kind: 'text' }> }[] = []
    for (const [, g] of overlayShapes)
      for (const e of g.symbols) if (e.kind === 'text') out.push({ layer: g.layer, e })
    return out
  }, [overlayShapes])

  const containerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 })
  const viewRef = useRef(view)
  const [draft, setDraft] = useState<number[]>([])
  const [cursor, setCursor] = useState<{ pt: Vec; snapped: boolean } | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const [calPts, setCalPts] = useState<Vec[]>([])
  const [pendingCal, setPendingCal] = useState<{ a: Vec; b: Vec } | null>(null)
  const [rectPts, setRectPts] = useState<Vec[]>([])
  const [pendingRect, setPendingRect] = useState<{
    kind: 'pumproom' | 'tank'
    rect: RectPlacement
  } | null>(null)
  const [selectedHead, setSelectedHead] = useState<{ roomId: Id; headId: Id } | null>(null)
  const [headDrag, setHeadDrag] = useState<HeadDrag | null>(null)
  const headDragRef = useRef<HeadDrag | null>(null)
  const [riserDrag, setRiserDrag] = useState<RiserDrag | null>(null)
  const riserDragRef = useRef<RiserDrag | null>(null)
  const [spaceDown, setSpaceDown] = useState(false)
  const panRef = useRef<{ sx: number; sy: number; view: View } | null>(null)
  const [panning, setPanning] = useState(false)

  // ------------------------------------------------------------------ sizing / view
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = (): void => setSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const bounds = useMemo(() => {
    const b = drawing ? entityBounds(drawing.entities) : null
    if (b) return b
    const all = [...rooms.map((r) => r.polygon), ...stairs.map((s) => s.polygon)].filter(
      (p) => p.length >= 6
    )
    if (all.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of all) {
      const pb = polygonBounds(p)
      minX = Math.min(minX, pb.minX)
      minY = Math.min(minY, pb.minY)
      maxX = Math.max(maxX, pb.maxX)
      maxY = Math.max(maxY, pb.maxY)
    }
    return { minX, minY, maxX, maxY }
  }, [drawing, rooms, stairs])
  const boundsRef = useRef(bounds)
  // Keep the refs read by event handlers current (set after commit, before any event can fire).
  useLayoutEffect(() => {
    viewRef.current = view
    dragRef.current = drag
    headDragRef.current = headDrag
    riserDragRef.current = riserDrag
    boundsRef.current = bounds
  })

  const fit = useCallback((): void => {
    const b = boundsRef.current
    const { width, height } = size
    if (width <= 0 || height <= 0) return
    if (!b) {
      setView({ zoom: 1, x: width / 2, y: height / 2 })
      return
    }
    const w = Math.max(b.maxX - b.minX, 1e-6)
    const h = Math.max(b.maxY - b.minY, 1e-6)
    const zoom = Math.min(width / w, height / h) * 0.9
    const cx = (b.minX + b.maxX) / 2
    const cy = (b.minY + b.maxY) / 2
    setView({ zoom, x: width / 2 - cx * zoom, y: height / 2 + cy * zoom })
  }, [size])

  const ready = size.width > 0 && size.height > 0
  // Zoom to fit when the level / drawing changes or the Fit button is pressed.
  useEffect(() => {
    if (ready) fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, levelId, drawing?.entities, fitSignal])

  // Reset transient drawing state when the level or tool changes (adjusting state during render).
  const scopeKey = `${levelId}|${tool}`
  const [scope, setScope] = useState(scopeKey)
  if (scope !== scopeKey) {
    setScope(scopeKey)
    setDraft([])
    setCalPts([])
    setRectPts([])
    setDrag(null)
    setHeadDrag(null)
    setRiserDrag(null)
    setSelectedHead(null)
    setCursor(null)
  }

  // ------------------------------------------------------------------ coordinates & snapping
  const toWorld = useCallback((sx: number, sy: number): Vec => {
    const v = viewRef.current
    return { x: (sx - v.x) / v.zoom, y: (v.y - sy) / v.zoom }
  }, [])
  const toScreen = (wx: number, wy: number): Vec => ({
    x: wx * view.zoom + view.x,
    y: view.y - wy * view.zoom
  })

  const snapPts = useMemo(() => {
    const out: number[] = []
    if (!drawing) return out
    for (const e of drawing.entities) {
      if (hiddenLayers.has(e.layer || '0')) continue
      if (e.type === 'LINE') {
        out.push(e.x ?? 0, e.y ?? 0, e.points?.[0] ?? 0, e.points?.[1] ?? 0)
      } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.points) {
        for (let i = 0; i + 1 < e.points.length; i += 2) out.push(e.points[i], e.points[i + 1])
      }
    }
    return out
  }, [drawing, hiddenLayers])

  const snap = useCallback(
    (
      w: Vec,
      extra: number[][],
      ignore?: { poly: number[]; index: number }
    ): { pt: Vec; snapped: boolean } => {
      const r = SNAP_PX / viewRef.current.zoom
      const r2 = r * r
      let best: Vec | null = null
      let bestD = r2
      const test = (x: number, y: number): void => {
        const dx = x - w.x
        if (dx > r || dx < -r) return
        const dy = y - w.y
        if (dy > r || dy < -r) return
        const d = dx * dx + dy * dy
        if (d <= bestD) {
          bestD = d
          best = { x, y }
        }
      }
      for (let i = 0; i + 1 < snapPts.length; i += 2) test(snapPts[i], snapPts[i + 1])
      for (const poly of extra) {
        for (let i = 0; i + 1 < poly.length; i += 2) {
          if (ignore && poly === ignore.poly && i / 2 === ignore.index) continue
          test(poly[i], poly[i + 1])
        }
      }
      return best ? { pt: best, snapped: true } : { pt: w, snapped: false }
    },
    [snapPts]
  )

  const otherPolys = useCallback(
    (): number[][] => [
      ...rooms.map((r) => r.polygon),
      ...stairs.map((s) => s.polygon),
      ...noGos.map((n) => n.polygon),
      ...(roomRect ? [roomRect] : []),
      ...(tankRect ? [tankRect] : [])
    ],
    [rooms, stairs, noGos, roomRect, tankRect]
  )

  // ------------------------------------------------------------------ hit testing
  const hitTest = useCallback(
    (w: Vec): { kind: 'room' | 'stair' | 'nogo' | 'pumpRoomRect' | 'tank'; id: Id } | null => {
      let best: {
        kind: 'room' | 'stair' | 'nogo' | 'pumpRoomRect' | 'tank'
        id: Id
        area: number
      } | null = null
      for (const [kind, poly] of [
        ['pumpRoomRect', roomRect],
        ['tank', tankRect]
      ] as const) {
        if (poly && pointInPolygon(w.x, w.y, poly)) {
          const a = polygonArea(poly)
          if (!best || a < best.area) best = { kind, id: '', area: a }
        }
      }
      for (const r of rooms) {
        if (r.polygon.length >= 6 && pointInPolygon(w.x, w.y, r.polygon)) {
          const a = polygonArea(r.polygon)
          if (!best || a < best.area) best = { kind: 'room', id: r.id, area: a }
        }
      }
      for (const s of stairs) {
        if (s.polygon.length >= 6 && pointInPolygon(w.x, w.y, s.polygon)) {
          const a = polygonArea(s.polygon)
          if (!best || a < best.area) best = { kind: 'stair', id: s.id, area: a }
        }
      }
      for (const n of noGos) {
        if (n.polygon.length >= 6 && pointInPolygon(w.x, w.y, n.polygon)) {
          const a = polygonArea(n.polygon)
          if (!best || a < best.area) best = { kind: 'nogo', id: n.id, area: a }
        }
      }
      return best
    },
    [rooms, stairs, noGos, roomRect, tankRect]
  )

  const selectedPoly = useMemo((): { target: 'room' | 'stair'; id: Id; poly: number[] } | null => {
    if (selection.levelId !== levelId) return null
    if (selection.kind === 'room') {
      const r = rooms.find((x) => x.id === selection.id)
      return r ? { target: 'room', id: r.id, poly: r.polygon } : null
    }
    if (selection.kind === 'stair') {
      const s = stairs.find((x) => x.id === selection.id)
      return s ? { target: 'stair', id: s.id, poly: s.polygon } : null
    }
    return null
  }, [selection, levelId, rooms, stairs])

  const selectedNoGo = useMemo(
    () =>
      selection.kind === 'nogo' && selection.levelId === levelId
        ? (noGos.find((x) => x.id === selection.id) ?? null)
        : null,
    [selection, levelId, noGos]
  )

  /** Nearest sprinkler head within the pick radius (screen px) of a screen point. */
  const findHead = (p: Vec): { roomId: Id; headId: Id; x: number; y: number } | null => {
    let best: { roomId: Id; headId: Id; x: number; y: number } | null = null
    let bestD = SNAP_PX + 2
    for (const r of rooms) {
      if (r.protection !== 'sprinkler') continue
      for (const h of r.sprinklers) {
        const s = toScreen(h.x, h.y)
        const d = Math.hypot(s.x - p.x, s.y - p.y)
        if (d <= bestD) {
          bestD = d
          best = { roomId: r.id, headId: h.id, x: h.x, y: h.y }
        }
      }
    }
    return best
  }
  const nearRiser = (p: Vec): boolean => {
    if (!riserPt) return false
    const s = toScreen(riserPt.x, riserPt.y)
    return Math.hypot(s.x - p.x, s.y - p.y) <= SNAP_PX + 3
  }

  // ------------------------------------------------------------------ finishing shapes
  const closeDraft = useCallback(
    (pts: number[]): void => {
      if (pts.length < 6) return
      if (tool === 'room') addRoom(levelId, { polygon: pts })
      else if (tool === 'stair') addStairArea(levelId, { polygon: pts })
      else if (tool === 'nogo') addNoGoArea(levelId, pts)
      setDraft([])
    },
    [tool, levelId, addRoom, addStairArea, addNoGoArea]
  )

  // ------------------------------------------------------------------ pointer events
  const local = (e: { clientX: number; clientY: number }): Vec => {
    const r = containerRef.current?.getBoundingClientRect()
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }
  }

  // Wheel zoom around the cursor (native listener: must be non-passive to stop page scroll).
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const sx = e.clientX - r.left
      const sy = e.clientY - r.top
      const v = viewRef.current
      const factor = Math.exp(-e.deltaY * 0.0015)
      const zoom = Math.min(Math.max(v.zoom * factor, 1e-6), 1e6)
      const wx = (sx - v.x) / v.zoom
      const wy = (v.y - sy) / v.zoom
      setView({ zoom, x: sx - wx * zoom, y: sy + wy * zoom })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const commitRect = (kind: 'pumproom' | 'tank', rect: RectPlacement): void => {
    if (kind === 'pumproom') setPumpRoom(levelId, rect)
    else setTank(levelId, rect)
    setTool('select')
  }

  const onMouseDown = (e: React.MouseEvent): void => {
    containerRef.current?.focus()
    const p = local(e)
    if (e.button === 1 || (e.button === 0 && (spaceDown || tool === 'pan'))) {
      e.preventDefault()
      panRef.current = { sx: p.x, sy: p.y, view: viewRef.current }
      setPanning(true)
      return
    }
    if (e.button !== 0) return
    const w = toWorld(p.x, p.y)

    if (isPolyTool) {
      if (!canEdit) return
      const { pt } = snap(w, otherPolys().concat([draft]))
      if (draft.length >= 6) {
        const first = toScreen(draft[0], draft[1])
        if (Math.hypot(first.x - p.x, first.y - p.y) <= SNAP_PX) {
          closeDraft(draft)
          return
        }
      }
      const lx = draft[draft.length - 2]
      const ly = draft[draft.length - 1]
      if (draft.length >= 2 && Math.hypot((lx - pt.x) * view.zoom, (ly - pt.y) * view.zoom) < 1)
        return
      setDraft([...draft, pt.x, pt.y])
      return
    }

    if (tool === 'fdc') {
      if (!canPlace) return
      if (project.pumpRoom.rect && project.pumpRoom.levelId !== levelId) return
      const { pt } = snap(w, otherPolys())
      setFdc(levelId, pt)
      setTool('select')
      return
    }

    if (tool === 'pumproom' || tool === 'tank') {
      if (!canPlace) return
      const { pt } = snap(w, otherPolys())
      if (rectPts.length === 0) {
        setRectPts([pt])
        return
      }
      if (Math.hypot((rectPts[0].x - pt.x) * view.zoom, (rectPts[0].y - pt.y) * view.zoom) < 1)
        return
      if (rectPts.length === 1) {
        setRectPts([rectPts[0], pt])
        return
      }
      const rect = rectFromClicks(rectPts[0], rectPts[1], pt, mpu)
      if (!rect) return
      setRectPts([])
      const exists = tool === 'pumproom' ? !!project.pumpRoom.rect : !!project.tank
      if (exists) setPendingRect({ kind: tool, rect })
      else commitRect(tool, rect)
      return
    }

    if (tool === 'sprinkler') {
      if (!canEdit) return
      if (nearRiser(p) && riserPt) {
        setRiserDrag({ pt: { x: riserPt.x, y: riserPt.y }, moved: false })
        return
      }
      const hh = findHead(p)
      if (hh) {
        select({ kind: 'room', levelId, id: hh.roomId })
        setSelectedHead({ roomId: hh.roomId, headId: hh.headId })
        setHeadDrag({
          roomId: hh.roomId,
          headId: hh.headId,
          pt: { x: hh.x, y: hh.y },
          moved: false
        })
        return
      }
      const selRoom =
        selection.kind === 'room' && selection.levelId === levelId
          ? rooms.find((r) => r.id === selection.id)
          : undefined
      if (
        selRoom &&
        selRoom.protection === 'sprinkler' &&
        selRoom.polygon.length >= 6 &&
        pointInPolygon(w.x, w.y, selRoom.polygon)
      ) {
        const id = addHead(levelId, selRoom.id, w)
        if (id) setSelectedHead({ roomId: selRoom.id, headId: id })
        return
      }
      setSelectedHead(null)
      const hit = hitTest(w)
      if (hit && hit.kind === 'room') select({ kind: 'room', levelId, id: hit.id })
      else select({ kind: 'level', levelId })
      return
    }

    if (tool === 'calibrate') {
      if (!canEdit || pendingCal) return
      const { pt } = snap(w, [])
      const next = [...calPts, pt]
      if (next.length >= 2) {
        const a = next[0]
        const b = next[1]
        if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-9) return
        setCalPts([])
        setPendingCal({ a, b })
      } else {
        setCalPts(next)
      }
      return
    }

    // select tool
    if (canEdit && nearRiser(p) && riserPt) {
      setRiserDrag({ pt: { x: riserPt.x, y: riserPt.y }, moved: false })
      return
    }
    if (canEdit && selectedPoly) {
      const verts = selectedPoly.poly
      for (let i = 0; i + 1 < verts.length; i += 2) {
        const s = toScreen(verts[i], verts[i + 1])
        if (Math.hypot(s.x - p.x, s.y - p.y) <= SNAP_PX) {
          setDrag({
            target: selectedPoly.target,
            id: selectedPoly.id,
            index: i / 2,
            poly: [...verts],
            moved: false
          })
          return
        }
      }
    }
    const hit = hitTest(w)
    if (hit) select({ kind: hit.kind, levelId, id: hit.id })
    else select({ kind: 'level', levelId })
  }

  const onMouseMove = (e: React.MouseEvent): void => {
    const p = local(e)
    if (panRef.current) {
      const d = panRef.current
      setView({ ...d.view, x: d.view.x + (p.x - d.sx), y: d.view.y + (p.y - d.sy) })
      return
    }
    const w = toWorld(p.x, p.y)
    const hd = headDragRef.current
    if (hd) {
      setHeadDrag({ ...hd, pt: w, moved: true })
      return
    }
    const rd = riserDragRef.current
    if (rd) {
      setRiserDrag({ pt: w, moved: true })
      return
    }
    const dg = dragRef.current
    if (dg) {
      const others = otherPolys().filter((q) => q !== selectedPoly?.poly)
      const { pt } = snap(w, others, { poly: dg.poly, index: dg.index })
      const poly = [...dg.poly]
      poly[dg.index * 2] = pt.x
      poly[dg.index * 2 + 1] = pt.y
      setDrag({ ...dg, poly, moved: true })
      return
    }
    if (tool === 'pumproom' || tool === 'tank' || tool === 'fdc') {
      setCursor(snap(w, otherPolys()))
    } else if (isPolyTool || tool === 'calibrate') {
      setCursor(snap(w, tool === 'calibrate' ? [] : otherPolys().concat([draft])))
    } else if (cursor) {
      setCursor(null)
    }
  }

  const endPointer = (): void => {
    if (panRef.current) {
      panRef.current = null
      setPanning(false)
    }
    const hd = headDragRef.current
    if (hd) {
      setHeadDrag(null)
      if (hd.moved) moveHead(levelId, hd.roomId, hd.headId, hd.pt)
    }
    const rd = riserDragRef.current
    if (rd) {
      setRiserDrag(null)
      if (rd.moved) setRiserPoint(levelId, rd.pt)
    }
    const dg = dragRef.current
    if (dg) {
      setDrag(null)
      if (dg.moved && dg.poly.length >= 6) {
        if (dg.target === 'room') updateRoom(levelId, dg.id, { polygon: dg.poly })
        else updateStairArea(levelId, dg.id, { polygon: dg.poly })
      }
    }
  }

  const onDoubleClick = (): void => {
    if (isPolyTool && canEdit) closeDraft(draft)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === ' ') {
      e.preventDefault()
      setSpaceDown(true)
      return
    }
    if (e.key === 'Enter') {
      if (isPolyTool && canEdit) {
        e.preventDefault()
        closeDraft(draft)
      }
      return
    }
    if (e.key === 'Escape') {
      setDraft([])
      setCalPts([])
      setRectPts([])
      setDrag(null)
      setHeadDrag(null)
      setRiserDrag(null)
      if (tool !== 'select') setTool('select')
      return
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      tool === 'sprinkler' &&
      canEdit &&
      selectedHead
    ) {
      e.preventDefault()
      removeHead(levelId, selectedHead.roomId, selectedHead.headId)
      setSelectedHead(null)
      return
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      tool === 'select' &&
      canPlace &&
      selection.levelId === levelId &&
      (selection.kind === 'pumpRoomRect' || selection.kind === 'tank')
    ) {
      e.preventDefault()
      if (selection.kind === 'pumpRoomRect') removePumpRoom()
      else removeTank()
      return
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      tool === 'select' &&
      canEdit &&
      selectedNoGo
    ) {
      e.preventDefault()
      removeNoGoArea(levelId, selectedNoGo.id)
      return
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      tool === 'select' &&
      canEdit &&
      selectedPoly
    ) {
      e.preventDefault()
      if (selectedPoly.target === 'room') removeRoom(levelId, selectedPoly.id)
      else removeStairArea(levelId, selectedPoly.id)
    }
  }
  const onKeyUp = (e: React.KeyboardEvent): void => {
    if (e.key === ' ') setSpaceDown(false)
  }

  // ------------------------------------------------------------------ rendering
  const lw = 1 / view.zoom
  const layerColors = useMemo(() => {
    const m = new Map<string, string>()
    for (const l of drawing?.layers ?? []) m.set(l.name, l.color ?? '#94a3b8')
    return m
  }, [drawing])

  const geometryByLayer = useMemo(() => {
    const m = new Map<string, DxfEntity[]>()
    if (!drawing) return m
    for (const e of drawing.entities) {
      if (e.type === 'TEXT' || e.type === 'MTEXT') continue
      const name = e.layer || '0'
      if (hiddenLayers.has(name)) continue
      const arr = m.get(name)
      if (arr) arr.push(e)
      else m.set(name, [e])
    }
    return m
  }, [drawing, hiddenLayers])

  const textEntities = useMemo(
    () =>
      drawing
        ? drawing.entities.filter(
            (e) =>
              (e.type === 'TEXT' || e.type === 'MTEXT') &&
              e.text &&
              !hiddenLayers.has(e.layer || '0')
          )
        : [],
    [drawing, hiddenLayers]
  )

  const roomShape = (r: Room, poly: number[], selected: boolean): React.ReactNode => {
    const special = r.protection === 'clean-agent-fm200' || r.protection === 'co2'
    return (
      <Shape
        key={r.id}
        listening={false}
        fill={HAZARD_FILL[r.hazard] ?? '#ffffff22'}
        stroke={special ? '#a855f7' : (HAZARD_STROKE[r.hazard] ?? '#a3a3a3')}
        strokeWidth={(selected ? 2.5 : 1.4) / view.zoom}
        dash={special ? [6 / view.zoom, 4 / view.zoom] : undefined}
        sceneFunc={(ctx, shape) => {
          ctx.beginPath()
          tracePath(ctx, poly)
          ctx.fillStrokeShape(shape)
        }}
      />
    )
  }

  const stairShape = (s: StairArea, poly: number[], selected: boolean): React.ReactNode => (
    <Shape
      key={s.id}
      listening={false}
      fill="#9ca3af26"
      stroke={selected ? '#ef4444' : '#9ca3af'}
      strokeWidth={(selected ? 2.5 : 1.4) / view.zoom}
      sceneFunc={(ctx, shape) => {
        const b = polygonBounds(poly)
        const step = 7 / view.zoom
        ctx.save()
        ctx.beginPath()
        tracePath(ctx, poly)
        ctx.clip()
        ctx.beginPath()
        for (let k = b.minX - (b.maxY - b.minY); k < b.maxX; k += step) {
          ctx.moveTo(k, b.minY)
          ctx.lineTo(k + (b.maxY - b.minY), b.maxY)
        }
        ctx.setAttr('strokeStyle', '#9ca3af99')
        ctx.setAttr('lineWidth', lw)
        ctx.stroke()
        ctx.restore()
        ctx.beginPath()
        tracePath(ctx, poly)
        ctx.fillStrokeShape(shape)
      }}
    />
  )

  const noGoShape = (n: NoGoArea, selected: boolean): React.ReactNode => (
    <Shape
      key={n.id}
      listening={false}
      fill="#6b728033"
      stroke={selected ? '#ef4444' : '#9ca3af'}
      strokeWidth={(selected ? 2.5 : 1.4) / view.zoom}
      dash={[6 / view.zoom, 4 / view.zoom]}
      sceneFunc={(ctx, shape) => {
        const poly = n.polygon
        const b = polygonBounds(poly)
        const step = 5 / view.zoom
        ctx.save()
        ctx.beginPath()
        tracePath(ctx, poly)
        ctx.clip()
        ctx.beginPath()
        for (let k = b.minX - (b.maxY - b.minY); k < b.maxX; k += step) {
          ctx.moveTo(k, b.maxY)
          ctx.lineTo(k + (b.maxY - b.minY), b.minY)
        }
        ctx.setAttr('strokeStyle', '#9ca3afaa')
        ctx.setAttr('lineWidth', lw)
        ctx.stroke()
        ctx.restore()
        ctx.beginPath()
        tracePath(ctx, poly)
        ctx.fillStrokeShape(shape)
      }}
    />
  )

  const labelFor = (r: Room): string => {
    const t = findRoomType(r.roomTypeId)
    return `${r.name} · ${t?.label ?? r.roomTypeId} · ${polygonAreaM2(r.polygon, mpu).toFixed(1)} m²`
  }

  const labelNode = (key: string, poly: number[], text: string): React.ReactNode => {
    if (poly.length < 6) return null
    const b = polygonBounds(poly)
    const wpx = (b.maxX - b.minX) * view.zoom
    if (wpx < 36) return null
    const c = toScreen(polygonCentroid(poly).x, polygonCentroid(poly).y)
    const width = Math.min(Math.max(wpx, 90), 260)
    return (
      <Text
        key={key}
        listening={false}
        x={c.x - width / 2}
        y={c.y - 7}
        width={width}
        align="center"
        text={text}
        fontSize={11}
        fill="#e5e5e5"
        shadowColor="#000"
        shadowBlur={3}
        shadowOpacity={0.9}
      />
    )
  }

  const draftScreen = draft.length > 0 ? chunkToScreen(draft, toScreen) : []
  if (draft.length > 0 && cursor && isPolyTool) {
    const c = toScreen(cursor.pt.x, cursor.pt.y)
    draftScreen.push(c.x, c.y)
  }
  const handlePoly = drag ? drag.poly : selectedPoly?.poly
  const cursorStyle = panning
    ? 'grabbing'
    : spaceDown || tool === 'pan'
      ? 'grab'
      : tool === 'select'
        ? 'default'
        : 'crosshair'

  const hint = isPolyTool
    ? draft.length === 0
      ? `Click to place the first ${tool === 'nogo' ? 'no-go area' : tool} vertex. Snaps to drawing endpoints.`
      : 'Click more vertices - double-click, Enter or click the first point to close - Esc cancels.'
    : tool === 'calibrate'
      ? calPts.length === 0
        ? 'Click the first point of a known distance.'
        : 'Click the second point.'
      : tool === 'fdc'
        ? 'Click where the fire department connection is (snaps to drawing endpoints) - Esc cancels.'
        : tool === 'pumproom' || tool === 'tank'
          ? rectPts.length === 0
            ? `Click the first corner of the ${tool === 'tank' ? 'tank' : 'pump room'}. Snaps to drawing endpoints.`
            : rectPts.length === 1
              ? 'Click along one wall (sets the angle and the length).'
              : 'Click on the opposite side (sets the width) - Esc cancels.'
          : tool === 'sprinkler'
            ? 'Select a sprinkler room, then click inside it to add a head; drag a head to move it; Delete removes the selected head. Drag the magenta riser handle inside a stair to place the floor valve.'
            : tool === 'select'
              ? 'Click a room, stair, the pump room or the tank to select it; drag its vertices; Delete removes it. Wheel zooms, middle-mouse / Space drags.'
              : 'Drag to pan, wheel to zoom.'

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={containerRef}
        data-testid="level-canvas"
        data-zoom={view.zoom}
        data-heads={rooms.reduce(
          (n, r) => n + (r.protection === 'sprinkler' ? r.sprinklers.length : 0),
          0
        )}
        data-nogos={noGos.length}
        data-fdc={manualFdc ? 'manual' : undefined}
        data-riser={
          riserPt
            ? (() => {
                const q = toScreen(riserPt.x, riserPt.y)
                return `${q.x.toFixed(1)},${q.y.toFixed(1)}`
              })()
            : undefined
        }
        tabIndex={0}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={endPointer}
        onMouseLeave={() => {
          endPointer()
          setCursor(null)
        }}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onContextMenu={(e) => e.preventDefault()}
        style={{ cursor: cursorStyle }}
        className="relative w-full h-[58vh] min-h-[360px] bg-[#0c0c0c] border border-neutral-800 rounded-2xl overflow-hidden outline-none focus:border-neutral-600"
      >
        {ready && (
          <Stage width={size.width} height={size.height} listening={false}>
            <Layer listening={false} x={view.x} y={view.y} scaleX={view.zoom} scaleY={-view.zoom}>
              {[...geometryByLayer.entries()].map(([name, ents]) => (
                <Shape
                  key={`g-${name}`}
                  listening={false}
                  stroke={layerColors.get(name) ?? '#94a3b8'}
                  strokeWidth={lw}
                  opacity={0.6}
                  sceneFunc={(ctx, shape) => {
                    ctx.beginPath()
                    for (const ent of ents) {
                      if (ent.type === 'LINE') {
                        ctx.moveTo(ent.x ?? 0, ent.y ?? 0)
                        ctx.lineTo(ent.points?.[0] ?? 0, ent.points?.[1] ?? 0)
                      } else if (
                        (ent.type === 'LWPOLYLINE' || ent.type === 'POLYLINE') &&
                        ent.points &&
                        ent.points.length >= 4
                      ) {
                        const pts = ent.points
                        ctx.moveTo(pts[0], pts[1])
                        for (let i = 2; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
                      } else if (
                        (ent.type === 'CIRCLE' || ent.type === 'ARC') &&
                        typeof ent.radius === 'number'
                      ) {
                        ctx.moveTo((ent.x ?? 0) + ent.radius, ent.y ?? 0)
                        ctx.arc(ent.x ?? 0, ent.y ?? 0, ent.radius, 0, Math.PI * 2)
                      }
                    }
                    ctx.fillStrokeShape(shape)
                  }}
                />
              ))}
              {textEntities.length > 0 && (
                <Shape
                  listening={false}
                  opacity={0.7}
                  sceneFunc={(ctx) => {
                    const minX = -view.x / view.zoom
                    const maxX = (size.width - view.x) / view.zoom
                    const minY = (view.y - size.height) / view.zoom
                    const maxY = view.y / view.zoom
                    ctx.save()
                    ctx.setAttr('fillStyle', '#94a3b8')
                    ctx.setAttr('font', `${10 / view.zoom}px sans-serif`)
                    let drawn = 0
                    for (const ent of textEntities) {
                      const x = ent.x ?? 0
                      const y = ent.y ?? 0
                      if (x < minX || x > maxX || y < minY || y > maxY) continue
                      if (++drawn > 1500) break
                      ctx.save()
                      ctx.translate(x, y)
                      ctx.scale(1, -1)
                      ctx.fillText(ent.text ?? '', 0, 0)
                      ctx.restore()
                    }
                    ctx.restore()
                  }}
                />
              )}
              {stairs.map((s) =>
                stairShape(
                  s,
                  drag && drag.target === 'stair' && drag.id === s.id ? drag.poly : s.polygon,
                  !!selectedPoly && selectedPoly.id === s.id
                )
              )}
              {noGos.map((n) => noGoShape(n, !!selectedNoGo && selectedNoGo.id === n.id))}
              {rooms.map((r) =>
                roomShape(
                  r,
                  drag && drag.target === 'room' && drag.id === r.id ? drag.poly : r.polygon,
                  !!selectedPoly && selectedPoly.id === r.id
                )
              )}
              {(
                [
                  ['pumpRoomRect', roomRect, '#f5f5f5'],
                  ['tank', tankRect, '#38bdf8']
                ] as const
              ).map(([kind, poly, color]) =>
                poly ? (
                  <Shape
                    key={`rect-${kind}`}
                    listening={false}
                    fill={`${color}14`}
                    stroke={color}
                    strokeWidth={
                      (selection.kind === kind && selection.levelId === levelId ? 3 : 1.6) /
                      view.zoom
                    }
                    sceneFunc={(ctx, shape) => {
                      ctx.beginPath()
                      tracePath(ctx, poly)
                      ctx.fillStrokeShape(shape)
                    }}
                  />
                ) : null
              )}
              {overlayShapes.map(([key, g]) => (
                <Shape
                  key={`ov-${key}`}
                  listening={false}
                  stroke={OVERLAY_COLOR[g.layer]}
                  fill={OVERLAY_FILL[g.layer]}
                  strokeWidth={(OVERLAY_WIDTH[g.layer] ?? 1.2) / view.zoom}
                  dash={g.dashed ? [6 / view.zoom, 4 / view.zoom] : undefined}
                  sceneFunc={(ctx, shape) => {
                    ctx.beginPath()
                    for (const p of g.prims) {
                      if (p.kind === 'circle' && p.center) {
                        const r = p.radius ?? 0
                        ctx.moveTo(p.center.x + r, p.center.y)
                        ctx.arc(p.center.x, p.center.y, r, 0, Math.PI * 2)
                      } else if (p.points && p.points.length >= 4) {
                        ctx.moveTo(p.points[0], p.points[1])
                        for (let i = 2; i + 1 < p.points.length; i += 2)
                          ctx.lineTo(p.points[i], p.points[i + 1])
                        if (p.kind === 'polygon') ctx.closePath()
                      }
                    }
                    // expanded library symbols (level units, y up like the rest of the level)
                    for (const e of g.symbols) {
                      if (e.kind === 'line') {
                        ctx.moveTo(e.x1, e.y1)
                        ctx.lineTo(e.x2, e.y2)
                      } else if (e.kind === 'polyline') {
                        e.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
                        if (e.closed) ctx.closePath()
                      } else if (e.kind === 'circle') {
                        ctx.moveTo(e.cx + e.r, e.cy)
                        ctx.arc(e.cx, e.cy, e.r, 0, Math.PI * 2)
                      } else if (e.kind === 'arc') {
                        const a0 = (e.startDeg * Math.PI) / 180
                        let a1 = (e.endDeg * Math.PI) / 180
                        while (a1 <= a0) a1 += Math.PI * 2
                        ctx.moveTo(e.cx + e.r * Math.cos(a0), e.cy + e.r * Math.sin(a0))
                        ctx.arc(e.cx, e.cy, e.r, a0, a1)
                      }
                    }
                    ctx.fillStrokeShape(shape)
                    // solid fills (arrowheads, filled discs) in the layer colour
                    ctx.setAttr('fillStyle', OVERLAY_COLOR[g.layer])
                    for (const e of g.symbols) {
                      if (e.kind !== 'solid') continue
                      ctx.beginPath()
                      e.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
                      ctx.closePath()
                      ctx.fill()
                    }
                  }}
                />
              ))}
            </Layer>
            <Layer listening={false}>
              {rooms.map((r) =>
                labelNode(
                  `l-${r.id}`,
                  drag && drag.target === 'room' && drag.id === r.id ? drag.poly : r.polygon,
                  labelFor(r)
                )
              )}
              {stairs.map((s) => labelNode(`l-${s.id}`, s.polygon, s.tag))}
              {noGos.map((n) => labelNode(`l-${n.id}`, n.polygon, n.label))}
              {handlePoly &&
                !edit.locked &&
                handlePoly.length >= 6 &&
                Array.from({ length: handlePoly.length / 2 }, (_, i) => {
                  const s = toScreen(handlePoly[2 * i], handlePoly[2 * i + 1])
                  return (
                    <Circle
                      key={`h-${i}`}
                      x={s.x}
                      y={s.y}
                      radius={4}
                      fill="#fff"
                      stroke="#ef4444"
                      strokeWidth={1.5}
                      listening={false}
                    />
                  )
                })}
              {overlay.map((p, i) => {
                if (p.kind !== 'text' || !p.center || !p.text) return null
                const hu = Math.max(p.height ?? 0, MIN_TEXT_M / mpu)
                const px = Math.min(hu * view.zoom, 48)
                if (px < 5) return null
                const c = toScreen(p.center.x, p.center.y)
                const width = p.text.length * px * 0.62
                return (
                  <Text
                    key={`ot-${i}`}
                    listening={false}
                    x={c.x - width / 2}
                    y={c.y - px / 2}
                    width={width}
                    align="center"
                    text={p.text}
                    fontSize={px}
                    fill={OVERLAY_COLOR[p.layer]}
                    shadowColor="#000"
                    shadowBlur={3}
                    shadowOpacity={0.9}
                  />
                )
              })}
              {symbolTexts.map(({ layer, e }, i) => {
                const px = e.height * view.zoom * 1.1
                if (px < 4 || px > 60) return null
                const c = toScreen(e.x, e.y)
                const w = e.text.length * px * 0.62
                const ox = e.align === 'left' ? 0 : e.align === 'center' ? w / 2 : w
                return (
                  <Text
                    key={`st-${i}`}
                    listening={false}
                    x={c.x}
                    y={c.y}
                    offsetX={ox}
                    offsetY={e.vAlign === 'middle' ? px / 2 : px}
                    rotation={-e.rotationDeg}
                    width={w}
                    align={e.align}
                    text={e.text}
                    fontSize={px}
                    fill={OVERLAY_COLOR[layer]}
                    shadowColor="#000"
                    shadowBlur={3}
                    shadowOpacity={0.9}
                  />
                )
              })}
              {(() => {
                const sh = selectedHead
                  ? rooms
                      .find((r) => r.id === selectedHead.roomId)
                      ?.sprinklers.find((h) => h.id === selectedHead.headId)
                  : undefined
                const pos = headDrag ? headDrag.pt : sh
                if (!pos) return null
                const s = toScreen(pos.x, pos.y)
                return (
                  <Circle
                    key="sel-head"
                    x={s.x}
                    y={s.y}
                    radius={8}
                    stroke="#22d3ee"
                    strokeWidth={2}
                    fill={headDrag ? '#fb923caa' : undefined}
                    listening={false}
                  />
                )
              })()}
              {manualFdc &&
                (() => {
                  const s = toScreen(manualFdc.x, manualFdc.y)
                  return (
                    <React.Fragment key="fdc">
                      <Circle
                        x={s.x}
                        y={s.y}
                        radius={7}
                        fill="#ef4444"
                        stroke="#fff"
                        strokeWidth={1.5}
                        listening={false}
                      />
                      <Text
                        listening={false}
                        x={s.x + 10}
                        y={s.y - 6}
                        text="FDC (manual)"
                        fontSize={10}
                        fill="#ef4444"
                        shadowColor="#000"
                        shadowBlur={3}
                        shadowOpacity={0.9}
                      />
                    </React.Fragment>
                  )
                })()}
              {riserPt &&
                (() => {
                  const pt = riserDrag ? riserDrag.pt : riserPt
                  const s = toScreen(pt.x, pt.y)
                  return (
                    <React.Fragment key="riser">
                      <Circle
                        x={s.x}
                        y={s.y}
                        radius={7}
                        fill={RISER_COLOR}
                        stroke="#fff"
                        strokeWidth={1.5}
                        listening={false}
                      />
                      <Text
                        listening={false}
                        x={s.x + 10}
                        y={s.y - 6}
                        text={riserPt.manual || riserDrag ? 'RISER (manual)' : 'RISER'}
                        fontSize={10}
                        fill={RISER_COLOR}
                        shadowColor="#000"
                        shadowBlur={3}
                        shadowOpacity={0.9}
                      />
                    </React.Fragment>
                  )
                })()}
              {(tool === 'pumproom' || tool === 'tank') &&
                rectPts.length > 0 &&
                cursor &&
                (() => {
                  const a = rectPts[0]
                  const pts =
                    rectPts.length === 1
                      ? [a.x, a.y, cursor.pt.x, cursor.pt.y]
                      : (() => {
                          const r = rectFromClicks(a, rectPts[1], cursor.pt, mpu)
                          return r
                            ? [...rectCorners(r, mpu), ...rectCorners(r, mpu).slice(0, 2)]
                            : [a.x, a.y, rectPts[1].x, rectPts[1].y]
                        })()
                  const screen = chunkToScreen(pts, toScreen)
                  return (
                    <Line
                      points={screen}
                      stroke={tool === 'tank' ? '#38bdf8' : '#f5f5f5'}
                      strokeWidth={1.5}
                      dash={[5, 4]}
                      listening={false}
                    />
                  )
                })()}
              {rectPts.map((pt, i) => {
                const s = toScreen(pt.x, pt.y)
                return (
                  <Circle
                    key={`rp-${i}`}
                    x={s.x}
                    y={s.y}
                    radius={4}
                    fill="#f97316"
                    listening={false}
                  />
                )
              })}
              {draftScreen.length >= 2 && (
                <Line
                  points={draftScreen}
                  stroke="#f97316"
                  strokeWidth={1.5}
                  dash={[5, 4]}
                  listening={false}
                />
              )}
              {draft.length > 0 &&
                Array.from({ length: draft.length / 2 }, (_, i) => {
                  const s = toScreen(draft[2 * i], draft[2 * i + 1])
                  return (
                    <Circle
                      key={`d-${i}`}
                      x={s.x}
                      y={s.y}
                      radius={i === 0 ? 5 : 3}
                      fill={i === 0 ? '#f97316' : '#fff'}
                      listening={false}
                    />
                  )
                })}
              {calPts.length === 1 &&
                cursor &&
                (() => {
                  const a = toScreen(calPts[0].x, calPts[0].y)
                  const c = toScreen(cursor.pt.x, cursor.pt.y)
                  return (
                    <Line
                      points={[a.x, a.y, c.x, c.y]}
                      stroke="#38bdf8"
                      strokeWidth={1.5}
                      dash={[5, 4]}
                      listening={false}
                    />
                  )
                })()}
              {(calPts.length > 0 || pendingCal) &&
                [...calPts, ...(pendingCal ? [pendingCal.a, pendingCal.b] : [])].map((pt, i) => {
                  const s = toScreen(pt.x, pt.y)
                  return (
                    <Circle
                      key={`c-${i}`}
                      x={s.x}
                      y={s.y}
                      radius={4}
                      fill="#38bdf8"
                      listening={false}
                    />
                  )
                })}
              {pendingCal &&
                (() => {
                  const a = toScreen(pendingCal.a.x, pendingCal.a.y)
                  const b = toScreen(pendingCal.b.x, pendingCal.b.y)
                  return (
                    <Line
                      points={[a.x, a.y, b.x, b.y]}
                      stroke="#38bdf8"
                      strokeWidth={2}
                      listening={false}
                    />
                  )
                })()}
              {cursor?.snapped &&
                (() => {
                  const s = toScreen(cursor.pt.x, cursor.pt.y)
                  return (
                    <Circle
                      x={s.x}
                      y={s.y}
                      radius={SNAP_PX}
                      stroke="#22d3ee"
                      strokeWidth={1.5}
                      listening={false}
                    />
                  )
                })()}
            </Layer>
          </Stage>
        )}
        {!drawing && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-xs text-neutral-500 text-center px-6 max-w-sm">
              {edit.covered
                ? 'This typical level has no drawing of its own.'
                : 'No drawing imported for this level. Use "Import DXF/DWG" to load the floor plan, then draw its rooms and stair areas.'}
            </div>
          </div>
        )}
      </div>
      <div className="text-[10px] text-neutral-500 px-1" data-testid="canvas-hint">
        {hint}
      </div>
      {pendingRect && (
        <ConfirmDialog
          title={pendingRect.kind === 'tank' ? 'Replace tank' : 'Replace pump room'}
          message={`Replace the existing ${pendingRect.kind === 'tank' ? 'tank' : 'pump room'}?`}
          confirmLabel="Replace"
          onCancel={() => {
            setPendingRect(null)
            setTool('select')
          }}
          onConfirm={() => {
            const pr = pendingRect
            setPendingRect(null)
            commitRect(pr.kind, pr.rect)
          }}
        />
      )}
      {pendingCal && (
        <ValueDialog
          title="Calibrate scale"
          label="Real length of the picked distance"
          unit="m"
          numeric
          initial=""
          testIdPrefix="calibrate"
          submitLabel="Set scale"
          validate={(v) => (Number(v) > 0 ? null : 'Enter a length greater than zero.')}
          onCancel={() => setPendingCal(null)}
          onSubmit={(v) => {
            const cal = pendingCal
            setPendingCal(null)
            calibrate(levelId, cal.a, cal.b, Number(v))
            setTool('select')
          }}
        />
      )}
    </div>
  )
}

function chunkToScreen(poly: number[], toScreen: (x: number, y: number) => Vec): number[] {
  const out: number[] = []
  for (let i = 0; i + 1 < poly.length; i += 2) {
    const s = toScreen(poly[i], poly[i + 1])
    out.push(s.x, s.y)
  }
  return out
}
