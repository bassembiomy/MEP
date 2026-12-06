/**
 * Pure 2D geometry helpers for the CAD import: affine transforms and curve tessellation
 * (arcs, bulged polyline segments, ellipses, B-spline / NURBS) plus MTEXT clean-up.
 * Everything is flattened to point lists so the canvas only ever needs LINE / LWPOLYLINE / CIRCLE.
 */
import type { BulgePt, Pt } from './cadModel'

// ── affine matrices: x' = a·x + c·y + e,  y' = b·x + d·y + f ─────────────────────────────────────
export type Mat = readonly [number, number, number, number, number, number]
export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0]

/** m1 ∘ m2: apply m2 first, then m1. */
export function mul(m1: Mat, m2: Mat): Mat {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ]
}
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y]
export const scaling = (sx: number, sy: number): Mat => [sx, 0, 0, sy, 0, 0]
export const rotation = (a: number): Mat => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]
/** OCS of an entity with extrusion (0,0,-1): the X axis is mirrored. */
export const OCS_FLIP: Mat = [-1, 0, 0, 1, 0, 0]

export function apply(m: Mat, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

/** If m is a similarity (rotation + uniform scale, maybe mirrored) returns its scale factor, else null. */
export function uniformScale(m: Mat): number | null {
  const s1 = Math.hypot(m[0], m[1])
  const s2 = Math.hypot(m[2], m[3])
  const dot = m[0] * m[2] + m[1] * m[3]
  if (s1 < 1e-12 || Math.abs(s1 - s2) > 1e-9 * s1 || Math.abs(dot) > 1e-9 * s1 * s2) return null
  return s1
}

// ── tessellation ─────────────────────────────────────────────────────────────────────────────────
/** Maximum angle covered by one chord: 5° keeps the length error below 0.04 %. */
const MAX_STEP = Math.PI / 36
const TWO_PI = Math.PI * 2

/** Points on a circular arc from a0 sweeping `sweep` radians (signed). */
export function arcPoints(c: Pt, r: number, a0: number, sweep: number): Pt[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / MAX_STEP))
  const out: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n
    out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })
  }
  return out
}

/** CCW sweep from a0 to a1 in (0, 2π]; equal angles mean a full turn. */
export function ccwSweep(a0: number, a1: number): number {
  let s = (a1 - a0) % TWO_PI
  if (s <= 1e-12) s += TWO_PI
  return s
}

/** Points of one polyline segment p -> q with a bulge (excluding p, including q). */
function segmentPoints(p: Pt, q: Pt, bulge: number): Pt[] {
  const chord = Math.hypot(q.x - p.x, q.y - p.y)
  if (!bulge || chord < 1e-12) return [q]
  const theta = 4 * Math.atan(bulge) // signed sweep, CCW positive
  const half = theta / 2
  // centre lies on the left of p->q at distance (chord/2)/tan(θ/2) (signed)
  const d = chord / 2 / Math.tan(half)
  const mx = (p.x + q.x) / 2
  const my = (p.y + q.y) / 2
  const c = { x: mx + (-(q.y - p.y) / chord) * d, y: my + ((q.x - p.x) / chord) * d }
  const r = Math.hypot(p.x - c.x, p.y - c.y)
  const pts = arcPoints(c, r, Math.atan2(p.y - c.y, p.x - c.x), theta)
  pts[pts.length - 1] = q // avoid drift at the end point
  return pts.slice(1)
}

/** Flatten a bulged polyline to plain points. A closed polyline repeats its first point at the end. */
export function polylinePoints(pts: BulgePt[], closed: boolean): Pt[] {
  if (pts.length === 0) return []
  const out: Pt[] = [{ x: pts[0].x, y: pts[0].y }]
  const last = closed ? pts.length : pts.length - 1
  for (let i = 0; i < last; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    out.push(...segmentPoints(p, q, p.bulge || 0))
  }
  return out
}

/** Ellipse (or partial ellipse) by parameter t: c + major·cos t + minor·sin t, minor = ratio · rot90(major). */
export function ellipsePoints(c: Pt, major: Pt, ratio: number, t0: number, t1: number, ccw = true): Pt[] {
  const minor = { x: -major.y * ratio, y: major.x * ratio }
  const full = Math.abs(t1 - t0) < 1e-9 || Math.abs(Math.abs(t1 - t0) - TWO_PI) < 1e-9
  let sweep = full ? TWO_PI : ccwSweep(t0, t1)
  if (!ccw) sweep = full ? -TWO_PI : sweep - TWO_PI
  const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 60)))
  const out: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const t = t0 + (sweep * i) / n
    const ct = Math.cos(t)
    const st = Math.sin(t)
    out.push({ x: c.x + major.x * ct + minor.x * st, y: c.y + major.y * ct + minor.y * st })
  }
  return out
}

/** Cox–de Boor basis functions N_{span-p..span,p}(t). */
function basis(span: number, t: number, p: number, knots: number[]): number[] {
  const N = new Array<number>(p + 1).fill(0)
  const left = new Array<number>(p + 1).fill(0)
  const right = new Array<number>(p + 1).fill(0)
  N[0] = 1
  for (let j = 1; j <= p; j++) {
    left[j] = t - knots[span + 1 - j]
    right[j] = knots[span + j] - t
    let saved = 0
    for (let r = 0; r < j; r++) {
      const den = right[r + 1] + left[j - r]
      const tmp = den === 0 ? 0 : N[r] / den
      N[r] = saved + right[r + 1] * tmp
      saved = left[j - r] * tmp
    }
    N[j] = saved
  }
  return N
}

/**
 * B-spline / NURBS through its control points. Falls back to the control polygon when the knot vector does not
 * fit (n + degree + 1 knots required). Each non-empty knot span is sampled separately so corners (degree 1,
 * repeated knots) are hit exactly.
 */
export function splinePoints(degree: number, knots: number[], ctrl: Pt[], weights: number[]): Pt[] {
  const n = ctrl.length
  const p = Math.max(1, Math.floor(degree))
  if (n < 2) return ctrl.map((c) => ({ ...c }))
  if (n < p + 1 || knots.length !== n + p + 1) return ctrl.map((c) => ({ ...c }))
  const hasW = weights.length === n && weights.every((w) => w > 0)
  const out: Pt[] = []
  const evalAt = (t: number, span: number): Pt => {
    const N = basis(span, t, p, knots)
    let x = 0
    let y = 0
    let w = 0
    for (let j = 0; j <= p; j++) {
      const idx = span - p + j
      const f = N[j] * (hasW ? weights[idx] : 1)
      x += f * ctrl[idx].x
      y += f * ctrl[idx].y
      w += f
    }
    return w ? { x: x / w, y: y / w } : { x, y }
  }
  for (let span = p; span < n; span++) {
    const a = knots[span]
    const b = knots[span + 1]
    if (b - a <= 1e-12) continue
    const steps = p === 1 ? 1 : 16
    for (let i = 0; i <= steps; i++) {
      if (i === 0 && out.length) continue // shared with the previous span
      const t = i === steps ? b - 1e-12 * (b - a) : a + ((b - a) * i) / steps
      out.push(evalAt(t, span))
    }
    // the exact end point of the last span is the last control point (clamped splines)
  }
  if (out.length === 0) return ctrl.map((c) => ({ ...c }))
  return out
}

// ── text ──────────────────────────────────────────────────────────────────────────────────────────
/** Replace %%c / %%d / %%p and friends. */
function decodePercentCodes(s: string): string {
  return s
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoO]/g, '')
    .replace(/%%(\d{3})/g, (_, n: string) => String.fromCharCode(parseInt(n, 10)))
}

/** Plain single-line TEXT: decode %% codes and \U+XXXX escapes. */
export function cleanText(s: string): string {
  return decodePercentCodes(s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))).trim()
}

/** MTEXT: strip formatting codes ({\fArial|b1;..}, \A1;, \L, \P …); paragraph breaks become single spaces. */
export function stripMText(raw: string): string {
  let s = raw.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
  s = s.replace(/\\\\/g, '\u0001').replace(/\\\{/g, '\u0002').replace(/\\\}/g, '\u0003')
  s = s.replace(/\\[Pp]/g, ' ').replace(/\\~/g, ' ').replace(/\r?\n/g, ' ')
  s = s.replace(/\\S([^;]*);/g, (_, f: string) => f.replace(/[\^#]/g, '/')) // stacked fractions
  s = s.replace(/\\[ACcFfHhQqTtWwpMm][^;]*;/g, '') // codes with a parameter list
  s = s.replace(/\\[LlOoKkXx]/g, '')
  s = s.replace(/[{}]/g, '')
  s = s.replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}')
  return decodePercentCodes(s).replace(/\s+/g, ' ').trim()
}
