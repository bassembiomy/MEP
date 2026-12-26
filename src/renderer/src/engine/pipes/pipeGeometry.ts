/**
 * Plan drawing of pipes with their fittings: two lines at the real outside diameter where that is wide enough on paper,
 * else one line; elbows, tees and reducers with their joints. Drains join through 45 degree wyes and turn with 45 degree
 * bends. Lengths are in millimetres; the y direction does not matter.
 */
import { outsideDiameterMm } from '../fireProtection/standards/pipeData';

export type Pt = [number, number];
export interface PipeRun {
  /** The end nearer to the riser: water flows from it, waste flows to it. */
  a: Pt;
  b: Pt;
  odMm: number;
  drain?: boolean;
  /** Comes back on the lines of the pipe (its layer). */
  tag?: string;
}
export interface PipeLine {
  points: Pt[];
  tag: string;
}
export interface PipeDrawing {
  /** Pipe and fitting edges, or the single line of a small pipe. */
  lines: PipeLine[];
  /** Joints of the fittings. */
  joints: PipeLine[];
  counts: { elbow: number; tee: number; wye: number; reducer: number };
}

/** Two lines closer than this on paper run into each other. */
const TWO_LINE_MM = 1.6;
const add = (p: Pt, d: Pt, t: number): Pt => [p[0] + d[0] * t, p[1] + d[1] * t];
const dot = (p: Pt, q: Pt): number => p[0] * q[0] + p[1] * q[1];
const left = (d: Pt): Pt => [-d[1], d[0]];

interface Edge {
  od: number;
  drain: boolean;
  tag: string;
  nodes: [number, number];
  len: number;
  /** Trimmed at each end. */
  trim: [number, number];
  /** Openings in the wall on one side (+1 left of a-b), measured from a. */
  cuts: { side: number; from: number; to: number }[];
}
interface End {
  e: Edge;
  /** 0: the pipe starts here, 1: it ends here. */
  k: 0 | 1;
  /** Away from the node. */
  u: Pt;
}

/** `mmPerPaperMm`: the sheet scale; on a screen, the millimetres that one third of a pixel shows. */
export function drawPipes(runs: readonly PipeRun[], mmPerPaperMm: number, tolerance = 8): PipeDrawing {
  const out: PipeDrawing = { lines: [], joints: [], counts: { elbow: 0, tee: 0, wye: 0, reducer: 0 } };
  const s = mmPerPaperMm;
  const nodes: Pt[] = [];
  const grid = new Map<string, number[]>();
  const node = (p: Pt): number => {
    const [i, j] = [Math.round(p[0] / tolerance), Math.round(p[1] / tolerance)];
    for (let x = i - 1; x <= i + 1; x++) for (let y = j - 1; y <= j + 1; y++) for (const n of grid.get(`${x},${y}`) ?? []) if (Math.hypot(nodes[n][0] - p[0], nodes[n][1] - p[1]) <= tolerance) return n;
    nodes.push(p);
    grid.set(`${i},${j}`, [...(grid.get(`${i},${j}`) ?? []), nodes.length - 1]);
    return nodes.length - 1;
  };
  const at = new Map<number, End[]>();
  const edges: Edge[] = [];
  const seen = new Set<string>();
  for (const r of runs) {
    const [a, b] = [node(r.a), node(r.b)];
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    const [A, B] = [nodes[a], nodes[b]];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const d: Pt = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
    const e: Edge = { od: r.odMm, drain: !!r.drain, tag: r.tag ?? '', nodes: [a, b], len, trim: [0, 0], cuts: [] };
    edges.push(e);
    at.set(a, [...(at.get(a) ?? []), { e, k: 0, u: d }]);
    at.set(b, [...(at.get(b) ?? []), { e, k: 1, u: [-d[0], -d[1]] }]);
  }

  const line = (tag: string, ...list: Pt[][]): void => {
    for (const points of list) out.lines.push({ points, tag });
  };
  const wide = (od: number): boolean => od / s >= TWO_LINE_MM;
  const joint = (p: Pt, u: Pt, od: number, tag: string): void => {
    const h = wide(od) ? od * 0.62 : 0.6 * s;
    out.joints.push({ points: [add(p, left(u), -h), add(p, left(u), h)], tag });
  };
  const room = (q: End): number => q.e.len * 0.45;
  /** Lines along a short centre path, at the pipe's walls when they are drawn. */
  const alongPath = (path: Pt[], normals: Pt[], od: number, tag: string): void => {
    if (!wide(od)) line(tag, path);
    else for (const side of [-0.5, 0.5]) line(tag, path.map((p, i) => add(p, normals[i], side * od)));
  };
  const reducer = (N: Pt, big: number, small: End, from: number): void => {
    const l = Math.min(Math.max(big, 1.2 * s), room(small) - from);
    if (l <= 0) return;
    out.counts.reducer++;
    const [p, q] = [add(N, small.u, from), add(N, small.u, from + l)];
    const n = left(small.u);
    const [w1, w2] = wide(big) ? [big / 2, small.e.od / 2] : [0.6 * s, 0.2 * s];
    line(small.e.tag, [add(p, n, w1), add(q, n, w2)], [add(p, n, -w1), add(q, n, -w2)]);
    joint(p, small.u, big, small.e.tag);
    joint(q, small.u, small.e.od, small.e.tag);
    if (wide(big) !== wide(small.e.od)) line(small.e.tag, [p, q]);
    small.e.trim[small.k] = Math.max(small.e.trim[small.k], from + l);
  };

  for (const [n, ends] of at) {
    if (ends.length < 2) continue;
    const N = nodes[n];
    // the pipe that runs straight through, with the one from the riser first
    let through: [End, End] | null = null;
    for (const p of ends) for (const q of ends) if (p !== q && dot(p.u, q.u) < -0.94 && (!through || (p.k === 1 && through[0].k !== 1))) through = [p, q];

    if (ends.length === 2 && !through) {
      const [p, q] = ends[0].k === 1 ? ends : [ends[1], ends[0]];
      const od = Math.max(p.e.od, q.e.od);
      const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(p.u, q.u))));
      const drain = p.e.drain;
      const R = Math.max(1.5 * od, 1.2 * s);
      const t = Math.min(drain ? Math.max(1.2 * od, 1.2 * s) : R * Math.tan(turn / 2), room(p), room(q));
      const [from, to] = [add(N, p.u, t), add(N, q.u, t)];
      const [n0, n1] = [left([-p.u[0], -p.u[1]]), left(q.u)];
      if (drain || turn > 2.6) {
        // the walls meet the straight pipes on the bisector of each 45 degree bend
        const long = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
        const nd = left([(to[0] - from[0]) / long, (to[1] - from[1]) / long]);
        const mitre = (m: Pt): Pt => {
          const b: Pt = [m[0] + nd[0], m[1] + nd[1]];
          const k = 2 / Math.max(0.5, b[0] ** 2 + b[1] ** 2);
          return [b[0] * k, b[1] * k];
        };
        if (wide(od)) alongPath([from, from, to, to], [n0, mitre(n0), mitre(n1), n1], od, p.e.tag);
        else line(p.e.tag, [from, to]);
      } else {
        const r = t / Math.tan(turn / 2);
        const side = p.u[0] * q.u[1] - p.u[1] * q.u[0] < 0 ? 1 : -1;
        const C = add(from, n0, side * r);
        const normals = Array.from({ length: 9 }, (_, i): Pt => {
          const a = (side * turn * i) / 8;
          return [n0[0] * Math.cos(a) - n0[1] * Math.sin(a), n0[0] * Math.sin(a) + n0[1] * Math.cos(a)];
        });
        alongPath(normals.map((m) => add(C, m, -side * r)), normals, od, p.e.tag);
      }
      out.counts.elbow++;
      joint(from, p.u, od, p.e.tag);
      joint(to, q.u, od, q.e.tag);
      p.e.trim[p.k] = Math.max(p.e.trim[p.k], t);
      q.e.trim[q.k] = Math.max(q.e.trim[q.k], t);
      if (Math.abs(p.e.od - q.e.od) > 1) reducer(N, od, p.e.od < q.e.od ? p : q, t);
      continue;
    }
    if (!through) {
      out.counts.tee++;
      for (const q of ends) joint(add(N, q.u, Math.min(Math.max(q.e.od, 1.2 * s), room(q))), q.u, q.e.od, q.e.tag);
      continue;
    }

    const od = Math.max(through[0].e.od, through[1].e.od);
    let reach = 0;
    for (const q of ends.filter((o) => !through!.includes(o))) {
      const drain = q.e.drain;
      const root = through[0];
      const cut = (x0: number, x1: number, side: Pt): void => {
        // x0..x1 along root.u; the opening can lie on both halves of the main pipe
        for (const o of through!) {
          const f = dot(o.u, root.u);
          const [c0, c1] = f > 0 ? [x0, x1] : [-x1, -x0];
          const dir: Pt = o.k === 0 ? o.u : [-o.u[0], -o.u[1]];
          const [from, to] = o.k === 0 ? [c0, c1] : [o.e.len - c1, o.e.len - c0];
          o.e.cuts.push({ side: dot(left(dir), side) > 0 ? 1 : -1, from, to });
        }
      };
      if (drain && root.k === 1 && Math.abs(dot(q.u, root.u)) < 0.5) {
        const l = Math.min(Math.max(0.9 * (od + q.e.od), 1.8 * s), room(q), room(root));
        const [p1, p2] = [add(N, q.u, l), add(N, root.u, l)];
        const long = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        const d: Pt = [(p2[0] - p1[0]) / long, (p2[1] - p1[1]) / long];
        if (wide(q.e.od)) {
          const hits = [-1, 1].map((side) => {
            const p = add(p1, left(q.u), (side * q.e.od) / 2);
            const off = dot([p[0] - N[0], p[1] - N[1]], q.u) - (wide(od) ? od / 2 : 0);
            const hit = add(p, d, Math.max(0, off / Math.max(0.2, -dot(d, q.u))));
            line(q.e.tag, [p, hit]);
            return dot([hit[0] - N[0], hit[1] - N[1]], root.u);
          });
          cut(Math.min(...hits), Math.max(...hits), q.u);
        } else line(q.e.tag, [p1, wide(od) ? add(p1, d, Math.max(0, l - od / 2) * Math.SQRT2) : p2]);
        joint(p1, q.u, q.e.od, q.e.tag);
        q.e.trim[q.k] = Math.max(q.e.trim[q.k], l);
        out.counts.wye++;
        reach = Math.max(reach, l * 0.4);
      } else {
        if (wide(od)) q.e.trim[q.k] = Math.max(q.e.trim[q.k], Math.min(od / 2, room(q)));
        if (wide(q.e.od)) cut(-q.e.od / 2, q.e.od / 2, q.u);
        joint(add(N, q.u, Math.min(Math.max(od * 0.9, 1.2 * s), room(q))), q.u, q.e.od, q.e.tag);
        out.counts.tee++;
        reach = Math.max(reach, q.e.od * 0.9, 1.2 * s);
      }
    }
    if (reach) for (const o of through) joint(add(N, o.u, Math.min(reach, room(o))), o.u, od, o.e.tag);
    if (Math.abs(through[0].e.od - through[1].e.od) > 1) {
      // the big pipe goes on past the branch, up to the reducer
      const [big, small] = through[0].e.od < through[1].e.od ? [through[1], through[0]] : through;
      const from = Math.min(reach, room(small) * 0.6);
      reducer(N, od, small, from);
      big.e.trim[big.k] = -from;
    }
  }

  for (const e of edges) {
    const [A, B] = [nodes[e.nodes[0]], nodes[e.nodes[1]]];
    const d: Pt = [(B[0] - A[0]) / e.len, (B[1] - A[1]) / e.len];
    const [from, to] = [e.trim[0], e.len - e.trim[1]];
    if (to - from < 0.5) continue;
    if (!wide(e.od)) {
      line(e.tag, [add(A, d, from), add(A, d, to)]);
      continue;
    }
    for (const side of [1, -1]) {
      let parts: [number, number][] = [[from, to]];
      for (const c of e.cuts.filter((q) => q.side === side)) parts = parts.flatMap(([x, y]): [number, number][] => [[x, Math.min(y, c.from)], [Math.max(x, c.to), y]]).filter(([x, y]) => y - x > 0.5) as [number, number][];
      for (const [x, y] of parts) line(e.tag, [add(add(A, d, x), left(d), (side * e.od) / 2), add(add(A, d, y), left(d), (side * e.od) / 2)]);
    }
    const [p, q] = [add(A, d, from), add(A, d, to)];
    if ((at.get(e.nodes[0]) ?? []).length === 1) line(e.tag, [add(p, left(d), e.od / 2), add(p, left(d), -e.od / 2)]);
    if ((at.get(e.nodes[1]) ?? []).length === 1) line(e.tag, [add(q, left(d), e.od / 2), add(q, left(d), -e.od / 2)]);
  }
  return out;
}

/** Outside diameter from a size label: 'Ø63' is an outside diameter, 'DN50' a nominal steel size. */
export function odOfLabel(label: string): number {
  const dn = /DN\s*(\d+)/i.exec(label);
  if (dn) {
    const inches = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8].sort((a, b) => Math.abs(a * 25 - Number(dn[1])) - Math.abs(b * 25 - Number(dn[1])))[0];
    return outsideDiameterMm(inches);
  }
  const all = [...label.matchAll(/Ø\s*(\d+(?:\.\d+)?)/g)];
  return all.length ? Number(all[all.length - 1][1]) : 50;
}
