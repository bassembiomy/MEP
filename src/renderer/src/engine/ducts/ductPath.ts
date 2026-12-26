/** Finds the ducts an air terminal is really fed through, from the unit outwards. */
export interface PathDuct {
  id: string;
  /** Flat polyline [x1, y1, …], drawn in the flow direction from the unit. */
  points: number[];
}

export interface PathStep<T extends PathDuct> {
  duct: T;
  /** Drawing length used by this path: from the start of the duct to the take-off point. */
  length: number;
}

/** Closest point of a polyline: distance to it, and how far along the line it is. */
function project(points: number[], x: number, y: number): { dist: number; along: number; total: number } {
  let best = { dist: Infinity, along: 0 };
  let run = 0;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const [ax, ay, bx, by] = [points[i], points[i + 1], points[i + 2], points[i + 3]];
    const len = Math.hypot(bx - ax, by - ay);
    const t = len > 0 ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (len * len))) : 0;
    const d = Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y);
    if (d < best.dist) best = { dist: d, along: run + t * len };
    run += len;
  }
  return { ...best, total: run };
}

/**
 * Ducts from the unit to (x, y), first duct first. `tolerance` is the largest gap (drawing units) between the start of
 * a duct and the duct that feeds it.
 */
export function traceDuctPath<T extends PathDuct>(ducts: readonly T[], x: number, y: number, tolerance: number): PathStep<T>[] {
  const usable = ducts.filter((d) => d.points.length >= 4);
  const steps: PathStep<T>[] = [];
  const seen = new Set<string>();
  let [px, py] = [x, y];
  let limit = Infinity; // the terminal hangs on its nearest duct; ducts have to touch
  while (steps.length < usable.length) {
    let best: { duct: T; dist: number; along: number; toEnd: number } | null = null;
    for (const duct of usable) {
      if (seen.has(duct.id)) continue;
      const p = project(duct.points, px, py);
      const c = { duct, dist: p.dist, along: p.along, toEnd: p.total - p.along };
      if (c.dist > limit) continue;
      // equal distance: the duct that ends at the point feeds it, not one that starts there
      if (!best || c.dist < best.dist - 1e-6 || (Math.abs(c.dist - best.dist) <= 1e-6 && c.toEnd < best.toEnd)) best = c;
    }
    // a duct that only starts at this point is a sibling, not the feeder
    if (!best || (steps.length > 0 && best.along <= 1e-6)) break;
    seen.add(best.duct.id);
    steps.unshift({ duct: best.duct, length: best.along });
    [px, py] = [best.duct.points[0], best.duct.points[1]];
    limit = tolerance;
  }
  return steps;
}
