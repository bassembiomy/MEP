/**
 * Fit the NFPA 20 layout of designPumpRoom into a drawn polygon (sub-project 9).
 *
 * The layout (room frame, mm) does not depend on the mirror or the slide along the tank wall, only on the size handed
 * to designPumpRoom, which depends on the tank wall edge. So the fit builds one layout per candidate edge and tries
 * every mirror and offset against it.
 *
 * Score = 1000 × equipment footprints or pads outside the polygon + 100 × failed clearances (pump clearance, controller
 * working space, overlap, door). Pipe length is not part of the score. The lowest score wins; ties keep the earlier
 * candidate. Candidate order: the tank wall edges in the order of `candidateEdges` (the legacy automatic edge first), the
 * mirror setting as set before its opposite, offset 0 (the polygon's lowest y on the frame's y = 0), then +250, −250,
 * +500 … So the first candidate is exactly the old rectangle behaviour.
 */
import type { BoosterSetSelection, FireDesignInput, LayoutPose, PumpRoomLayout, PumpSetSelection, TankDesign } from '../fpTypes';
import { designPumpRoom } from '../pumpRoomDesigner';
import type { Pt } from './geom';
import { clearanceFailures, outsideCount } from './checkPumpRoom';
import { baseOffsetMm, candidateEdges, frame0Bounds, givenSizeForEdge, polygonInFrame } from './pumpRoomFrame';

export const OFFSET_STEP_MM = 250;
const MAX_STEPS = 60;

export interface FitArgs {
  input: FireDesignInput;
  pumps: PumpSetSelection;
  tank: TankDesign;
  boosters: BoosterSetSelection[];
  polygon: Pt[];
  tankPolygon?: Pt[];
  tankWallEdge: number | 'auto';
  /** The mirror setting tried first. */
  mirror: boolean;
}

export interface FitResult {
  pose: LayoutPose;
  layout: PumpRoomLayout;
  score: number;
}

/** designPumpRoom for the polygon's bounding size along `edge`. */
export function layoutForEdge(args: Pick<FitArgs, 'input' | 'pumps' | 'tank' | 'boosters' | 'polygon'>, edge: number): PumpRoomLayout {
  const g = givenSizeForEdge(args.polygon, edge);
  const clear = args.input.givenPumpRoom?.clearHeightMm ?? 3500;
  const input: FireDesignInput = { ...args.input, givenPumpRoom: { lengthMm: g.lengthMm, widthMm: g.widthMm, clearHeightMm: clear } };
  return designPumpRoom(input, args.pumps, args.tank, args.boosters);
}

export function scoreLayout(layout: PumpRoomLayout, poly: Pt[]): number {
  return 1000 * outsideCount(layout, poly) + 100 * clearanceFailures(layout, poly);
}

/** Offsets tried for (edge, mirror), in order: base, base + 250, base − 250, … within the range that keeps the polygon in the layout's frame. */
export function candidateOffsets(polygon: Pt[], edge: number, mirror: boolean, layoutWidthMm: number): number[] {
  const b = frame0Bounds(polygon, edge, mirror);
  const base = baseOffsetMm(polygon, edge, mirror);
  const lo = b.maxY - layoutWidthMm; // offset ≥ lo keeps the top of the polygon inside the frame
  const hi = b.minY;
  const out = [base];
  for (let k = 1; k <= MAX_STEPS; k++) {
    for (const s of [1, -1]) {
      const t = base + s * k * OFFSET_STEP_MM;
      if (t >= lo - 1e-6 && t <= hi + 1e-6) out.push(t);
    }
  }
  return out;
}

export function fitPumpRoom(args: FitArgs): FitResult {
  const edges = candidateEdges(args.polygon, args.tankWallEdge, args.tankPolygon);
  let best: FitResult | null = null;
  for (const edge of edges) {
    const layout = layoutForEdge(args, edge);
    for (const mirror of [args.mirror, !args.mirror]) {
      for (const offsetMm of candidateOffsets(args.polygon, edge, mirror, layout.widthMm)) {
        const pose: LayoutPose = { edge, mirror, offsetMm };
        const score = scoreLayout(layout, polygonInFrame(args.polygon, pose));
        if (!best || score < best.score) best = { pose, layout, score };
      }
    }
  }
  return best!;
}
