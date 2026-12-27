/**
 * Pump room canvas (react-konva), sub-project 9: the architect's enlarged pump room plan (or the level drawing), the room
 * and tank polygons, the NFPA 20 layout fitted into the room (equipment, pipes by service, valves), the working
 * clearance zones and the numbered violation markers. Equipment is dragged (50 mm snap, live re-pipe preview, one design
 * per animation frame) and rotated with R; the final override is committed on release.
 *
 * Like the level canvas, pointer and keyboard handling is done with DOM events on the container; the Konva layers are
 * display-only.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type Konva from 'konva'
import { Circle, Layer, Line, Shape, Stage, Text } from 'react-konva'
import { useShallow } from 'zustand/react/shallow'
import { pumpRoomLevelId, useFireProjectStore } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import * as M from '../../engine/fireProtection/project/fireProjectModel'
import { treeToFireInput } from '../../engine/fireProtection/project/treeToFireInput'
import { designFireProtectionSystem } from '../../engine/fireProtection/fireProtectionEngine'
import {
  frameDrawingMap,
  pumpRoomDrawingOverlay,
  roomPolygonUnits,
  tankPolygonUnits
} from '../../engine/fireProtection/project/pumpRoomPlacement'
import { alignInverse } from '../../engine/fireProtection/project/pumpRoomGeometry'
import {
  controllerWorkspace,
  doorSwing,
  openingOf
} from '../../engine/fireProtection/pumpRoom/checkPumpRoom'
import type { FireDesignResult, PlacedEquipment, Rect } from '../../engine/fireProtection/fpTypes'
import type {
  EquipmentOverride,
  FireProject
} from '../../engine/fireProtection/project/fireProjectTypes'
import { polygonBounds } from '../../engine/fireProtection/project/levelGeometry'
import { DrawingShapes, OverlayShapes, OverlayTexts } from './overlayRender'
import { entityBounds, groupOverlay, symbolTextsOf } from './overlayModel'
import { pumpRoomViolations } from './pumpRoomUi'

const SNAP_PX = 8
const GRID_MM = 50
const MIN_TEXT_M = 0.15
const ZERO: EquipmentOverride = { dxMm: 0, dyMm: 0, rotDeg: 0 }

interface Vec {
  x: number
  y: number
}
interface View {
  zoom: number
  x: number
  y: number
}
interface DragState {
  tag: string
  /** Pointer in the room frame (mm) at the start. */
  startFrame: [number, number]
  /** The item's position before the drag (frame mm): rect corner, or the opening centre. */
  anchor: [number, number]
  base: EquipmentOverride
  current: EquipmentOverride
  moved: boolean
}
interface Hit {
  tag: string
  kind: 'equipment' | 'door' | 'louver'
}

/** Design a project with one override changed (the live preview while dragging). */
function designPreview(
  project: FireProject,
  tag: string,
  o: EquipmentOverride
): { project: FireProject; result: FireDesignResult } | null {
  try {
    const next = M.setEquipmentOverride(project, tag, o)
    const input = treeToFireInput({ ...next, settings: useFireProtectionStore.getState().input })
    return { project: next, result: designFireProtectionSystem(input) }
  } catch {
    return null
  }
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

const snapMm = (v: number): number => Math.round(v / GRID_MM) * GRID_MM

export const PumpRoomCanvas: React.FC<{ fitSignal: number; hiddenLayers: Set<string> }> = ({
  fitSignal,
  hiddenLayers
}) => {
  const {
    project,
    prTool,
    setPrTool,
    prSelected,
    setPrSelected,
    prLevelChoice,
    alignDraft,
    setAlignDraft,
    setPumpRoomPolygon,
    setTankPolygon,
    setTankWallEdge,
    setEquipmentOverride,
    resetEquipmentOverrides,
    undoOverride,
    rotatePrSelected,
    resetPrSelected,
    pumpFocus,
    select,
    setTool,
    setError
  } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      prTool: s.prTool,
      setPrTool: s.setPrTool,
      prSelected: s.prSelected,
      setPrSelected: s.setPrSelected,
      prLevelChoice: s.prLevelChoice,
      alignDraft: s.alignDraft,
      setAlignDraft: s.setAlignDraft,
      setPumpRoomPolygon: s.setPumpRoomPolygon,
      setTankPolygon: s.setTankPolygon,
      setTankWallEdge: s.setTankWallEdge,
      setEquipmentOverride: s.setEquipmentOverride,
      resetEquipmentOverrides: s.resetEquipmentOverrides,
      undoOverride: s.undoOverride,
      rotatePrSelected: s.rotatePrSelected,
      resetPrSelected: s.resetPrSelected,
      pumpFocus: s.pumpFocus,
      select: s.select,
      setTool: s.setTool,
      setError: s.setError
    }))
  )
  const fireResult = useFireProtectionStore((s) => s.result)
  const [preview, setPreview] = useState<{ project: FireProject; result: FireDesignResult } | null>(
    null
  )
  const result = preview?.result ?? fireResult
  const layoutProject = preview?.project ?? project
  const pr = project.pumpRoom
  const levelId = pumpRoomLevelId(project, prLevelChoice)
  const canEdit = project.status !== 'finished'

  const drawing = useMemo(() => {
    if (pr.drawing) return pr.drawing
    if (!levelId) return null
    try {
      return M.resolveLevel(project, levelId).drawing
    } catch {
      return null
    }
  }, [pr.drawing, levelId, project])

  // polygons in pump room drawing units (the level polygons mapped back through the alignment)
  const roomPoly = useMemo((): number[] | null => {
    const u = roomPolygonUnits(project)
    if (!u) return null
    const inv = alignInverse(pr.alignment)
    return u.flatMap((q) => inv(q))
  }, [project, pr.alignment])
  const tankPoly = useMemo((): number[] | null => {
    const u = tankPolygonUnits(project)
    if (!u) return null
    const inv = alignInverse(pr.alignment)
    return u.flatMap((q) => inv(q))
  }, [project, pr.alignment])

  const pose = result?.room.pose
  const map = useMemo(() => {
    try {
      return frameDrawingMap(project, pose)
    } catch {
      return null
    }
  }, [project, pose])
  const unitsPerM = map?.unitsPerM ?? (drawing ? 1 / drawing.metresPerUnit : 1000)
  const room = result?.room ?? null

  const overlayData = useMemo(() => {
    if (!result || !roomPoly || !result.room.outline) return null
    try {
      return pumpRoomDrawingOverlay(layoutProject, result)
    } catch {
      return null
    }
  }, [result, layoutProject, roomPoly])
  const overlayGroups = useMemo(
    () => (overlayData ? groupOverlay(overlayData.prims, overlayData.unitsPerM) : []),
    [overlayData]
  )
  const symbolTexts = useMemo(() => symbolTextsOf(overlayGroups), [overlayGroups])

  const toPoly = useCallback(
    (pts: [number, number][]): number[] =>
      map ? pts.flatMap(([x, y]) => map.toDrawing(x, y)) : [],
    [map]
  )
  const rectPoly = useCallback(
    (r: Rect): number[] =>
      toPoly([
        [r.x, r.y],
        [r.x + r.w, r.y],
        [r.x + r.w, r.y + r.h],
        [r.x, r.y + r.h]
      ]),
    [toPoly]
  )

  /** Working clearance zones: controllers' 1 m working space (NFPA 70 §110.26) and door swings. */
  const zones = useMemo(() => {
    const out: { key: string; poly: number[]; color: string }[] = []
    if (!room || !map || !room.outline) return out
    for (const e of room.equipment) {
      if (e.kind === 'controller')
        out.push({ key: `z-${e.tag}`, poly: rectPoly(controllerWorkspace(e)), color: '#facc15' })
    }
    room.doors.forEach((d, i) => {
      out.push({
        key: `z-door-${i}`,
        poly: rectPoly(doorSwing(openingOf(d, room.outline!))),
        color: '#38bdf8'
      })
    })
    return out
  }, [room, map, rectPoly])

  const violations = useMemo(() => pumpRoomViolations(result), [result])

  const containerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 })
  const viewRef = useRef(view)
  const [draft, setDraft] = useState<number[]>([])
  const [cursor, setCursor] = useState<{ pt: Vec; snapped: boolean } | null>(null)
  const [alignPts, setAlignPts] = useState<Vec[]>([])
  const [hoverEdge, setHoverEdge] = useState<number | null>(null)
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
  const dragRef = useRef<DragState | null>(null)
  const [dragging, setDragging] = useState(false)
  const rafRef = useRef(0)
  const pendingRef = useRef<{ tag: string; o: EquipmentOverride } | null>(null)
  const projectRef = useRef(project)
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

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
    const polys = [roomPoly, tankPoly].filter((p): p is number[] => !!p && p.length >= 6)
    if (polys.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of polys) {
      const pb = polygonBounds(p)
      minX = Math.min(minX, pb.minX)
      minY = Math.min(minY, pb.minY)
      maxX = Math.max(maxX, pb.maxX)
      maxY = Math.max(maxY, pb.maxY)
    }
    return { minX, minY, maxX, maxY }
  }, [drawing, roomPoly, tankPoly])
  const boundsRef = useRef(bounds)
  useLayoutEffect(() => {
    viewRef.current = view
    boundsRef.current = bounds
    projectRef.current = project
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
  useEffect(() => {
    if (ready) fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, drawing?.entities, fitSignal])

  // Zoom to a violation (frame mm) when asked by the properties panel or the Checks tab.
  const focusDone = useRef(0)
  useEffect(() => {
    if (!ready || !pumpFocus || !map || pumpFocus.nonce === focusDone.current) return
    focusDone.current = pumpFocus.nonce
    const [cx, cy] = map.toDrawing(pumpFocus.xMm, pumpFocus.yMm)
    const zoom = Math.min(size.width, size.height) / (4 * map.unitsPerM)
    setView({ zoom, x: size.width / 2 - cx * zoom, y: size.height / 2 + cy * zoom })
  }, [ready, pumpFocus, map, size])

  // Reset transient drawing state when the tool changes.
  const [scope, setScope] = useState(prTool)
  if (scope !== prTool) {
    setScope(prTool)
    setDraft([])
    setAlignPts([])
    setCursor(null)
    setHoverEdge(null)
  }

  // The preview ends once the committed design arrives (or shortly after the release).
  useEffect(() => {
    if (!dragRef.current) setPreview(null)
  }, [fireResult])

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (releaseTimer.current) clearTimeout(releaseTimer.current)
    },
    []
  )

  // Ctrl+Z (undo the last move), R (rotate) and Delete (reset the item) while the workspace is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undoOverride()
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') {
        rotatePrSelected()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey) {
        resetPrSelected()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undoOverride, rotatePrSelected, resetPrSelected])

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
    (w: Vec, extra: number[][]): { pt: Vec; snapped: boolean } => {
      const r = SNAP_PX / viewRef.current.zoom
      let best: Vec | null = null
      let bestD = r * r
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
      for (const poly of extra)
        for (let i = 0; i + 1 < poly.length; i += 2) test(poly[i], poly[i + 1])
      return best ? { pt: best, snapped: true } : { pt: w, snapped: false }
    },
    [snapPts]
  )
  const otherPolys = useCallback(
    (): number[][] => [...(roomPoly ? [roomPoly] : []), ...(tankPoly ? [tankPoly] : [])],
    [roomPoly, tankPoly]
  )

  // ------------------------------------------------------------------ hit testing (room frame)
  const hitTest = (w: Vec): Hit | null => {
    if (!room || !map) return null
    const [fx, fy] = map.fromDrawing(w.x, w.y)
    const inRect = (r: Rect): boolean =>
      fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h
    const BODY = new Set<PlacedEquipment['kind']>([
      'fire-pump',
      'jockey-pump',
      'controller',
      'fuel-tank'
    ])
    const eq = room.equipment.filter((e) => BODY.has(e.kind))
    const body = eq.find((e) => inRect(e.rect))
    if (body) return { tag: body.tag, kind: 'equipment' }
    const padded = eq.find((e) => e.pad && inRect(e.pad))
    if (padded) return { tag: padded.tag, kind: 'equipment' }
    const near = (o: { x: number; y: number; widthMm: number }): boolean =>
      Math.hypot(o.x - fx, o.y - fy) <= Math.max(300, o.widthMm / 2)
    const di = room.doors.findIndex(near)
    if (di >= 0) return { tag: `DOOR-${di + 1}`, kind: 'door' }
    const li = room.louvers.findIndex(near)
    if (li >= 0) return { tag: `LVR-${li + 1}`, kind: 'louver' }
    return null
  }

  /** Where an item is now in the room frame: its rect corner (equipment) or its opening centre. */
  const anchorOf = (hit: Hit): [number, number] | null => {
    if (!room) return null
    if (hit.kind === 'equipment') {
      const e = room.equipment.find((q) => q.tag === hit.tag)
      return e ? [e.rect.x, e.rect.y] : null
    }
    const i = Number(hit.tag.split('-')[1]) - 1
    const o = hit.kind === 'door' ? room.doors[i] : room.louvers[i]
    return o ? [o.x, o.y] : null
  }

  /** Nearest edge of the room polygon within 14 screen px of a point. */
  const nearestEdge = (w: Vec): number | null => {
    if (!roomPoly) return null
    const n = roomPoly.length / 2
    let best: number | null = null
    let bestD = 14
    const p = toScreen(w.x, w.y)
    for (let i = 0; i < n; i++) {
      const a = toScreen(roomPoly[2 * i], roomPoly[2 * i + 1])
      const b = toScreen(
        roomPoly[(2 * i + 2) % roomPoly.length],
        roomPoly[(2 * i + 3) % roomPoly.length]
      )
      const dx = b.x - a.x
      const dy = b.y - a.y
      const l2 = dx * dx + dy * dy
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
      const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
      if (d <= bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }

  // ------------------------------------------------------------------ finishing shapes
  const hasOverrides = Object.keys(pr.overrides).length > 0
  const closeDraft = (pts: number[]): void => {
    if (pts.length < 6) return
    if (
      hasOverrides &&
      !window.confirm(
        `Redrawing the ${prTool === 'tank' ? 'tank' : 'pump room'} outline clears the equipment moves and rotations (${Object.keys(pr.overrides).length}). Continue?`
      )
    ) {
      setDraft([])
      return
    }
    if (prTool === 'room') setPumpRoomPolygon(pts)
    else {
      if (hasOverrides) resetEquipmentOverrides()
      setTankPolygon(pts)
    }
    setDraft([])
  }

  // ------------------------------------------------------------------ pointer events
  const local = (e: { clientX: number; clientY: number }): Vec => {
    const r = containerRef.current?.getBoundingClientRect()
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }
  }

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

  const onMouseDown = (e: React.MouseEvent): void => {
    containerRef.current?.focus()
    const p = local(e)
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      e.preventDefault()
      panRef.current = { sx: p.x, sy: p.y, view: viewRef.current }
      setPanning(true)
      return
    }
    if (e.button !== 0) return
    const w = toWorld(p.x, p.y)

    if (prTool === 'room' || prTool === 'tank') {
      if (!canEdit || !drawing) return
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

    if (prTool === 'wall') {
      const edge = nearestEdge(w)
      if (edge !== null && canEdit) {
        setTankWallEdge(edge)
        setPrTool('select')
      }
      return
    }

    if (prTool === 'align') {
      if (!canEdit) return
      const { pt } = snap(w, otherPolys())
      const next = [...alignPts, pt]
      if (next.length < 2) {
        setAlignPts(next)
        return
      }
      if (Math.hypot(next[1].x - next[0].x, next[1].y - next[0].y) < 1e-9) return
      if (!levelId) {
        setError('Add a level first; the pump room drawing is aligned to the pump room level.')
        return
      }
      // continue on the level drawing: pick the same two points there
      setAlignPts([])
      setPrTool('select')
      setAlignDraft({ from: [next[0], next[1]], to: [] })
      setTool('align')
      select({ kind: 'level', levelId })
      return
    }

    // select / move
    const hit = hitTest(w)
    if (!hit) {
      setPrSelected(null)
      return
    }
    setPrSelected(hit.tag)
    if (!canEdit || !map) return
    const anchor = anchorOf(hit)
    if (!anchor) return
    const base = pr.overrides[hit.tag] ?? ZERO
    dragRef.current = {
      tag: hit.tag,
      startFrame: map.fromDrawing(w.x, w.y),
      anchor,
      base,
      current: base,
      moved: false
    }
    setDragging(true)
  }

  const runPreview = (): void => {
    rafRef.current = 0
    const pend = pendingRef.current
    if (!pend || !dragRef.current) return
    const pv = designPreview(projectRef.current, pend.tag, pend.o)
    if (pv) setPreview(pv)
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
    const dg = dragRef.current
    if (dg && map) {
      const [fx, fy] = map.fromDrawing(w.x, w.y)
      const tx = snapMm(dg.anchor[0] + fx - dg.startFrame[0])
      const ty = snapMm(dg.anchor[1] + fy - dg.startFrame[1])
      const o: EquipmentOverride = {
        dxMm: Math.round(dg.base.dxMm + tx - dg.anchor[0]),
        dyMm: Math.round(dg.base.dyMm + ty - dg.anchor[1]),
        rotDeg: dg.base.rotDeg
      }
      if (o.dxMm === dg.current.dxMm && o.dyMm === dg.current.dyMm) return
      dg.current = o
      dg.moved = true
      // one re-pipe preview per animation frame
      pendingRef.current = { tag: dg.tag, o }
      if (!rafRef.current) rafRef.current = requestAnimationFrame(runPreview)
      return
    }
    if (prTool === 'room' || prTool === 'tank' || prTool === 'align') {
      setCursor(snap(w, otherPolys().concat(prTool === 'align' ? [] : [draft])))
    } else if (prTool === 'wall') {
      setHoverEdge(nearestEdge(w))
    } else if (cursor) {
      setCursor(null)
    }
  }

  const endPointer = (): void => {
    if (panRef.current) {
      endPan()
      setPanning(false)
    }
    const dg = dragRef.current
    if (dg) {
      dragRef.current = null
      setDragging(false)
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      if (dg.moved) {
        setEquipmentOverride(dg.tag, dg.current)
        // keep the preview until the committed design arrives
        if (releaseTimer.current) clearTimeout(releaseTimer.current)
        releaseTimer.current = setTimeout(() => setPreview(null), 1200)
      } else {
        setPreview(null)
      }
    }
  }

  const onDoubleClick = (): void => {
    if ((prTool === 'room' || prTool === 'tank') && canEdit) closeDraft(draft)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === ' ') {
      e.preventDefault()
      setSpaceDown(true)
      return
    }
    if (e.key === 'Enter') {
      if ((prTool === 'room' || prTool === 'tank') && canEdit) {
        e.preventDefault()
        closeDraft(draft)
      }
      return
    }
    if (e.key === 'Escape') {
      setDraft([])
      setAlignPts([])
      if (dragRef.current) {
        dragRef.current = null
        setDragging(false)
        setPreview(null)
      }
      if (prTool !== 'select') setPrTool('select')
    }
  }
  const onKeyUp = (e: React.KeyboardEvent): void => {
    if (e.key === ' ') setSpaceDown(false)
  }

  // ------------------------------------------------------------------ rendering
  const lw = 1 / view.zoom

  const hatch = (key: string, poly: number[], color: string): React.ReactNode =>
    poly.length < 6 ? null : (
      <Shape
        key={key}
        listening={false}
        fill={`${color}14`}
        stroke={`${color}aa`}
        strokeWidth={lw}
        dash={[4 / view.zoom, 3 / view.zoom]}
        sceneFunc={(ctx, shape) => {
          const b = polygonBounds(poly)
          const step = 6 / view.zoom
          ctx.save()
          ctx.beginPath()
          tracePath(ctx, poly)
          ctx.clip()
          ctx.beginPath()
          for (let k = b.minX - (b.maxY - b.minY); k < b.maxX; k += step) {
            ctx.moveTo(k, b.minY)
            ctx.lineTo(k + (b.maxY - b.minY), b.maxY)
          }
          ctx.setAttr('strokeStyle', `${color}55`)
          ctx.setAttr('lineWidth', lw)
          ctx.stroke()
          ctx.restore()
          ctx.beginPath()
          tracePath(ctx, poly)
          ctx.fillStrokeShape(shape)
        }}
      />
    )

  const outlineShape = (
    key: string,
    poly: number[],
    color: string,
    widthPx: number
  ): React.ReactNode =>
    poly.length < 6 ? null : (
      <Shape
        key={key}
        listening={false}
        fill={`${color}12`}
        stroke={color}
        strokeWidth={widthPx / view.zoom}
        sceneFunc={(ctx, shape) => {
          ctx.beginPath()
          tracePath(ctx, poly)
          ctx.fillStrokeShape(shape)
        }}
      />
    )

  /** The tank wall edge: the chosen one, else the edge the fitter used. */
  const wallEdge =
    typeof pr.tankWallEdge === 'number' ? pr.tankWallEdge : (room?.pose?.edge ?? null)
  const edgeLine = (i: number | null): number[] | null => {
    if (i === null || !roomPoly) return null
    const n = roomPoly.length / 2
    if (i < 0 || i >= n) return null
    return [
      roomPoly[2 * i],
      roomPoly[2 * i + 1],
      roomPoly[(2 * i + 2) % roomPoly.length],
      roomPoly[(2 * i + 3) % roomPoly.length]
    ]
  }

  const selectedPoly = useMemo((): number[] | null => {
    if (!prSelected || !room || !map) return null
    const e = room.equipment.find((q) => q.tag === prSelected)
    if (e) return rectPoly(e.pad ?? e.rect)
    const m = /^(DOOR|LVR)-(\d+)$/.exec(prSelected)
    if (m) {
      const o = (m[1] === 'DOOR' ? room.doors : room.louvers)[Number(m[2]) - 1]
      if (o) {
        const h = Math.max(o.widthMm / 2, 150)
        return rectPoly({ x: o.x - h, y: o.y - h, w: 2 * h, h: 2 * h })
      }
    }
    return null
  }, [prSelected, room, map, rectPoly])

  /** Screen centres of the draggable items (container pixels), for tests and tooling. */
  let equipmentScreen = '[]'
  if (room && map) {
    const at = (tag: string, x: number, y: number): { tag: string; x: number; y: number } => {
      const [wx, wy] = map.toDrawing(x, y)
      const q = toScreen(wx, wy)
      return { tag, x: Math.round(q.x), y: Math.round(q.y) }
    }
    equipmentScreen = JSON.stringify([
      ...room.equipment.map((e) => at(e.tag, e.rect.x + e.rect.w / 2, e.rect.y + e.rect.h / 2)),
      ...room.doors.map((d, i) => at(`DOOR-${i + 1}`, d.x, d.y)),
      ...room.louvers.map((d, i) => at(`LVR-${i + 1}`, d.x, d.y))
    ])
  }

  const draftScreen: number[] = []
  for (let i = 0; i + 1 < draft.length; i += 2) {
    const s = toScreen(draft[i], draft[i + 1])
    draftScreen.push(s.x, s.y)
  }
  if (draft.length > 0 && cursor && (prTool === 'room' || prTool === 'tank')) {
    const c = toScreen(cursor.pt.x, cursor.pt.y)
    draftScreen.push(c.x, c.y)
  }
  const draftColor = prTool === 'tank' ? '#38bdf8' : '#f97316'

  const cursorStyle = panning
    ? 'grabbing'
    : spaceDown
      ? 'grab'
      : prTool === 'select'
        ? dragging
          ? 'grabbing'
          : 'default'
        : 'crosshair'

  const hint =
    prTool === 'room' || prTool === 'tank'
      ? draft.length === 0
        ? `Click the first corner of the ${prTool === 'tank' ? 'tank' : 'pump room'}. Snaps to drawing endpoints within ${SNAP_PX} px.`
        : 'Click more corners - double-click, Enter or click the first point to close - Esc cancels.'
      : prTool === 'wall'
        ? 'Click the room edge that is shared with the tank (the tank wall).'
        : prTool === 'align'
          ? alignPts.length === 0
            ? 'Align to the level: click the first point on this drawing (a column or wall corner).'
            : 'Click the second point; you then pick the same two points on the level drawing.'
          : 'Click equipment to select it; drag to move (50 mm grid); R rotates 90 degrees; Ctrl+Z undoes; Delete resets the item. Wheel zooms, middle-mouse / Space drags.'

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={containerRef}
        data-testid="pumproom-canvas"
        data-zoom={view.zoom}
        data-prtool={prTool}
        data-draft={draft.length / 2}
        data-selected={prSelected ?? ''}
        data-customized={Object.keys(pr.overrides).length}
        data-violations={violations.length}
        data-markers={violations.filter((v) => v.check.location).length}
        data-preview={preview ? 1 : 0}
        data-eq={equipmentScreen}
        data-drawing={drawing ? drawing.fileName : ''}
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
        className="relative w-full h-[60vh] min-h-[380px] bg-[#0c0c0c] border border-neutral-800 rounded-2xl overflow-hidden outline-none focus:border-neutral-600"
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
              {roomPoly && outlineShape('room', roomPoly, '#f5f5f5', 1.8)}
              {tankPoly && outlineShape('tank', tankPoly, '#38bdf8', 1.6)}
              {zones.map((z) => hatch(z.key, z.poly, z.color))}
              {(() => {
                const line = edgeLine(
                  prTool === 'wall' && hoverEdge !== null ? hoverEdge : wallEdge
                )
                return line ? (
                  <Line
                    key="wall"
                    listening={false}
                    points={line}
                    stroke="#22d3ee"
                    strokeWidth={3.5 / view.zoom}
                    opacity={0.9}
                  />
                ) : null
              })()}
              <OverlayShapes groups={overlayGroups} zoom={view.zoom} />
              {selectedPoly && (
                <Shape
                  listening={false}
                  stroke="#22d3ee"
                  strokeWidth={2.4 / view.zoom}
                  dash={[6 / view.zoom, 3 / view.zoom]}
                  sceneFunc={(ctx, shape) => {
                    ctx.beginPath()
                    tracePath(ctx, selectedPoly)
                    ctx.fillStrokeShape(shape)
                  }}
                />
              )}
            </Layer>
            <Layer listening={false}>
              <OverlayTexts
                overlay={overlayData?.prims ?? []}
                symbolTexts={symbolTexts}
                view={view}
                minTextUnits={MIN_TEXT_M * unitsPerM}
              />
              {map &&
                violations.map((v) => {
                  const loc = v.check.location
                  if (!loc) return null
                  const [wx, wy] = map.toDrawing(loc.x, loc.y)
                  const s = toScreen(wx, wy)
                  return (
                    <React.Fragment key={`v-${v.n}`}>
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
                        text={String(v.n)}
                        fontSize={11}
                        fontStyle="bold"
                        fill="#fecaca"
                      />
                    </React.Fragment>
                  )
                })}
              {draftScreen.length >= 2 && (prTool === 'room' || prTool === 'tank') && (
                <Line
                  points={draftScreen}
                  stroke={draftColor}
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
                      fill={i === 0 ? draftColor : '#fff'}
                      listening={false}
                    />
                  )
                })}
              {prTool === 'align' &&
                alignPts.length === 1 &&
                cursor &&
                (() => {
                  const a = toScreen(alignPts[0].x, alignPts[0].y)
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
              {[...alignPts, ...(alignDraft?.from ?? [])].map((pt, i) => {
                const s = toScreen(pt.x, pt.y)
                return (
                  <Circle
                    key={`a-${i}`}
                    x={s.x}
                    y={s.y}
                    radius={4}
                    fill="#e879f9"
                    listening={false}
                  />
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
              No drawing yet. Import the architect&apos;s pump room plan (DXF/DWG) with &quot;Import
              drawing&quot;, or add a level with a drawing to draw the pump room on it.
            </div>
          </div>
        )}
      </div>
      <div className="text-[11px] text-neutral-500 px-1" data-testid="pr-hint">
        {hint}
      </div>
    </div>
  )
}
