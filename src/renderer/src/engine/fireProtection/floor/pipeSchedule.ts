/**
 * NFPA 13-2019 §28.5 pipe schedule starting sizes (steel pipe).
 * Light hazard: Table 28.5.2.2.1; ordinary hazard (and the starting point for extra hazard): Table 28.5.3.4.
 * The hydraulic calculation governs; these are only the initial sizes.
 */
import type { HazardClass } from '../fpTypes';

const INF = Number.POSITIVE_INFINITY;

/** [nominal size in, max heads]. */
const LIGHT: [number, number][] = [[1, 2], [1.25, 3], [1.5, 5], [2, 10], [2.5, 30], [3, 60], [3.5, 100], [4, INF]];
const ORDINARY: [number, number][] = [[1, 2], [1.25, 3], [1.5, 5], [2, 10], [2.5, 20], [3, 40], [3.5, 65], [4, 100], [5, 160], [6, 275], [8, INF]];

/** First schedule size whose capacity is at least `headsDownstream`; 0 heads gives the 1 in minimum. */
export function scheduleSizeIn(headsDownstream: number, hazard: HazardClass): number {
  const table = hazard === 'light' ? LIGHT : ORDINARY;
  for (const [size, cap] of table) if (headsDownstream <= cap) return size;
  return table[table.length - 1][0];
}
