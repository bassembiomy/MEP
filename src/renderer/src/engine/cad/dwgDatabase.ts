/**
 * Maps the libredwg-web database object (angles and INSERT rotation in RADIANS) to the shared CAD model and
 * explodes it. Kept free of any wasm import so it can be unit-tested; `dwgParser.ts` does the wasm loading.
 */
import type { ParsedDxf } from '../dxfParser'
import { explodeCad } from './cadExplode'
import { cleanText, stripMText } from './cadGeometry'
import type { BulgePt, CadBase, CadBlock, CadDoc, CadEntity, CadLayer, HatchEdge, HatchPath, Pt } from './cadModel'

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (v: any, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const pt = (p: any): Pt => ({ x: num(p?.x), y: num(p?.y) })
const isPt = (p: any): boolean => !!p && typeof p.x === 'number' && typeof p.y === 'number'
const flipOf = (e: any): boolean => num(e?.extrusionDirection?.z ?? e?.normal?.z, 1) < 0

function bulgePts(vs: any): BulgePt[] {
  return (Array.isArray(vs) ? vs : []).filter(isPt).map((v: any) => ({ x: v.x, y: v.y, bulge: num(v.bulge) }))
}

function hatchPaths(raw: any): HatchPath[] {
  const paths: HatchPath[] = []
  for (const p of Array.isArray(raw) ? raw : []) {
    if (Array.isArray(p?.vertices)) {
      paths.push({ kind: 'poly', pts: bulgePts(p.vertices), closed: true })
    } else if (Array.isArray(p?.edges)) {
      const edges: HatchEdge[] = []
      for (const ed of p.edges) {
        if (!ed) continue
        if (ed.type === 1 && ed.start && ed.end) edges.push({ kind: 'line', a: pt(ed.start), b: pt(ed.end) })
        else if (ed.type === 2 && ed.center) {
          edges.push({ kind: 'arc', c: pt(ed.center), r: num(ed.radius), a0: num(ed.startAngle), a1: num(ed.endAngle), ccw: ed.isCCW !== false })
        } else if (ed.type === 3 && ed.center && ed.end) {
          // `end` is the major-axis end point relative to the centre, `lengthOfMinorAxis` the axis ratio
          edges.push({
            kind: 'ellipse', c: pt(ed.center), major: pt(ed.end), ratio: num(ed.lengthOfMinorAxis, 1),
            t0: num(ed.startAngle), t1: num(ed.endAngle, 2 * Math.PI), ccw: ed.isCCW !== false
          })
        } else if (ed.type === 4 && Array.isArray(ed.controlPoints)) {
          edges.push({
            kind: 'spline', degree: num(ed.degree, 3), knots: Array.isArray(ed.knots) ? ed.knots.map((k: any) => num(k)) : [],
            ctrl: ed.controlPoints.map(pt), weights: ed.controlPoints.map((c: any) => num(c.weight, 1))
          })
        }
      }
      paths.push({ kind: 'edges', edges })
    }
  }
  return paths
}

function mapAttrib(a: any): (CadBase & { kind: 'TEXT'; p: Pt; text: string }) | null {
  const t = a?.text
  const str = typeof t === 'string' ? t : t?.text
  const p = t?.startPoint ?? a?.startPoint ?? a?.insertionPoint
  if (!str || !p) return null
  return { kind: 'TEXT', layer: a.layer || '0', ...color(a), p: pt(p), text: cleanText(String(str)) }
}

function color(e: any): { color?: number } {
  return typeof e?.colorIndex === 'number' ? { color: e.colorIndex } : {}
}

/** One libredwg entity -> shared model (null when unsupported or degenerate). */
function mapEntity(e: any): CadEntity | null {
  if (!e || e.isVisible === false) return null
  const base: CadBase = { layer: e.layer || '0', ...color(e), ...(flipOf(e) ? { flip: true } : {}) }
  const type = String(e.type ?? '')
  switch (type) {
    case 'LINE':
      return e.startPoint && e.endPoint ? { ...base, kind: 'LINE', a: pt(e.startPoint), b: pt(e.endPoint) } : null
    case 'CIRCLE':
      return e.center && num(e.radius) > 0 ? { ...base, kind: 'CIRCLE', c: pt(e.center), r: e.radius } : null
    case 'ARC':
      return e.center && num(e.radius) > 0
        ? { ...base, kind: 'ARC', c: pt(e.center), r: e.radius, a0: num(e.startAngle), a1: num(e.endAngle) }
        : null
    case 'LWPOLYLINE':
    case 'POLYLINE':
    case 'POLYLINE2D':
    case 'POLYLINE3D': {
      const flag = num(e.flag)
      // 64 = polyface mesh, 16 = polygon mesh: not plan geometry
      if (type !== 'LWPOLYLINE' && (flag & 64 || flag & 16)) return null
      // libredwg keeps the raw DWG LWPOLYLINE bits: 512 = closed (bit 1 means 'has extrusion');
      // POLYLINE2D uses the DXF-style flag where 1 = closed
      const closed = type === 'LWPOLYLINE' ? !!(flag & 512) : !!(flag & 1)
      const pts = bulgePts(e.vertices)
      return pts.length >= 2 ? { ...base, kind: 'POLY', pts, closed } : null
    }
    case 'ELLIPSE':
      return e.center && e.majorAxisEndPoint
        ? {
            ...base, flip: undefined, kind: 'ELLIPSE', c: pt(e.center), major: pt(e.majorAxisEndPoint), ratio: num(e.axisRatio, 1),
            t0: num(e.startAngle), t1: num(e.endAngle, 2 * Math.PI)
          }
        : null
    case 'SPLINE': {
      const ctrl = (Array.isArray(e.controlPoints) ? e.controlPoints : []).map(pt)
      const fit = (Array.isArray(e.fitPoints) ? e.fitPoints : []).map(pt)
      if (ctrl.length < 2 && fit.length < 2) return null
      return {
        ...base, flip: undefined, kind: 'SPLINE', degree: num(e.degree, 3), knots: (e.knots ?? []).map((k: any) => num(k)), ctrl,
        weights: (e.weights ?? []).map((w: any) => num(w, 1)), fit, closed: !!(num(e.flag) & 1)
      }
    }
    case 'HATCH': {
      const paths = hatchPaths(e.boundaryPaths)
      return paths.length ? { ...base, kind: 'HATCH', paths } : null
    }
    case 'SOLID':
    case 'TRACE': {
      const c = [e.corner1, e.corner2, e.corner3, e.corner4].filter(isPt).map(pt)
      return c.length >= 3 ? { ...base, kind: 'SOLID', pts: c } : null
    }
    case 'TEXT': {
      const p = e.startPoint ?? e.insertionPoint
      return p && e.text ? { ...base, kind: 'TEXT', p: pt(p), text: cleanText(String(e.text)) } : null
    }
    case 'MTEXT': {
      const p = e.insertionPoint
      return p && e.text ? { ...base, kind: 'TEXT', p: pt(p), text: stripMText(String(e.text)) } : null
    }
    case 'INSERT':
    case 'MINSERT': {
      if (!e.name || !e.insertionPoint) return null
      const attribs = (Array.isArray(e.attribs) ? e.attribs : []).map(mapAttrib).filter((a: unknown): a is NonNullable<ReturnType<typeof mapAttrib>> => !!a)
      return {
        ...base, kind: 'INSERT', name: String(e.name), p: pt(e.insertionPoint), sx: num(e.xScale, 1), sy: num(e.yScale, 1),
        rot: num(e.rotation), cols: num(e.columnCount, 1), rows: num(e.rowCount, 1), colSp: num(e.columnSpacing), rowSp: num(e.rowSpacing), attribs
      }
    }
    default:
      // DIMENSION, DIMENSION_LINEAR, DIMENSION_ALIGNED …: drawn from the anonymous *D block
      if (type.startsWith('DIMENSION') && e.name) return { ...base, flip: undefined, kind: 'DIMENSION', block: String(e.name) }
      return null
  }
}

const mapList = (list: any): CadEntity[] =>
  (Array.isArray(list) ? list : []).filter((e: any) => !e?.isInPaperSpace).map(mapEntity).filter((e: CadEntity | null): e is CadEntity => !!e)

/** Convert a libredwg-web database (`libredwg.convert(dwgData)`) to the entities shown on the level canvas. */
export function dwgDatabaseToParsed(db: any): ParsedDxf {
  const layers = new Map<string, CadLayer>()
  for (const l of db?.tables?.LAYER?.entries ?? []) {
    if (!l?.name) continue
    const ci = num(l.colorIndex, 7)
    layers.set(l.name, { color: Math.abs(ci) || 7, off: !!l.off || ci < 0, frozen: !!l.frozen })
  }
  const blocks = new Map<string, CadBlock>()
  for (const b of db?.tables?.BLOCK_RECORD?.entries ?? []) {
    if (!b?.name) continue
    blocks.set(String(b.name).toUpperCase(), { name: b.name, base: pt(b.basePoint), entities: mapList(b.entities) })
  }
  const doc: CadDoc = {
    insUnits: typeof db?.header?.INSUNITS === 'number' ? db.header.INSUNITS : null,
    layers,
    blocks,
    entities: mapList(db?.entities)
  }
  const { entities, blocks: boxes, bbox } = explodeCad(doc)
  return { entities, blocks: boxes, bbox, insUnits: doc.insUnits }
}
