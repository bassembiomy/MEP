/**
 * Remote-area candidates for a generated floor network (NFPA 13-2019 §19.3.3.2 / §28.2.4.1 density-area method).
 * Pure. Spec: docs/superpowers/specs/2026-12-05-fire-sprinkler-layout-and-floor-piping-design.md §3.
 */
import type { HazardClass } from '../fpTypes';
import type { BranchLine, FloorNetwork, HazardDesignMap, PipeNode, RemoteArea } from './floorTypes';

const FT = 3.28084;
const EPS = 1e-9;

/** Summed segment length from each node to the floor valve, m. */
export function pathLengthsToFvM(net: FloorNetwork): Map<string, number> {
  const out = new Map(net.segments.map((s) => [s.from, s]));
  const memo = new Map<string, number>();
  const walk = (id: string): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const s = out.get(id);
    const v = s ? s.lengthM + walk(s.to) : 0;
    memo.set(id, v);
    return v;
  };
  for (const n of net.nodes) walk(n.id);
  return memo;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function convexHull(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: { x: number; y: number }[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function remoteAreaCandidates(net: FloorNetwork, design: HazardDesignMap): RemoteArea[] {
  const nodes = new Map<string, PipeNode>(net.nodes.map((n) => [n.id, n]));
  const pathM = pathLengthsToFvM(net);
  const result: RemoteArea[] = [];

  const hazards = [...new Set(net.branchLines.map((l) => l.hazard))] as HazardClass[];
  const mpu = net.metresPerUnit ?? 1;
  for (const hz of hazards) {
    const d = design[hz];
    if (!d) continue;
    const lines = net.branchLines.filter((l) => l.hazard === hz && l.headNodeIds.length > 0);
    if (lines.length === 0) continue;

    const allHeads = lines.flatMap((l) => l.headNodeIds.map((id) => nodes.get(id)!));
    const As = Math.max(...allHeads.map((h) => h.coverageFt2 ?? 0));
    if (!(As > 0)) continue;

    const gaps: number[] = [];
    for (const l of lines) {
      for (let i = 0; i + 1 < l.headNodeIds.length; i++) {
        const a = nodes.get(l.headNodeIds[i])!;
        const b = nodes.get(l.headNodeIds[i + 1])!;
        gaps.push(Math.hypot(a.x - b.x, a.y - b.y) * mpu * FT);
      }
    }
    const S = gaps.length > 0 ? median(gaps) : Math.sqrt(As);

    const N = Math.max(1, Math.ceil(d.areaFt2 / As - EPS));
    const nb = Math.max(1, Math.ceil((1.2 * Math.sqrt(d.areaFt2)) / S - EPS));

    const linePath = (l: BranchLine) => pathM.get(l.headNodeIds[0]) ?? 0;
    const byPath = [...lines].sort((a, b) => linePath(b) - linePath(a) || (a.id < b.id ? -1 : 1));
    const starts = byPath.slice(0, Math.max(1, Math.ceil(0.3 * lines.length - EPS)));

    const seen = new Set<string>();
    for (const start of starts) {
      const others = lines
        .filter((l) => l !== start)
        .sort(
          (a, b) =>
            Math.abs(a.spineCoordM - start.spineCoordM) - Math.abs(b.spineCoordM - start.spineCoordM) ||
            Math.abs(b.spineCoordM) - Math.abs(a.spineCoordM) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        );
      const ordered = [start, ...others];
      const picked: string[] = [];
      if (allHeads.length < N) {
        // fewer heads than N in the group → all of them
        for (const l of ordered) picked.push(...l.headNodeIds);
      } else {
        for (const l of ordered) {
          if (picked.length >= N) break;
          for (const id of l.headNodeIds.slice(0, nb)) {
            if (picked.length >= N) break;
            picked.push(id);
          }
        }
        // the nb-per-line limit left the area short: top up in the same line order
        for (const l of ordered) {
          for (const id of l.headNodeIds) {
            if (picked.length >= N) break;
            if (!picked.includes(id)) picked.push(id);
          }
        }
      }
      const key = [...picked].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);

      const half = S / FT / 2 / mpu; // drawing units
      const corners = picked.flatMap((id) => {
        const h = nodes.get(id)!;
        return [
          { x: h.x - half, y: h.y - half },
          { x: h.x + half, y: h.y - half },
          { x: h.x + half, y: h.y + half },
          { x: h.x - half, y: h.y + half }
        ];
      });
      result.push({
        hazard: hz,
        headIds: picked,
        polygon: convexHull(corners).flatMap((q) => [q.x, q.y]),
        areaFt2: d.areaFt2,
        densityGpmFt2: d.densityGpmFt2,
        coverageFt2: As
      });
    }
  }
  return result;
}
