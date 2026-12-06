/**
 * The pump room pipeline of sub-project 9: designPumpRoom (the automatic first pass) → fit (only without a stored pose)
 * → applyOverrides → repipe → outline fit → PR-* checks. Without overrides and with a rectangular outline the result is
 * the layout designPumpRoom has always produced.
 */
import type { BoosterSetSelection, DesignCheck, FireDesignInput, LayoutPose, PumpRoomLayout, PumpSetSelection, TankDesign } from '../fpTypes';
import { applyOverrides } from './applyOverrides';
import { checkPumpRoom } from './checkPumpRoom';
import { fitPumpRoom, layoutForEdge } from './fitPumpRoom';
import type { Pt } from './geom';
import { bounds } from './geom';
import { edgeTouchesTank, polygonInFrame } from './pumpRoomFrame';
import { fitToOutline, repipe } from './repipe';

const OUTLINE_KEPT = ' The drawn outline is kept, not grown: the violations are listed in the PR-* checks, each with its location.';

export function layoutPumpRoomInOutline(input: FireDesignInput, pumps: PumpSetSelection, tank: TankDesign, boosters: BoosterSetSelection[]): PumpRoomLayout {
  const out = input.pumpRoomOutline!;
  const poly = out.polygonMm;
  const args = { input, pumps, tank, boosters, polygon: poly, tankPolygon: out.tankPolygonMm, tankWallEdge: out.tankWallEdge, mirror: out.mirror };

  let pose: LayoutPose;
  let base: PumpRoomLayout;
  if (out.pose && out.pose.edge >= 0 && out.pose.edge < poly.length) {
    pose = out.pose;
    base = layoutForEdge(args, pose.edge);
  } else {
    const fit = fitPumpRoom(args);
    pose = fit.pose;
    base = fit.layout;
  }
  const polyF: Pt[] = polygonInFrame(poly, pose).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);

  const ov = applyOverrides(base, out.overrides);
  const layout = repipe(ov, polyF);
  fitToOutline(layout, polyF, ov.openingMoves);

  const b = bounds(polyF);
  layout.lengthMm = Math.round(Math.max(b.maxX, 0));
  layout.widthMm = Math.round(Math.max(b.maxY, 0));
  layout.outline = polyF;
  layout.pose = pose;
  layout.customized = ov.customized;

  // the existing room checks keep running; the size check says the outline is kept
  const checks: DesignCheck[] = layout.checks.map((c) => {
    if (c.id === 'room-fit' && c.status === 'fail') return { ...c, detail: c.detail + OUTLINE_KEPT };
    if (c.id === 'sensing-lines' && layout.sensingLines.some((s) => s.checkValveSpacingMm < 1500 - 1)) {
      return { ...c, status: 'fail', detail: c.detail + ' The re-routed sensing line is too short for two check valves 1.5 m apart.' };
    }
    return c;
  });
  const governing = layout.fit.fits ? layout.fit.governing : [...layout.fit.governing, 'The drawn outline is kept, not grown.'];
  layout.fit = { ...layout.fit, governing };
  const tankTouches = out.tankPolygonMm && out.tankPolygonMm.length >= 3 ? edgeTouchesTank(poly, pose.edge, out.tankPolygonMm) : null;
  layout.checks = [...checks, ...checkPumpRoom(layout, polyF, { tankTouches, tankWallEdge: pose.edge })];
  return layout;
}
