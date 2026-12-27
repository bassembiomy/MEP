/**
 * Level-canvas overlay of the system riser (sub-project 4), in drawing units: standpipe risers with their zone tag,
 * hose valves (PRV tags), express risers of the zones above, the roof outlet, the drain riser and the
 * floor control valve test-and-drain lines. Drawn only while `project.generated.riser` is fresh.
 * NFPA 14-2019 §7.3, §7.9, §7.11; NFPA 13-2019 §16.9, §16.10.
 */
import { PLAN_UNIT_M, assemblyOverlay, sizeTag, zoneValveAssembly } from '../floor/zoneAssembly';
import { levelTag } from '../floor/valveTrim';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, Level, OverlayPrimitive, StairArea } from '../project/fireProjectTypes';
import { floorSystemFor, fractionTag } from './systemRiser';

const RISER_R_M = 0.22;
const XR_FIRST_M = 1.05;
const XR_STEP_M = 0.5;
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
  const at = fp && fp.riser.stairId === st.id ? { x: fp.riser.x + POINT_OFFSET_M / mpu, y: fp.riser.y } : centroid(st.polygon);
  return st.pipeShift ? { x: at.x + st.pipeShift.x / mpu, y: at.y + st.pipeShift.y / mpu } : at;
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
    // riser symbol by the stack's end: pipe rising from the bottom level, dropping at the top, through-floor between
    const at = stack.levelIds.indexOf(levelId);
    const block = stack.levelIds.length < 2 || at < 0 ? 'FP-RISER-THRU' : at === 0 ? 'FP-RISER-UP' : at === stack.levelIds.length - 1 ? 'FP-RISER-DN' : 'FP-RISER-THRU';
    out.push({ kind: 'symbol', levelId, layer: 'FP-STANDPIPE', block, center: a, rotationDeg: 0, sizeM: PLAN_UNIT_M, attrs: { TAG: '', SIZE: sizeTag(stack.sizeIn), REMARKS: `STANDPIPE ${stack.tag}` } });
    out.push({
      kind: 'text',
      levelId,
      layer: 'FP-STANDPIPE',
      center: { x: a.x, y: a.y + u(RISER_R_M + TAG_H_M * 1.2) },
      text: `SP ${stack.tag} ${sizeTag(stack.sizeIn)} · ${zone.name}`,
      height: u(TAG_H_M)
    });
    // 2-1/2" hose valve on a nipple at the landing, its outlet facing out of the stair through the nearest wall
    const n = outwardNormal(st.polygon, a);
    const side = { x: n.y, y: -n.x };
    const origin = { x: a.x + u(side.x * 0.5 - n.x * 0.25), y: a.y + u(side.y * 0.5 - n.y * 0.25) };
    const down = { x: a.x - u(n.x * 0.25), y: a.y - u(n.y * 0.25) };
    const port = { x: a.x + u(side.x * 0.25 - n.x * 0.25), y: a.y + u(side.y * 0.25 - n.y * 0.25) };
    out.push({ kind: 'polyline', levelId, layer: 'FP-STANDPIPE', points: [a.x, a.y, down.x, down.y, port.x, port.y] });
    const lt = levelTag(rl.level.name);
    out.push({
      kind: 'symbol',
      levelId,
      layer: 'FP-STANDPIPE',
      block: 'FP-VLV-HOSE25',
      center: origin,
      rotationDeg: (Math.atan2(side.y, side.x) * 180) / Math.PI,
      sizeM: PLAN_UNIT_M,
      attrs: { TAG: `HV-${stack.tag}-${lt}`, SIZE: sizeTag(2.5), REMARKS: '2-1/2 IN HOSE VALVE WITH CAP AND CHAIN' }
    });
    for (const e of mine) {
      if (e.kind === 'roof-outlet') {
        out.push({ kind: 'text', levelId, layer: 'FP-STANDPIPE', center: { x: a.x, y: a.y - u(RISER_R_M + TAG_H_M * 1.2) }, text: 'ROOF OUTLET', height: u(TAG_H_M) });
      }
      if (e.prv) {
        out.push({ kind: 'text', levelId, layer: 'FP-STANDPIPE', center: { x: origin.x, y: origin.y - u(0.45 + TAG_H_M) }, text: `PRV ${e.prv.setPsi}`, height: u(TAG_H_M) });
      }
    }
    // express risers of the zones above, each 0.35 m further from the riser
    higher.forEach((z, k) => {
      const xr = { x: a.x + u(XR_FIRST_M + XR_STEP_M * k), y: a.y };
      out.push({ kind: 'symbol', levelId, layer: 'FP-STANDPIPE', block: 'FP-RISER-THRU', center: xr, rotationDeg: 0, sizeM: PLAN_UNIT_M, dashed: true, attrs: { TAG: '', REMARKS: `EXPRESS RISER ${z.pump.tag}` } });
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

  // PRV on the floor control valve assembly (strategy step 3 only): the indicating control valve first, then gauge, PRV, gauge
  // with a relief valve on a side branch to drain (NFPA 13-2019 §16.11); every position comes from the zone assembly model
  for (const f of sr.floorValves.filter((q) => q.levelId === levelId && q.prv)) {
    const hit = floorSystemFor(p, f.levelName, f.systemName);
    if (!hit) continue;
    out.push(...assemblyOverlay(zoneValveAssembly(p, levelId, hit.sys.systemId)).prv);
  }

  // drain riser in its stair, and the floor control valve test-and-drain lines to it
  const fvs = sr.floorValves.filter((f) => f.levelId === levelId);
  const drainStair = rl.stairAreas.find((s) => s.tag === sr.drainRiser.stairTag);
  if (drainStair && drainStair.polygon.length >= 6 && (anyRiser || fvs.length > 0)) {
    const a = anchor(drainStair);
    const d = { x: a.x, y: a.y - u(0.55) };
    out.push({ kind: 'symbol', levelId, layer: 'FP-PIPE-DRAIN', block: 'FP-RISER-THRU', center: d, rotationDeg: 0, sizeM: PLAN_UNIT_M, attrs: { TAG: '', REMARKS: 'DRAIN RISER' } });
    out.push({ kind: 'text', levelId, layer: 'FP-PIPE-DRAIN', center: { x: d.x, y: d.y - u(RISER_R_M + TAG_H_M) }, text: `DR ${fractionTag(sr.drainRiser.sizeIn)}`, height: u(TAG_H_M) });
    for (const f of fvs) {
      const hit = fp ? floorSystemFor(p, f.levelName, f.systemName) : null;
      if (!hit?.fv) continue;
      // from the test-and-drain marker at the end of the ITD drain run (the floor valve itself when no trim exists)
      const drainAt = assemblyOverlay(zoneValveAssembly(p, levelId, hit.sys.systemId)).drainAt;
      const from = drainAt ? { x: drainAt[0], y: drainAt[1] } : { x: hit.fv.x, y: hit.fv.y };
      out.push({ kind: 'line', levelId, layer: 'FP-PIPE-DRAIN', points: [from.x, from.y, d.x, d.y] });
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-PIPE-DRAIN',
        center: { x: (from.x + d.x) / 2, y: (from.y + d.y) / 2 + u(TAG_H_M) },
        text: `T&D ${fractionTag(f.testAndDrainIn)}`,
        height: u(TAG_H_M)
      });
    }
  }
  return out;
}

/** Unit vector out of a stair through the polygon edge nearest to a point. */
function outwardNormal(poly: number[], pt: { x: number; y: number }): { x: number; y: number } {
  const c = centroid(poly);
  const n = poly.length / 2;
  let best = { d: Infinity, x: 0, y: 1 };
  for (let i = 0; i < n; i++) {
    const ax = poly[2 * i], ay = poly[2 * i + 1];
    const bx = poly[2 * ((i + 1) % n)], by = poly[2 * ((i + 1) % n) + 1];
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((pt.x - ax) * dx + (pt.y - ay) * dy) / L2));
    const d = Math.hypot(pt.x - (ax + t * dx), pt.y - (ay + t * dy));
    if (d < best.d) {
      const L = Math.sqrt(L2);
      let nx = -dy / L, ny = dx / L;
      if ((ax - c.x) * nx + (ay - c.y) * ny < 0) { nx = -nx; ny = -ny; }
      best = { d, x: nx, y: ny };
    }
  }
  return { x: best.x, y: best.y };
}
