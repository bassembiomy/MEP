/**
 * Explodes a `CadDoc` into the flat entity set the level canvas understands:
 * LINE, LWPOLYLINE (arcs, curves, hatches, solids – a closed shape repeats its first point), CIRCLE and TEXT.
 *
 * Handles recursive block expansion with the full transform chain (rotation, non-uniform / negative scale,
 * MINSERT grids, OCS mirror for extrusion −Z), INSERT attributes, DIMENSION via its anonymous block, layers that
 * are off / frozen, and AutoCAD's rule that block entities on layer "0" take the INSERT's layer.
 */
import type { BoundingBox, DxfEntity } from '../../store/projectStore'
import { aciToHexColor } from './aci'
import type { BulgePt, CadBase, CadDoc, CadEntity, HatchEdge, HatchPath, Pt } from './cadModel'
import {
  IDENTITY,
  Mat,
  OCS_FLIP,
  apply,
  arcPoints,
  ccwSweep,
  cleanText,
  ellipsePoints,
  mul,
  polylinePoints,
  rotation,
  scaling,
  splinePoints,
  stripMText,
  translate,
  uniformScale
} from './cadGeometry'

export interface ExplodedCad {
  entities: DxfEntity[]
  /** Box around every inserted block: `text` is the block name, `points` its corners (0-1 along the block's own x). */
  blocks: DxfEntity[]
  bbox: BoundingBox
}

const MAX_DEPTH = 16

interface Ctx {
  m: Mat
  /** Layer of the nearest INSERT (for block entities on layer "0"). */
  insertLayer: string | null
  /** Resolved colour of the nearest INSERT (for BYBLOCK entities). */
  insertColor: string | null
  depth: number
}

export function explodeCad(doc: CadDoc): ExplodedCad {
  const out: DxfEntity[] = []
  const blocks: DxfEntity[] = []

  const layerHidden = (name: string): boolean => {
    const l = doc.layers.get(name)
    return !!l && (l.off || l.frozen)
  }
  const effLayer = (e: CadBase, ctx: Ctx): string => (e.layer === '0' && ctx.insertLayer ? ctx.insertLayer : e.layer || '0')
  const colorOf = (e: CadBase, layer: string, ctx: Ctx): string => {
    if (e.rgb) return e.rgb
    if (e.color === 0 && ctx.insertColor) return ctx.insertColor
    if (e.color !== undefined && e.color !== 256 && e.color !== 0) return aciToHexColor(Math.abs(e.color))
    return aciToHexColor(doc.layers.get(layer)?.color ?? 7)
  }

  /** Entity-local point -> world point (OCS mirror first, then the block transform chain). */
  const world = (e: CadBase, ctx: Ctx, p: Pt): Pt => apply(e.flip ? mul(ctx.m, OCS_FLIP) : ctx.m, p)

  const finite = (p: Pt): boolean => Number.isFinite(p.x) && Number.isFinite(p.y)

  function pushLine(a: Pt, b: Pt, layer: string, color: string): void {
    if (!finite(a) || !finite(b)) return
    out.push({ type: 'LINE', x: a.x, y: a.y, points: [b.x, b.y], layer, color })
  }
  /** World-space point list -> LWPOLYLINE (consecutive duplicates removed; a single segment stays a polyline). */
  function pushPoly(pts: Pt[], layer: string, color: string): void {
    const flat: number[] = []
    let lx = NaN
    let ly = NaN
    for (const p of pts) {
      if (!finite(p)) continue
      if (Math.abs(p.x - lx) < 1e-9 && Math.abs(p.y - ly) < 1e-9) continue
      flat.push(p.x, p.y)
      lx = p.x
      ly = p.y
    }
    if (flat.length >= 4) out.push({ type: 'LWPOLYLINE', points: flat, layer, color })
  }
  const pushWorldPoly = (e: CadBase, ctx: Ctx, local: Pt[], layer: string, color: string): void =>
    pushPoly(local.map((p) => world(e, ctx, p)), layer, color)

  function pushText(e: CadBase, ctx: Ctx, p: Pt, text: string, layer: string, color: string, wcs = false): void {
    if (!text) return
    const w = wcs ? apply(ctx.m, p) : world(e, ctx, p)
    if (finite(w)) out.push({ type: 'TEXT', x: w.x, y: w.y, text, layer, color })
  }

  // ── hatch boundary -> point list ───────────────────────────────────────────────────────────────
  function edgePoints(ed: HatchEdge): Pt[] {
    switch (ed.kind) {
      case 'line':
        return [ed.a, ed.b]
      case 'arc': {
        const sweep = ed.ccw ? ccwSweep(ed.a0, ed.a1) : -ccwSweep(ed.a1, ed.a0)
        return arcPoints(ed.c, ed.r, ed.a0, sweep)
      }
      case 'ellipse':
        return ellipsePoints(ed.c, ed.major, ed.ratio, ed.t0, ed.t1, ed.ccw)
      case 'spline':
        return splinePoints(ed.degree, ed.knots, ed.ctrl, ed.weights)
    }
  }
  function hatchPathPoints(path: HatchPath): Pt[] {
    let pts: Pt[]
    if (path.kind === 'poly') {
      pts = polylinePoints(path.pts as BulgePt[], true)
    } else {
      pts = []
      for (const ed of path.edges) {
        const ep = edgePoints(ed)
        // join edges end to start (reverse an edge that is stored the other way round)
        if (pts.length && ep.length) {
          const end = pts[pts.length - 1]
          const dStart = Math.hypot(ep[0].x - end.x, ep[0].y - end.y)
          const dEnd = Math.hypot(ep[ep.length - 1].x - end.x, ep[ep.length - 1].y - end.y)
          if (dEnd < dStart) ep.reverse()
        }
        pts.push(...ep)
      }
      if (pts.length > 1) pts.push(pts[0]) // boundaries are implicitly closed
    }
    return pts
  }

  // ── entity dispatch ────────────────────────────────────────────────────────────────────────────
  function explodeList(list: CadEntity[], ctx: Ctx): void {
    for (const e of list) explodeEntity(e, ctx)
  }

  function explodeEntity(e: CadEntity, ctx: Ctx): void {
    const layer = effLayer(e, ctx)
    if (layerHidden(layer)) return
    const color = colorOf(e, layer, ctx)
    switch (e.kind) {
      case 'LINE':
        pushLine(world(e, ctx, e.a), world(e, ctx, e.b), layer, color)
        return
      case 'CIRCLE': {
        const s = uniformScale(e.flip ? mul(ctx.m, OCS_FLIP) : ctx.m)
        if (s !== null) {
          const c = world(e, ctx, e.c)
          if (e.r > 0 && finite(c)) out.push({ type: 'CIRCLE', x: c.x, y: c.y, radius: e.r * s, layer, color })
        } else {
          // non-uniformly scaled circle is an ellipse
          pushWorldPoly(e, ctx, ellipsePoints(e.c, { x: e.r, y: 0 }, 1, 0, 0), layer, color)
        }
        return
      }
      case 'ARC':
        pushWorldPoly(e, ctx, arcPoints(e.c, e.r, e.a0, ccwSweep(e.a0, e.a1)), layer, color)
        return
      case 'POLY':
        pushWorldPoly(e, ctx, polylinePoints(e.pts, e.closed), layer, color)
        return
      case 'ELLIPSE':
        pushWorldPoly(e, ctx, ellipsePoints(e.c, e.major, e.ratio, e.t0, e.t1), layer, color)
        return
      case 'SPLINE': {
        // control points + knots when present, otherwise the polyline through the fit points
        const pts = e.ctrl.length >= 2 ? splinePoints(e.degree, e.knots, e.ctrl, e.weights) : e.fit
        pushWorldPoly(e, ctx, pts, layer, color)
        return
      }
      case 'HATCH':
        for (const p of e.paths) pushWorldPoly(e, ctx, hatchPathPoints(p), layer, color)
        return
      case 'SOLID': {
        // vertex order 1,2,4,3 draws the outline
        const v = e.pts
        if (v.length < 3) return
        const order = v.length >= 4 ? [v[0], v[1], v[3], v[2]] : [v[0], v[1], v[2]]
        pushWorldPoly(e, ctx, [...order, order[0]], layer, color)
        return
      }
      case 'TEXT':
        pushText(e, ctx, e.p, e.text, layer, color)
        return
      case 'DIMENSION': {
        const blk = doc.blocks.get(e.block.toUpperCase())
        if (!blk || ctx.depth >= MAX_DEPTH) return
        // the anonymous dimension block is stored in WCS; no base-point shift
        explodeList(blk.entities, { ...ctx, m: e.flip ? mul(ctx.m, OCS_FLIP) : ctx.m, insertLayer: layer, insertColor: color, depth: ctx.depth + 1 })
        return
      }
      case 'INSERT':
        explodeInsert(e, ctx, layer, color)
        return
    }
  }

  /** Box of the entities drawn since `from`, square to the block. */
  function pushBlock(name: string, layer: string, angle: number, from: number): void {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity]
    const add = (x: number, y: number, r = 0): void => {
      const u = x * c + y * s
      const v = y * c - x * s
      u0 = Math.min(u0, u - r)
      u1 = Math.max(u1, u + r)
      v0 = Math.min(v0, v - r)
      v1 = Math.max(v1, v + r)
    }
    for (let i = from; i < out.length; i++) {
      const q = out[i]
      if (q.type === 'TEXT') continue
      if (q.x !== undefined && q.y !== undefined) add(q.x, q.y, q.radius ?? 0)
      for (let k = 0; q.points && k + 1 < q.points.length; k += 2) add(q.points[k], q.points[k + 1])
    }
    if (!(u0 < u1) || !(v0 < v1)) return
    const at = (u: number, v: number): number[] => [u * c - v * s, u * s + v * c]
    blocks.push({ type: 'LWPOLYLINE', layer, text: name, points: [...at(u0, v0), ...at(u1, v0), ...at(u1, v1), ...at(u0, v1)] })
  }

  function explodeInsert(e: Extract<CadEntity, { kind: 'INSERT' }>, ctx: Ctx, layer: string, color: string): void {
    const blk = doc.blocks.get(e.name.toUpperCase())
    if (ctx.depth >= MAX_DEPTH) return
    const base = e.flip ? mul(ctx.m, OCS_FLIP) : ctx.m
    if (blk) {
      const cols = Math.max(1, Math.round(e.cols || 1))
      const rows = Math.max(1, Math.round(e.rows || 1))
      const scaleToBase = mul(scaling(e.sx, e.sy), translate(-blk.base.x, -blk.base.y))
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          // array spacing is applied in the insert's rotated (but unscaled) frame
          const m = mul(base, mul(translate(e.p.x, e.p.y), mul(rotation(e.rot), mul(translate(c * e.colSp, r * e.rowSp), scaleToBase))))
          const from = out.length
          explodeList(blk.entities, { m, insertLayer: layer, insertColor: color, depth: ctx.depth + 1 })
          pushBlock(e.name, layer, Math.atan2(m[1], m[0]), from)
        }
      }
    }
    // attributes live in the same space as the INSERT itself, not in the block
    for (const a of e.attribs) {
      const al = effLayer(a, ctx)
      if (layerHidden(al)) continue
      pushText(a, ctx, a.p, a.text, al, colorOf(a, al, ctx))
    }
  }

  explodeList(doc.entities, { m: IDENTITY, insertLayer: null, insertColor: null, depth: 0 })

  // bbox = extent of the drawn geometry (texts only when there is nothing else)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const add = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const scan = (withText: boolean): void => {
    for (const e of out) {
      if (e.type === 'LINE') {
        add(e.x ?? 0, e.y ?? 0)
        add(e.points?.[0] ?? 0, e.points?.[1] ?? 0)
      } else if (e.type === 'LWPOLYLINE' && e.points) {
        for (let i = 0; i + 1 < e.points.length; i += 2) add(e.points[i], e.points[i + 1])
      } else if (e.type === 'CIRCLE') {
        const r = e.radius ?? 0
        add((e.x ?? 0) - r, (e.y ?? 0) - r)
        add((e.x ?? 0) + r, (e.y ?? 0) + r)
      } else if (e.type === 'TEXT' && withText) add(e.x ?? 0, e.y ?? 0)
    }
  }
  scan(false)
  if (!(minX <= maxX)) scan(true)
  const bbox: BoundingBox = {
    minX: isFinite(minX) ? minX : 0,
    maxX: isFinite(maxX) ? maxX : 500,
    minY: isFinite(minY) ? minY : 0,
    maxY: isFinite(maxY) ? maxY : 500
  }
  return { entities: out, blocks, bbox }
}

/** TEXT entity cleaners re-exported for the readers. */
export { cleanText, stripMText }
