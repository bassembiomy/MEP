/** Tanks as real shells: concrete walls, or panels with flanges on plinths, with floor, cover, partition and manholes. */
import { type Part, type V2 } from './bimTypes';
import { areaOf } from './geom2';

export interface TankShell {
  material: string;
  wall: number;
  /** Top of the tank floor. */
  z0: number;
  height: number;
  /** Height of the plinths; 0 = on the floor slab or in the ground. */
  base: number;
  compartments: number;
  /** Panel size; 0 = none. */
  module: number;
}
const lerp2 = (a: V2, b: V2, t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** `outline` is the outer face. */
export function tankParts(outline: readonly V2[], t: TankShell): Part[] {
  const pts = areaOf(outline) < 0 ? [...outline].reverse() : [...outline];
  const n = pts.length;
  const rc = t.material === 'reinforced-concrete';
  const slab = rc ? 0.2 : 0.06;
  const { z0 } = t;
  const z1 = z0 + t.height;
  // inner face: each side moved inwards by the wall
  const side = pts.map((a, i) => { const b = pts[(i + 1) % n]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { a, b, l, u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as V2 }; });
  const inner = side.map((s, i): V2 => {
    const q = side[(i + n - 1) % n];
    const cross = q.u[0] * s.u[1] - q.u[1] * s.u[0];
    if (Math.abs(cross) < 1e-6) return [s.a[0] - s.u[1] * t.wall, s.a[1] + s.u[0] * t.wall];
    // corner of the two moved lines
    const k = t.wall / cross;
    return [s.a[0] + (s.u[0] - q.u[0]) * k * 1, s.a[1] + (s.u[1] - q.u[1]) * k * 1];
  });
  const out: Part[] = [{ k: 'prism', pts, z0: z0 - slab, z1: z0 }];
  side.forEach((s, i) => {
    const j = (i + 1) % n;
    out.push({ k: 'prism', pts: [s.a, s.b, inner[j], inner[i]], z0, z1 });
    if (rc || !t.module) return;
    // flanges of the panels
    const m = t.module === 1.22 ? 1.22 : 1;
    const o: V2 = [s.u[1] * 0.04, -s.u[0] * 0.04];
    for (let v = m; v < t.height - 0.1; v += m) out.push({ k: 'prism', pts: [[s.a[0] + o[0], s.a[1] + o[1]], [s.b[0] + o[0], s.b[1] + o[1]], s.b, s.a], z0: z0 + v - 0.02, z1: z0 + v + 0.02 });
    for (let d = m; d < s.l - 0.1; d += m) { const [p, q] = [lerp2(s.a, s.b, (d - 0.02) / s.l), lerp2(s.a, s.b, (d + 0.02) / s.l)]; out.push({ k: 'prism', pts: [[p[0] + o[0], p[1] + o[1]], [q[0] + o[0], q[1] + o[1]], q, p], z0, z1 }); }
  });
  out.push({ k: 'prism', pts, z0: z1, z1: z1 + slab });
  if (n !== 4) return out;
  // partition across the longer side, plinths and manholes of a four sided tank
  const f = side[0].l >= side[1].l ? 0 : 1;
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => inner[(i + f) % 4]);
  const at = (u: number, v: number): V2 => lerp2(lerp2(a, b, u), lerp2(d, c, u), v);
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const W = Math.hypot(d[0] - a[0], d[1] - a[1]);
  const half = (rc ? 0.1 : 0.025) / L;
  if (t.compartments > 1) out.push({ k: 'prism', pts: [at(0.5 - half, 0), at(0.5 + half, 0), at(0.5 + half, 1), at(0.5 - half, 1)], z0, z1 });
  if (t.base > 0.12) {
    const count = Math.max(2, Math.ceil(L / 1.5) + 1);
    for (let i = 0; i < count; i++) { const u = (0.12 + ((L - 0.24) * i) / (count - 1)) / L; const w = 0.12 / L; out.push({ k: 'prism', pts: [at(u - w, 0), at(u + w, 0), at(u + w, 1), at(u - w, 1)], z0: z0 - slab - (t.base - slab), z1: z0 - slab }); }
  }
  for (const u of t.compartments > 1 ? [0.2, 0.8] : [0.2]) { const [du, dv] = [0.35 / L, 0.35 / W]; const v = Math.max(dv + 0.02, 0.6 / W); out.push({ k: 'prism', pts: [at(u - du, v - dv), at(u + du, v - dv), at(u + du, v + dv), at(u - du, v + dv)], z0: z1 + slab, z1: z1 + slab + 0.1 }); }
  return out;
}
