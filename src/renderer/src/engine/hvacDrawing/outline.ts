/** Outline of a duct run: every segment is a rectangle, and lines inside another rectangle are taken out. */
export type Pt = [number, number];
export type Quad = [Pt, Pt, Pt, Pt];
export interface Run {
  a: Pt;
  b: Pt;
  width: number;
}

const near = (p: Pt, q: Pt): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1;

export function quadOf(r: Run, extendA = 0, extendB = 0): Quad {
  const l = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]) || 1;
  const ux = (r.b[0] - r.a[0]) / l;
  const uy = (r.b[1] - r.a[1]) / l;
  const h = r.width / 2;
  const a: Pt = [r.a[0] - ux * extendA, r.a[1] - uy * extendA];
  const b: Pt = [r.b[0] + ux * extendB, r.b[1] + uy * extendB];
  return [[a[0] + uy * h, a[1] - ux * h], [b[0] + uy * h, b[1] - ux * h], [b[0] - uy * h, b[1] + ux * h], [a[0] - uy * h, a[1] + ux * h]];
}

/** Part of p-q (parameters 0..1) inside a counter-clockwise convex polygon shrunk by `inset`; null when outside. */
export function insideInterval(p: Pt, q: Pt, poly: readonly Pt[], inset = 0): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const d = (s: Pt): number => ((b[0] - a[0]) * (s[1] - a[1]) - (b[1] - a[1]) * (s[0] - a[0])) / l - inset;
    const dp = d(p);
    const dq = d(q);
    if (dp <= 0 && dq <= 0) return null;
    if (dp < 0) t0 = Math.max(t0, dp / (dp - dq));
    if (dq < 0) t1 = Math.min(t1, dp / (dp - dq));
  }
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}

/** `holes`: polygons (units) that cover the ducts but are not drawn here. */
export function runOutline(runs: readonly Run[], holes: readonly Quad[]): [Pt, Pt][] {
  const quads = runs.map((r) => {
    // at a bend the segment reaches the far side of its neighbour, so that the outer corner closes
    const reach = (at: Pt, other: Pt): number => {
      const ux = at[0] - other[0];
      const uy = at[1] - other[1];
      const bends = runs.filter((o) => {
        if (o === r) return false;
        const end = near(o.a, at) ? o.b : near(o.b, at) ? o.a : null;
        return end !== null && Math.abs(ux * (end[1] - at[1]) - uy * (end[0] - at[0])) > 0.2 * Math.hypot(ux, uy) * Math.hypot(end[0] - at[0], end[1] - at[1]);
      });
      return bends.length ? Math.min(...bends.map((o) => o.width / 2)) : 0;
    };
    return quadOf(r, reach(r.a, r.b), reach(r.b, r.a));
  });
  const out: [Pt, Pt][] = [];
  quads.forEach((quad, i) => {
    quad.forEach((p, k) => {
      const q = quad[(k + 1) % 4];
      let parts: [number, number][] = [[0, 1]];
      const cut = (poly: readonly Pt[], inset: number): void => {
        const c = insideInterval(p, q, poly, inset);
        if (c) parts = parts.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, c[0])], [Math.max(a, c[1]), b]]).filter(([a, b]) => b - a > 1e-4) as [number, number][];
      };
      // an edge shared by two segments is taken out once from each side (inset below zero), an outer edge stays
      quads.forEach((o, m) => m !== i && cut(o, k % 2 === 1 ? -1 : 1));
      holes.forEach((h) => cut(h, 0));
      for (const [a, b] of parts) out.push([[p[0] + (q[0] - p[0]) * a, p[1] + (q[1] - p[1]) * a], [p[0] + (q[0] - p[0]) * b, p[1] + (q[1] - p[1]) * b]]);
    });
  });
  return out;
}
