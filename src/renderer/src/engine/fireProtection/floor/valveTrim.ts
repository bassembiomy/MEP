/**
 * Zone control valve assembly trim (sub-project 7, spec §4): the components of the NFPA 13-2019 floor control valve
 * assembly, placed in flow order along the feed leg inside the stair at the floor valve. Pure.
 */
import { pointInPolygon } from '../project/levelGeometry';
import type { FloorNetwork, TrimComponent } from './floorTypes';

const SPACING_M = 0.4;
const MIN_DEPTH_M = 0.8;
const GAUGE_IN = 0.25;

/**
 * Level tag built word by word: a word of digits stays whole, any other word gives its first letter in upper case plus
 * its digits. "Level 1" → L1, "Ground Floor" → GF, "B1" → B1, "Roof" → R.
 */
export function levelTag(name: string): string {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => (/^\d+$/.test(w) ? w : w[0].toUpperCase() + (w.match(/\d+/g)?.join('') ?? '')))
    .join('');
}

/** NFPA 13-2019 Table 16.10.4.2: drain size for the feed (riser) size. */
export function drainSizeIn(feedIn: number): number {
  if (feedIn <= 2) return 0.75;
  if (feedIn <= 3.5) return 1.25;
  return 2;
}

/** Distance (m) one can walk from a point along a unit direction before leaving the polygon (capped). */
function depthInside(poly: number[], mpu: number, x: number, y: number, dx: number, dy: number, cap: number): number {
  const step = 0.05;
  let d = 0;
  while (d < cap && pointInPolygon(x + (dx * (d + step)) / mpu, y + (dy * (d + step)) / mpu, poly)) d += step;
  return d;
}

export function buildTrim(
  net: FloorNetwork,
  levelName: string,
  stairPolygon: number[] | null
): TrimComponent[] {
  const mpu = net.metresPerUnit ?? 1;
  const fv = net.nodes.find((n) => n.kind === 'fcva');
  if (!fv) return [];
  const tag = levelTag(levelName);
  const feedSeg = net.segments.find((s) => s.to === fv.id && s.role !== 'drop');
  const feedIn = feedSeg?.nominalIn ?? 2;
  const heads = net.nodes.filter((n) => n.kind === 'head');
  const smallestK = heads.length > 0 ? Math.min(...heads.map((h) => h.k ?? 5.6)) : 5.6;

  // direction of the feed leg (out of the stair); the assembly sits behind the floor valve, inside the stair
  let dx = 1, dy = 0;
  const from = feedSeg ? net.nodes.find((n) => n.id === feedSeg.from) : undefined;
  if (from) {
    const l = Math.hypot(from.x - fv.x, from.y - fv.y);
    if (l > 1e-9) { dx = (from.x - fv.x) / l; dy = (from.y - fv.y) / l; }
  }
  let ux = -dx, uy = -dy;
  let depth = stairPolygon ? depthInside(stairPolygon, mpu, fv.x, fv.y, ux, uy, 3) : 3;
  if (stairPolygon && depth < MIN_DEPTH_M) {
    let cx = 0, cy = 0;
    const n = stairPolygon.length / 2;
    for (let i = 0; i < n; i++) { cx += stairPolygon[2 * i]; cy += stairPolygon[2 * i + 1]; }
    const l = Math.hypot(cx / n - fv.x, cy / n - fv.y);
    if (l > 1e-9) {
      const ax = (cx / n - fv.x) / l, ay = (cy / n - fv.y) / l;
      const d2 = depthInside(stairPolygon, mpu, fv.x, fv.y, ax, ay, 3);
      if (d2 > depth) { ux = ax; uy = ay; depth = d2; }
    }
  }
  const sp = Math.min(SPACING_M, (depth * 0.9) / 5);
  const at = (k: number): { x: number; y: number } => ({ x: fv.x + (ux * sp * k) / mpu, y: fv.y + (uy * sp * k) / mpu });

  const defs: { kind: TrimComponent['kind']; prefix: string; sizeIn: number; reference: string }[] = [
    { kind: 'control-valve', prefix: 'ZCV', sizeIn: feedIn, reference: 'NFPA 13-2019 §16.9.3, §16.9.3.3 (indicating, supervised control valve)' },
    { kind: 'tamper-switch', prefix: 'TS', sizeIn: 0, reference: 'NFPA 13-2019 §16.9.3.3 (supervisory switch on the control valve); NFPA 72' },
    { kind: 'flow-switch', prefix: 'FS', sizeIn: feedIn, reference: 'NFPA 13-2019 §16.11 (vane-type waterflow alarm switch); NFPA 72' },
    { kind: 'pressure-gauge', prefix: 'PG', sizeIn: GAUGE_IN, reference: 'NFPA 13-2019 §16.13 (system-side pressure gauge)' },
    {
      kind: 'test-drain',
      prefix: 'TD',
      sizeIn: drainSizeIn(feedIn),
      reference: `NFPA 13-2019 §16.14.1.3, Table 16.10.4.2 (combined inspector's test and drain, sight glass, orifice K ${smallestK})`
    }
  ];
  return defs.map((d, i) => ({ tag: `${d.prefix}-${tag}`, kind: d.kind, sizeIn: d.sizeIn, ...at(5 - i), reference: d.reference }));
}
