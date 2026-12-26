/**
 * Level drawing canvas (react-konva): renders the imported DXF/DWG entities with the y-axis flipped,
 * the level's rooms (hazard colours) and stair areas (hatched), and the drawing tools
 * (room / stair polygons, select + vertex editing, two-point calibration).
 *
 * All pointer / keyboard handling is done with DOM events on the container so tests and users get the
 * same behaviour; the Konva layers are display-only.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type Konva from 'konva'
import { Circle, Layer, Line, Shape, Stage, Text } from 'react-konva'
import { useShallow } from 'zustand/react/shallow'
import { pumpRoomLevelId, useFireProjectStore } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import { pumpRoomOverlay, rectCorners } from '../../engine/fireProtection/project/pumpRoomPlacement'
import { floorPipingOverlay } from '../../engine/fireProtection/floor/floorPipingOverlay'
import { riserPlanOverlay } from '../../engine/fireProtection/riser/riserPlanOverlay'
import { agentOverlay } from '../../engine/fireProtection/agent/agentOverlay'
import { liveAgentDesigns } from '../../engine/fireProtection/agent/agentDesign'
import {
  extinguisherCoverage,
  extinguisherOverlay,
  levelExtinguishers
} from '../../engine/fireProtection/floor/extinguisherLayout'
import { feedMainOverlay } from '../../engine/fireProtection/routing/feedMainOverlay'
import { obstacleOverlay } from '../../engine/fireProtection/routing/obstacleOverlay'
import { autoRiserPoint } from '../../engine/fireProtection/floor/riserPlacement'
import { allZoneAssemblyChecksByLevel } from '../../engine/fireProtection/floor/zoneAssembly'
import { DrawingShapes, OverlayShapes, OverlayTexts } from './overlayRender'
import { entityBounds, groupOverlay, symbolTextsOf } from './overlayModel'
import { findRoomType } from '../../engine/fireProtection/project/roomTypes'
import {
  pointInPolygon,
  polygonArea,
  polygonAreaM2,
  polygonBounds
} from '../../engine/fireProtection/project/levelGeometry'
import type { HazardClass } from '../../engine/fireProtection/fpTypes'
import type {
  Id,
  OverlayPrimitive,
  RectPlacement,
  Room,
  StairArea,
  NoGoArea
} from '../../engine/fireProtection/project/fireProjectTypes'
import { useLevelEditState } from './levelEditState'
import { headText, useFireMove, useLivePiping } from './useFireMove'
import type { FirePart } from '../../engine/fireProtection/project/moveParts'
import { ConfirmDialog, ValueDialog } from './Dialogs'

const SNAP_PX = 8
const ORIGIN: Vec = { x: 0, y: 0 }
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1]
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
/** An agent cylinder, an agent nozzle (grid point index) or an extinguisher unit. */
type ItemRef =
  | { kind: 'cyl'; roomId: Id }
  | { kind: 'noz'; roomId: Id; index: number; nozzleId: Id }
  | { kind: 'fe'; id: Id }

export const FireLevelCanvas: React.FC<{
  levelId: Id
  hiddenLayers: Set<string>
  fitSignal: number
  showOverlay: boolean
  /** Draw the extinguisher coverage gaps (red). */
  showCoverage?: boolean
}> = ({ levelId, hiddenLayers, fitSignal, showOverlay, showCoverage = true }) => {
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
    removeHead,
    assignAgent,
    addAgentEnclosure,
    addExtinguisher,
    deleteExtinguisher,
    alignDraft,
    setAlignDraft,
    setPumpRoomAlignment,
    levelFocus,
    prLevelChoice,
    project: stored,
    undo,
    redo,
    canUndo,
    canRedo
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
      removeHead: s.removeHead,
      assignAgent: s.assignAgent,
      addAgentEnclosure: s.addAgentEnclosure,
      addExtinguisher: s.addExtinguisher,
      deleteExtinguisher: s.deleteExtinguisher,
      alignDraft: s.alignDraft,
      setAlignDraft: s.setAlignDraft,
      setPumpRoomAlignment: s.setPumpRoomAlignment,
      levelFocus: s.levelFocus,
      prLevelChoice: s.prLevelChoice,
      project: s.project,
      undo: s.undo,
      redo: s.redo,
      canUndo: s.past.length > 0,
      canRedo: s.future.length > 0
    }))
  )
  const fireResult = useFireProtectionStore((s) => s.result)
  const units = useMemo(
    () => stored.levels.find((l) => l.id === levelId),
    [stored, levelId]
  )
  const move = useFireMove(levelId, units?.drawing?.metresPerUnit ?? 0.001)
  /** The project on the screen: during a drag the one with the part at its new place. */
  const project = move.state?.live ?? stored
  const piped = useLivePiping(project, levelId)
  const edit = useLevelEditState(levelId, project)
  const resolved = edit.resolved
  const drawing = resolved?.drawing ?? null
  const rooms = useMemo(() => resolved?.rooms ?? [], [resolved])
  const stairs = useMemo(() => resolved?.stairAreas ?? [], [resolved])
  const noGos = useMemo(() => resolved?.noGoAreas ?? [], [resolved])
  const agentTool = tool === 'fm200' || tool === 'co2'
  const isPolyTool = tool === 'room' || tool === 'stair' || tool === 'nogo' || agentTool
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
      ...safe(() => floorPipingOverlay(piped, levelId)),
      ...safe(() => riserPlanOverlay(project, levelId)),
      ...safe(() => agentOverlay(project, levelId)),
      ...safe(() => extinguisherOverlay(project, levelId)),
      ...safe(() => feedMainOverlay(project, levelId)),
      ...safe(() => obstacleOverlay(project, levelId))
    ]
  }, [project, piped, levelId])
  const overlay = useMemo(
    (): OverlayPrimitive[] => [
      ...pumpOverlay,
      ...floorOverlay.filter(
        (p) => !hiddenLayers.has(p.layer) && (showCoverage || p.layer !== 'FP-EXT-GAP')
      )
    ],
    [pumpOverlay, floorOverlay, hiddenLayers, showCoverage]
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
  /** Live gaseous agent designs (cylinder + nozzle grid handles) and the extinguisher layout of this level. */
  const agentHandles = useMemo(() => {
    try {
      return liveAgentDesigns(project, levelId).map((d) => {
        const tiers = Math.max(1, ...d.nozzles.map((n) => n.tier))
        const perTier = Math.max(1, Math.round(d.nozzles.length / tiers))
        return {
          roomId: d.roomId,
          cyl: { x: d.cylinderAt.x, y: d.cylinderAt.y },
          nozzles: d.nozzles
            .filter((n) => n.tier === 1)
            .map((n) => {
              const k = Number(/-n(\d+)$/.exec(n.id)?.[1] ?? 1)
              return { id: n.id, index: (k - 1) % perTier, x: n.x, y: n.y }
            })
        }
      })
    } catch {
      return []
    }
  }, [project, levelId])
  const feUnits = useMemo(() => {
    try {
      return levelExtinguishers(project, levelId)
    } catch {
      return []
    }
  }, [project, levelId])
  const feGapCount = useMemo(() => {
    if (feUnits.length === 0) return 0
    try {
      return extinguisherCoverage(project, levelId).gaps.length
    } catch {
      return 0
    }
  }, [project, levelId, feUnits.length])
  const overlayShapes = useMemo(() => groupOverlay(overlay, mpu > 0 ? 1 / mpu : 0), [overlay, mpu])
  const symbolTexts = useMemo(() => symbolTextsOf(overlayShapes), [overlayShapes])

  /** Failed zone control valve assembly checks (ZCV-*) of this level, numbered, at their location. */
  const zcvMarks = useMemo(() => {
    try {
      return allZoneAssemblyChecksByLevel(project)
        .filter((x) => x.levelId === levelId && x.check.status === 'fail' && x.check.location)
        .map((x, i) => ({
          n: i + 1,
          id: x.check.id,
          x: x.check.location!.x,
          y: x.check.location!.y
        }))
    } catch {
      return []
    }
  }, [project, levelId])
  /** Aligning the pump room drawing: the two points on this (the pump room) level. */
  const aligning =
    tool === 'align' && !!alignDraft && levelId === pumpRoomLevelId(project, prLevelChoice)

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
  const [spaceDown, setSpaceDown] = useState(false)
  const panRef = useRef<{ sx: number; sy: number; view: View } | null>(null)
  const stageRef = useRef<Konva.Stage>(null)
  /** A pan moves the stage itself; the view takes the place at the release, so nothing is made again on the way. */
  const endPan = (): void => {
    const d = panRef.current
    panRef.current = null
    const stage = stageRef.current
    if (!d || !stage) return
    const [dx, dy] = [stage.x(), stage.y()]
    stage.position({ x: 0, y: 0 })
    if (dx || dy) setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy })
  }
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

  // Centre on a point asked by the Checks tab (a zone control valve assembly violation).
  const focusDone = useRef(0)
  useEffect(() => {
    if (
      !ready ||
      !levelFocus ||
      levelFocus.levelId !== levelId ||
      levelFocus.nonce === focusDone.current
    )
      return
    focusDone.current = levelFocus.nonce
    const zoom = Math.min(size.width, size.height) / (8 / mpu)
    setView({
      zoom,
      x: size.width / 2 - levelFocus.x * zoom,
      y: size.height / 2 + levelFocus.y * zoom
    })
  }, [ready, levelFocus, levelId, size, mpu])

  // Reset transient drawing state when the level or tool changes (adjusting state during render).
  const scopeKey = `${levelId}|${tool}`
  const [scope, setScope] = useState(scopeKey)
  if (scope !== scopeKey) {
    setScope(scopeKey)
    setDraft([])
    setCalPts([])
    setRectPts([])
    setDrag(null)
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

  /** Nearest extinguisher unit, agent nozzle or agent cylinder handle within the pick radius (screen px). */
  const findItem = (p: Vec): ItemRef | null => {
    const R = SNAP_PX + 4
    let best: ItemRef | null = null
    let bestD = R
    const test = (x: number, y: number, item: ItemRef): void => {
      const s = toScreen(x, y)
      const d = Math.hypot(s.x - p.x, s.y - p.y)
      if (d <= bestD) {
        bestD = d
        best = item
      }
    }
    // later candidates win ties: cylinders, then nozzles, then units (units are the smallest, most precise targets)
    for (const a of agentHandles) test(a.cyl.x, a.cyl.y, { kind: 'cyl', roomId: a.roomId })
    for (const a of agentHandles)
      for (const n of a.nozzles)
        test(n.x, n.y, { kind: 'noz', roomId: a.roomId, index: n.index, nozzleId: n.id })
    for (const u of feUnits) test(u.x, u.y, { kind: 'fe', id: u.id })
    return best
  }
  /** Smallest room that contains a world point. */
  const roomAt = (w: Vec): Room | null => {
    let best: Room | null = null
    let bestA = Infinity
    for (const r of rooms) {
      if (r.polygon.length < 6 || !pointInPolygon(w.x, w.y, r.polygon)) continue
      const a = polygonArea(r.polygon)
      if (a < bestA) {
        bestA = a
        best = r
      }
    }
    return best
  }
  const selectItem = (it: ItemRef): void => {
    if (it.kind === 'fe') select({ kind: 'extinguisher', levelId, id: it.id })
    else select({ kind: 'room', levelId, id: it.roomId })
  }
  const agentKind = tool === 'co2' ? 'co2' : 'clean-agent-fm200'

  // ------------------------------------------------------------------ finishing shapes
  const closeDraft = useCallback(
    (pts: number[]): void => {
      if (pts.length < 6) return
      if (tool === 'room') addRoom(levelId, { polygon: pts })
      else if (tool === 'stair') addStairArea(levelId, { polygon: pts })
      else if (tool === 'nogo') addNoGoArea(levelId, pts)
      else if (agentTool) {
        const id = addAgentEnclosure(levelId, pts, agentKind)
        if (id) select({ kind: 'room', levelId, id })
      }
      setDraft([])
    },
    [
      tool,
      levelId,
      addRoom,
      addStairArea,
      addNoGoArea,
      addAgentEnclosure,
      agentTool,
      agentKind,
      select
    ]
  )

  // ------------------------------------------------------------------ moving parts
  const moving = move.state?.part ?? null
  const [note, setNote] = useState('')
  const beginHead = (h: { roomId: Id; headId: Id; x: number; y: number }, w: Vec): void =>
    move.begin(
      { kind: 'head', roomId: h.roomId, headId: h.headId },
      w,
      { x: h.x, y: h.y },
      rooms
        .filter((r) => r.protection === 'sprinkler')
        .flatMap((r) => r.sprinklers)
        .filter((q) => q.id !== h.headId)
    )
  const itemPart = (it: ItemRef): { part: FirePart; at: Vec } | null => {
    if (it.kind === 'fe') {
      const u = feUnits.find((q) => q.id === it.id)
      return u ? { part: it, at: { x: u.x, y: u.y } } : null
    }
    const a = agentHandles.find((q) => q.roomId === it.roomId)
    if (!a) return null
    if (it.kind === 'cyl') return { part: it, at: a.cyl }
    const n = a.nozzles.find((q) => q.index === it.index)
    return n
      ? {
          part: { kind: 'noz', roomId: it.roomId, index: it.index },
          at: { x: n.x, y: n.y }
        }
      : null
  }
  const beginItem = (it: ItemRef, w: Vec): void => {
    const q = itemPart(it)
    if (q) move.begin(q.part, w, q.at)
  }
  /** The part that the arrow keys move. */
  const selectedPart = (): { part: FirePart; at: Vec } | null => {
    if (selectedHead && canEdit) {
      const h = rooms
        .find((r) => r.id === selectedHead.roomId)
        ?.sprinklers.find((q) => q.id === selectedHead.headId)
      if (h) return { part: { kind: 'head', ...selectedHead }, at: h }
    }
    if (selection.levelId !== levelId) return null
    if (canEdit && selection.kind === 'extinguisher' && selection.id)
      return itemPart({ kind: 'fe', id: selection.id })
    if (canPlace && selection.kind === 'pumpRoomRect')
      return { part: { kind: 'pumpRoom' }, at: ORIGIN }
    if (canPlace && selection.kind === 'tank') return { part: { kind: 'tank' }, at: ORIGIN }
    return null
  }
  // Ctrl+Z / Ctrl+Y for every change of the project
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      const k = e.key.toLowerCase()
      if (k !== 'z' && k !== 'y') return
      e.preventDefault()
      move.cancel()
      if (k === 'y' || e.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, move])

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
      if (panRef.current) return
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
    setNote('')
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

    if (tool === 'align') {
      if (!aligning || !alignDraft) return
      const { pt } = snap(w, [])
      const to = [...alignDraft.to, pt]
      if (to.length < 2) {
        setAlignDraft({ ...alignDraft, to })
        return
      }
      if (Math.hypot(to[1].x - to[0].x, to[1].y - to[0].y) < 1e-9) return
      setPumpRoomAlignment({
        from: [alignDraft.from[0], alignDraft.from[1]],
        to: [to[0], to[1]]
      })
      setTool('select')
      select({ kind: 'pumpRoom' })
      return
    }

    if (agentTool && canEdit && draft.length === 0) {
      const it = findItem(p)
      if (it && it.kind !== 'fe') {
        selectItem(it)
        beginItem(it, w)
        return
      }
      const room = roomAt(w)
      if (room) {
        select({ kind: 'room', levelId, id: room.id })
        assignAgent(levelId, room.id, agentKind)
        return
      }
    }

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
        move.begin({ kind: 'riser' }, w, riserPt)
        return
      }
      const hh = findHead(p)
      if (hh) {
        select({ kind: 'room', levelId, id: hh.roomId })
        setSelectedHead({ roomId: hh.roomId, headId: hh.headId })
        beginHead(hh, w)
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

    if (tool === 'extinguisher') {
      if (!canEdit) return
      const it = findItem(p)
      if (it && it.kind === 'fe') {
        selectItem(it)
        beginItem(it, w)
        return
      }
      const id = addExtinguisher(levelId, w)
      if (id) select({ kind: 'extinguisher', levelId, id })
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
      move.begin({ kind: 'riser' }, w, riserPt)
      return
    }
    if (canEdit) {
      const it = findItem(p)
      if (it) {
        selectItem(it)
        beginItem(it, w)
        return
      }
    }
    if (canEdit) {
      const hh = findHead(p)
      if (hh) {
        select({ kind: 'room', levelId, id: hh.roomId })
        setSelectedHead({ roomId: hh.roomId, headId: hh.headId })
        beginHead(hh, w)
        return
      }
    }
    if (canPlace && manualFdc) {
      const s = toScreen(manualFdc.x, manualFdc.y)
      if (Math.hypot(s.x - p.x, s.y - p.y) <= SNAP_PX + 3) {
        move.begin({ kind: 'fdc' }, w, manualFdc)
        return
      }
    }
    setSelectedHead(null)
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
    // the pump room and the tank move as a whole
    if (canPlace && hit?.kind === 'pumpRoomRect') move.begin({ kind: 'pumpRoom' }, w, ORIGIN)
    if (canPlace && hit?.kind === 'tank') move.begin({ kind: 'tank' }, w, ORIGIN)
  }

  const onMouseMove = (e: React.MouseEvent): void => {
    const p = local(e)
    if (panRef.current) {
      const d = panRef.current
      stageRef.current?.position({ x: p.x - d.sx, y: p.y - d.sy })
      stageRef.current?.batchDraw()
      return
    }
    const w = toWorld(p.x, p.y)
    if (move.move(w, SNAP_PX / viewRef.current.zoom, e.altKey)) return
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
    if (tool === 'align') {
      setCursor(snap(w, []))
    } else if (tool === 'pumproom' || tool === 'tank' || tool === 'fdc') {
      setCursor(snap(w, otherPolys()))
    } else if (isPolyTool || tool === 'calibrate') {
      setCursor(snap(w, tool === 'calibrate' ? [] : otherPolys().concat([draft])))
    } else if (cursor) {
      setCursor(null)
    }
  }

  const endPointer = (): void => {
    if (panRef.current) {
      endPan()
      setPanning(false)
    }
    move.end()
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
    const arrow = ARROWS[e.key]
    if (arrow && !(e.ctrlKey || e.metaKey)) {
      const sel = selectedPart()
      if (sel) {
        e.preventDefault()
        const d = (e.shiftKey ? 0.5 : 0.05) / mpu
        setNote(move.nudge(sel.part, sel.at, { x: arrow[0] * d, y: arrow[1] * d }) ?? '')
      }
      return
    }
    if (e.key === 'Escape') {
      setDraft([])
      setCalPts([])
      setRectPts([])
      setDrag(null)
      if (move.state) {
        move.cancel()
        return
      }
      if (tool === 'align') setAlignDraft(null)
      if (tool !== 'select') setTool('select')
      return
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      (tool === 'select' || tool === 'extinguisher') &&
      canEdit &&
      selection.kind === 'extinguisher' &&
      selection.levelId === levelId &&
      selection.id
    ) {
      e.preventDefault()
      deleteExtinguisher(levelId, selection.id)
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

  const hint =
    tool === 'align'
      ? !aligning
        ? 'Align the pump room drawing: open the pump room level, then pick the same two points here (Esc cancels).'
        : `Pump room drawing alignment: click point ${(alignDraft?.to.length ?? 0) + 1} of 2 - the same point you picked on the pump room drawing. Snaps to drawing endpoints. Esc cancels.`
      : agentTool
        ? draft.length === 0
          ? `${tool === 'co2' ? 'CO2' : 'FM-200'}: click inside a room to protect it, or on empty floor to start drawing an enclosure. Drag the cylinder or a nozzle to move it. Esc cancels.`
          : 'Click more enclosure corners - double-click, Enter or click the first point to close - Esc cancels.'
        : tool === 'extinguisher'
          ? 'Click empty floor to add an extinguisher (snaps to the nearest wall); drag a unit to move it; select a unit and press Delete to remove it.'
          : isPolyTool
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
                      ? 'Drag any part to move it: heads, the riser, extinguishers, cylinders, nozzles, the FDC, the pump room and the tank. The pipes follow. Arrow keys: 50 mm, with Shift 500 mm. Esc cancels, Ctrl+Z undoes. Drag the corners of a selected room or stair to change its shape.'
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
        data-zcv-markers={zcvMarks.length}
        data-aligning={aligning ? 1 : undefined}
        data-fe-count={feUnits.length}
        data-fe-gaps={feGapCount}
        data-fe={JSON.stringify(
          feUnits.map((u) => {
            const q = toScreen(u.x, u.y)
            return { id: u.id, tag: u.tag, x: +q.x.toFixed(1), y: +q.y.toFixed(1) }
          })
        )}
        data-agent={JSON.stringify(
          agentHandles.map((a) => {
            const c = toScreen(a.cyl.x, a.cyl.y)
            return {
              roomId: a.roomId,
              cyl: { x: +c.x.toFixed(1), y: +c.y.toFixed(1) },
              noz: a.nozzles.map((n) => {
                const q = toScreen(n.x, n.y)
                return { id: n.id, index: n.index, x: +q.x.toFixed(1), y: +q.y.toFixed(1) }
              })
            }
          })
        )}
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
          <Stage ref={stageRef} width={size.width} height={size.height} listening={false}>
            <Layer listening={false} x={view.x} y={view.y} scaleX={view.zoom} scaleY={-view.zoom}>
              <DrawingShapes
                drawing={drawing}
                hiddenLayers={hiddenLayers}
                view={view}
                size={size}
              />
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
              <OverlayShapes groups={overlayShapes} zoom={view.zoom} />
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
              {agentHandles.map((a) => {
                const dc = moving?.kind === 'cyl' && moving.roomId === a.roomId
                const c = toScreen(a.cyl.x, a.cyl.y)
                return (
                  <React.Fragment key={`ah-${a.roomId}`}>
                    <Circle
                      name={`agent-cyl-${a.roomId}`}
                      x={c.x}
                      y={c.y}
                      radius={7}
                      stroke="#a3e635"
                      strokeWidth={2}
                      fill={dc ? '#a3e63599' : undefined}
                      listening={false}
                    />
                    {a.nozzles.map((n) => {
                      const dn =
                        moving?.kind === 'noz' &&
                        moving.roomId === a.roomId &&
                        moving.index === n.index
                      const q = toScreen(n.x, n.y)
                      return (
                        <Circle
                          key={n.id}
                          name={`agent-noz-${n.id}`}
                          x={q.x}
                          y={q.y}
                          radius={5}
                          stroke="#a3e635"
                          strokeWidth={1}
                          fill={dn ? '#a3e63599' : undefined}
                          listening={false}
                        />
                      )
                    })}
                  </React.Fragment>
                )
              })}
              {feUnits.map((u) => {
                const dg = moving?.kind === 'fe' && moving.id === u.id
                const sel = selection.kind === 'extinguisher' && selection.id === u.id
                if (!dg && !sel) return null
                const q = toScreen(u.x, u.y)
                return (
                  <Circle
                    key={`fe-${u.id}`}
                    name={`fe-unit-${u.tag}`}
                    x={q.x}
                    y={q.y}
                    radius={9}
                    stroke="#22d3ee"
                    strokeWidth={2}
                    fill={dg ? '#f8717199' : undefined}
                    listening={false}
                  />
                )
              })}
              <OverlayTexts
                overlay={overlay}
                symbolTexts={symbolTexts}
                view={view}
                minTextUnits={mpu > 0 ? MIN_TEXT_M / mpu : 0}
              />
              {(() => {
                const sh = selectedHead
                  ? rooms
                      .find((r) => r.id === selectedHead.roomId)
                      ?.sprinklers.find((h) => h.id === selectedHead.headId)
                  : undefined
                if (!sh) return null
                const s = toScreen(sh.x, sh.y)
                return (
                  <Circle
                    key="sel-head"
                    x={s.x}
                    y={s.y}
                    radius={8}
                    stroke="#22d3ee"
                    strokeWidth={2}
                    fill={moving?.kind === 'head' ? '#fb923caa' : undefined}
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
              {move.state?.guides.x !== undefined && (
                <Line
                  points={[
                    toScreen(move.state.guides.x, 0).x,
                    0,
                    toScreen(move.state.guides.x, 0).x,
                    size.height
                  ]}
                  stroke="#22c55e"
                  strokeWidth={1}
                  dash={[6, 4]}
                  listening={false}
                />
              )}
              {move.state?.guides.y !== undefined && (
                <Line
                  points={[
                    0,
                    toScreen(0, move.state.guides.y).y,
                    size.width,
                    toScreen(0, move.state.guides.y).y
                  ]}
                  stroke="#22c55e"
                  strokeWidth={1}
                  dash={[6, 4]}
                  listening={false}
                />
              )}
              {riserPt &&
                (() => {
                  const s = toScreen(riserPt.x, riserPt.y)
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
                        text={riserPt.manual ? 'RISER (manual)' : 'RISER'}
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
              {aligning &&
                alignDraft &&
                alignDraft.to.length === 1 &&
                cursor &&
                (() => {
                  const a = toScreen(alignDraft.to[0].x, alignDraft.to[0].y)
                  const c = toScreen(cursor.pt.x, cursor.pt.y)
                  return (
                    <Line
                      points={[a.x, a.y, c.x, c.y]}
                      stroke="#e879f9"
                      strokeWidth={1.5}
                      dash={[5, 4]}
                      listening={false}
                    />
                  )
                })()}
              {aligning &&
                alignDraft?.to.map((pt, i) => {
                  const s = toScreen(pt.x, pt.y)
                  return (
                    <Circle
                      key={`al-${i}`}
                      x={s.x}
                      y={s.y}
                      radius={4}
                      fill="#e879f9"
                      listening={false}
                    />
                  )
                })}
              {zcvMarks.map((m) => {
                const s = toScreen(m.x, m.y)
                return (
                  <React.Fragment key={`zcv-${m.n}`}>
                    <Circle
                      x={s.x}
                      y={s.y}
                      radius={11}
                      stroke="#ef4444"
                      strokeWidth={2}
                      fill="#ef444433"
                      listening={false}
                    />
                    <Text
                      listening={false}
                      x={s.x - 11}
                      y={s.y - 6}
                      width={22}
                      align="center"
                      text={String(m.n)}
                      fontSize={11}
                      fontStyle="bold"
                      fill="#fecaca"
                    />
                  </React.Fragment>
                )
              })}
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
      <div className="text-[11px] text-neutral-500 px-1" data-testid="canvas-hint">
        <span className="inline-flex gap-1 mr-2 align-middle">
          <button
            type="button"
            data-testid="fire-undo"
            title="Undo (Ctrl+Z)"
            disabled={!canUndo}
            onClick={undo}
            className="px-1.5 py-0.5 rounded border border-neutral-700 text-neutral-300 disabled:opacity-30"
          >
            Undo
          </button>
          <button
            type="button"
            data-testid="fire-redo"
            title="Redo (Ctrl+Y)"
            disabled={!canRedo}
            onClick={redo}
            className="px-1.5 py-0.5 rounded border border-neutral-700 text-neutral-300 disabled:opacity-30"
          >
            Redo
          </button>
        </span>
        {move.state ? (
          <span className={move.state.problem ? 'text-amber-400' : 'text-neutral-300'}>
            {headText(project, levelId, move.state.part)}
            {move.state.problem ??
              'Release to place. Esc cancels. Alt: no snap.'}
          </span>
        ) : note ? (
          <span className="text-amber-400">{note}</span>
        ) : (
          hint
        )}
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
