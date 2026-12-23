import { drawPipes } from '../../engine/pipes/pipeGeometry'
/** Overlay colours / widths and the pure grouping of overlay primitives (shared by the level and pump room canvases). */
import { expandInsert } from '../../engine/fireProtection/drawing/symbolLibrary'
import type { DrawEntity } from '../../engine/fireProtection/drawing/drawingTypes'
import type { DxfEntity } from '../../store/projectStore'
import type {
  OverlayLayer,
  OverlayPrimitive
} from '../../engine/fireProtection/project/fireProjectTypes'
import { FLOOR_OVERLAY_COLOR } from './floorLayers'

export const OVERLAY_COLOR: Record<OverlayLayer, string> = {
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
  'FP-EXT': '#f87171',
  'FP-EXT-GAP': '#ef4444',
  'FP-FEED': '#ef4444',
  'FP-OBST': '#6b7280',
  ...FLOOR_OVERLAY_COLOR
}
export const OVERLAY_FILL: Partial<Record<OverlayLayer, string>> = {
  'FP-SPKR': '#fb923c66',
  // 25 % fill for the remote area
  'FP-REMOTE': '#f43f5e40',
  // walking-travel gaps of the extinguisher layout
  'FP-EXT-GAP': '#ef444455'
}
export const OVERLAY_WIDTH: Partial<Record<OverlayLayer, number>> = {
  'FP-MIN': 1.8,
  'FP-PIPE-MAIN': 2.4,
  'FP-PIPE-BRANCH': 1.6,
  'FP-CHECK': 2.2,
  'FP-STANDPIPE': 2.0,
  'FP-FEED': 3.0,
  'FP-EXT-GAP': 1.6
}

export interface OverlayGroup {
  layer: OverlayLayer
  dashed: boolean
  prims: OverlayPrimitive[]
  symbols: DrawEntity[]
}

/** Overlay primitives grouped by layer and dash; library symbols are expanded to plain entities in drawing units. */
export function groupOverlay(
  overlay: OverlayPrimitive[],
  unitsPerM: number
): [string, OverlayGroup][] {
  const m = new Map<string, OverlayGroup>()
  // sprinkler pipes get their fittings, at their real diameter from about 1:50 on
  const isPipe = (p: OverlayPrimitive): boolean => p.kind === 'line' && !!p.odMm && !!p.points && unitsPerM > 0
  const mm = 1000 / unitsPerM
  const runs = overlay.filter(isPipe).map((p) => ({ a: [p.points![0] * mm, p.points![1] * mm] as [number, number], b: [p.points![2] * mm, p.points![3] * mm] as [number, number], odMm: p.odMm!, tag: p.layer }))
  const network = drawPipes(runs, 25)
  const levelId = overlay[0]?.levelId ?? ''
  const pipes = [...network.lines, ...network.joints].map((l): OverlayPrimitive => ({ kind: 'polyline', levelId, layer: l.tag as OverlayLayer, points: l.points.flatMap(([x, y]) => [x / mm, y / mm]) }))
  for (const p of [...pipes, ...overlay.filter((q) => !isPipe(q))]) {
    if (p.kind === 'text') continue
    const key = `${p.layer}|${p.dashed ? 1 : 0}`
    let g = m.get(key)
    if (!g) {
      g = { layer: p.layer, dashed: !!p.dashed, prims: [], symbols: [] }
      m.set(key, g)
    }
    if (p.kind === 'symbol') {
      // library block expanded to plain entities (scale = metres per symbol unit × drawing units per metre)
      if (p.block && p.center && p.sizeM && unitsPerM > 0) {
        try {
          g.symbols.push(
            ...expandInsert({
              kind: 'insert',
              layer: p.layer,
              block: p.block,
              x: p.center.x,
              y: p.center.y,
              rotationDeg: p.rotationDeg ?? 0,
              scale: p.sizeM * unitsPerM,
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
}

/** Text of the expanded symbols (block text such as FS / PG, and visible attributes), drawn in screen space. */
export function symbolTextsOf(
  groups: [string, OverlayGroup][]
): { layer: OverlayLayer; e: Extract<DrawEntity, { kind: 'text' }> }[] {
  const out: { layer: OverlayLayer; e: Extract<DrawEntity, { kind: 'text' }> }[] = []
  for (const [, g] of groups)
    for (const e of g.symbols) if (e.kind === 'text') out.push({ layer: g.layer, e })
  return out
}

export function entityBounds(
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
