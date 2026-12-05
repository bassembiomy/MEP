/**
 * Level-canvas overlay of the system riser (sub-project 4), in drawing units: standpipe risers with their zone tag,
 * hose valves (PRV tags), express risers of the zones above, the roof outlet, the drain riser and the
 * floor control valve test-and-drain lines. Drawn only while `project.generated.riser` is fresh.
 * NFPA 14-2019 §7.3, §7.9, §7.11; NFPA 13-2019 §16.9, §16.10.
 */
import { sizeTag } from '../floor/floorPipingOverlay';
import { levelTag } from '../floor/valveTrim';
import { pointInPolygon } from '../project/levelGeometry';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, Level, OverlayPrimitive, StairArea } from '../project/fireProjectTypes';
import { floorSystemFor, fractionTag } from './systemRiser';

const RISER_R_M = 0.15;
const VALVE_M = 0.3;
const XR_STEP_M = 0.35;
const TAG_H_M = 0.2;
const POINT_OFFSET_M = 0.5;

function centroid(poly: number[]): { x: number; y: number } {
  let sx = 0;
  let sy = 0;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    sx += poly[2 * i];
    sy += poly[2 * i + 1];
  }
  return { x: sx / n, y: sy / n };
}

/**
 * Standpipe riser position in a stair of an owner level, in drawing units: the floor riser point + 0.5 m along x when
 * the stair holds the fresh floor piping's riser point, else the stair centroid. Shared by the plan overlay and the IFC.
 */
export function standpipeAnchor(owner: Level, st: StairArea): { x: number; y: number } {
  const fp = owner.generated.floorPiping && !owner.generated.stale ? owner.generated.floorPiping : null;
  const mpu = owner.drawing?.metresPerUnit ?? 0.001;
  if (fp && fp.riser.stairId === st.id) return { x: fp.riser.x + POINT_OFFSET_M / mpu, y: fp.riser.y };
  return centroid(st.polygon);
}

export function riserPlanOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const sr = p.generated.riser;
  if (!sr || p.generated.stale) return [];
  const zone = sr.zones.find((z) => z.levelIds.includes(levelId));
  if (!zone) return [];
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const fp = owner.generated.floorPiping && !owner.generated.stale ? owner.generated.floorPiping : null;
  const out: OverlayPrimitive[] = [];

  const anchor = (st: StairArea): { x: number; y: number } => standpipeAnchor(owner, st);

  const outlets = zone.elements.filter((e) => e.kind !== 'floor-valve' && e.levelId === levelId);
  const higher = sr.zones.filter((z) => z.index > zone.index);
  let anyRiser = false;
  for (const stack of sr.standpipes) {
    const mine = outlets.filter((e) => e.tag === stack.tag);
    const st = rl.stairAreas.find((s) => s.tag === stack.tag);
    if (mine.length === 0 || !st || st.polygon.length < 6) continue;
    anyRiser = true;
    const a = anchor(st);
    out.push({ kind: 'circle', levelId, layer: 'FP-STANDPIPE', center: a, radius: u(RISER_R_M) });
    out.push({
      kind: 'text',
      levelId,
      layer: 'FP-STANDPIPE',
      center: { x: a.x, y: a.y + u(RISER_R_M + TAG_H_M * 1.2) },
      text: `SP ${stack.tag} ${sizeTag(stack.sizeIn)} · ${zone.name}`,
      height: u(TAG_H_M)
    });
    // hose valve: a square beside the riser circle (left), PRV tag below it
    const vx = a.x - u(RISER_R_M + 0.1 + VALVE_M);
    const vy = a.y - u(VALVE_M / 2);
    const vw = u(VALVE_M);
    out.push({ kind: 'polygon', levelId, layer: 'FP-STANDPIPE', points: [vx, vy, vx + vw, vy, vx + vw, vy + vw, vx, vy + vw] });
    for (const e of mine) {
      if (e.kind === 'roof-outlet') {
        out.push({ kind: 'text', levelId, layer: 'FP-STANDPIPE', center: { x: a.x, y: a.y - u(RISER_R_M + TAG_H_M * 1.2) }, text: 'ROOF OUTLET', height: u(TAG_H_M) });
      }
      if (e.prv) {
        out.push({ kind: 'text', levelId, layer: 'FP-STANDPIPE', center: { x: vx + vw / 2, y: vy - u(TAG_H_M) }, text: `PRV ${e.prv.setPsi}`, height: u(TAG_H_M) });
      }
    }
    // express risers of the zones above, each 0.35 m further from the riser
    higher.forEach((z, k) => {
      const xr = { x: a.x + u(XR_STEP_M * (k + 1)), y: a.y };
      out.push({ kind: 'circle', levelId, layer: 'FP-STANDPIPE', center: xr, radius: u(RISER_R_M), dashed: true });
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-STANDPIPE',
        center: { x: xr.x, y: xr.y - u(RISER_R_M + TAG_H_M * 1.2 * (1 + (k % 2))) },
        text: `XR ${z.pump.tag}`,
        height: u(TAG_H_M)
      });
    });
  }

  // riser offsets routed on this level's ceiling inside the stair (NFPA 14-2019 §7.3)
  for (const stack of sr.standpipes) {
    for (const off of stack.offsets ?? []) {
      if (off.levelId !== levelId || off.points.length < 4) continue;
      out.push({ kind: 'polyline', levelId, layer: 'FP-STANDPIPE', points: off.points });
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-STANDPIPE',
        center: { x: (off.points[0] + off.points[off.points.length - 2]) / 2, y: (off.points[1] + off.points[off.points.length - 1]) / 2 + u(RISER_R_M + TAG_H_M * 1.2) },
        text: `${stack.tag} OFFSET`,
        height: u(TAG_H_M)
      });
    }
  }

  // PRV on the floor control valve assembly: PRV, relief valve and gauges on a line parallel to the trim, in the stair (NFPA 13-2019 §16.11)
  for (const f of sr.floorValves.filter((q) => q.levelId === levelId && q.prv)) {
    const hit = floorSystemFor(p, f.levelName, f.systemName);
    const trim = hit?.sys.trim ?? [];
    if (trim.length < 2) continue;
    const t0 = trim[0], tn = trim[trim.length - 1];
    const l = Math.hypot(tn.x - t0.x, tn.y - t0.y);
    if (l < 1e-9) continue;
    const d = { x: (tn.x - t0.x) / l, y: (tn.y - t0.y) / l };
    const sp = l / (trim.length - 1);
    const stair = rl.stairAreas.find((st) => st.polygon.length >= 6 && pointInPolygon(t0.x, t0.y, st.polygon));
    let nx = -d.y, ny = d.x;
    const off = u(0.45);
    if (stair && !pointInPolygon(t0.x + nx * off, t0.y + ny * off, stair.polygon) && pointInPolygon(t0.x - nx * off, t0.y - ny * off, stair.polygon)) {
      nx = -nx;
      ny = -ny;
    }
    const lt = levelTag(f.levelName);
    const items = [`PG-${lt} IN`, `PRV-${lt} ${f.prv!.setPsi} psi`, `PG-${lt} OUT`, `RV-${lt} ${sizeTag(0.5)}`];
    items.forEach((label, k) => {
      const c = { x: t0.x + nx * off + d.x * sp * k, y: t0.y + ny * off + d.y * sp * k };
      out.push({ kind: 'circle', levelId, layer: 'FP-VALVE', center: c, radius: u(0.07) });
      out.push({ kind: 'text', levelId, layer: 'FP-VALVE', center: { x: c.x + nx * u(0.2 + 0.2 * (k % 2)), y: c.y + ny * u(0.2 + 0.2 * (k % 2)) }, text: label, height: u(0.12) });
    });
  }

  // drain riser in its stair, and the floor control valve test-and-drain lines to it
  const fvs = sr.floorValves.filter((f) => f.levelId === levelId);
  const drainStair = rl.stairAreas.find((s) => s.tag === sr.drainRiser.stairTag);
  if (drainStair && drainStair.polygon.length >= 6 && (anyRiser || fvs.length > 0)) {
    const a = anchor(drainStair);
    const d = { x: a.x, y: a.y - u(0.55) };
    out.push({ kind: 'circle', levelId, layer: 'FP-PIPE-DRAIN', center: d, radius: u(RISER_R_M) });
    out.push({ kind: 'text', levelId, layer: 'FP-PIPE-DRAIN', center: { x: d.x, y: d.y - u(RISER_R_M + TAG_H_M) }, text: `DR ${fractionTag(sr.drainRiser.sizeIn)}`, height: u(TAG_H_M) });
    for (const f of fvs) {
      const hit = fp ? floorSystemFor(p, f.levelName, f.systemName) : null;
      const node = hit?.fv;
      if (!node) continue;
      out.push({ kind: 'line', levelId, layer: 'FP-PIPE-DRAIN', points: [node.x, node.y, d.x, d.y] });
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-PIPE-DRAIN',
        center: { x: (node.x + d.x) / 2, y: (node.y + d.y) / 2 + u(TAG_H_M) },
        text: `T&D ${fractionTag(f.testAndDrainIn)}`,
        height: u(TAG_H_M)
      });
    }
  }
  return out;
}
