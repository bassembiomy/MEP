/**
 * Floor-finished generation (sub-project 3): riser → one network per sprinkler system → remote area → auto-sized calc.
 * NFPA 13-2019 §28.2 (hydraulic calculation), §19.3.3 (density / area), §28.5 (pipe schedule).
 */
import type { DesignCheck } from '../fpTypes';
import { FireProjectError, resolveLevel } from '../project/fireProjectModel';
import type { FireProject, FloorFinishedHook, Id } from '../project/fireProjectTypes';
import { buildFloorNetwork } from './floorNetwork';
import { autoSize } from './floorHydraulics';
import type { FloorPiping, FloorSystemPiping, HazardDesignMap } from './floorTypes';
import { autoRiserPoint } from './riserPlacement';
import { headRulesFor } from './sprinklerLayout';

const FV_OFFSET_M = 0.4;

function centroid(poly: number[]): { x: number; y: number } {
  const n = poly.length / 2;
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    x += poly[2 * i];
    y += poly[2 * i + 1];
  }
  return { x: x / n, y: y / n };
}

/** Floor piping of an owner level. */
export function generateFloorPiping(p: FireProject, levelId: Id): FloorPiping {
  const rl = resolveLevel(p, levelId);
  const riser = autoRiserPoint(p, levelId);
  if (!riser) throw new FireProjectError('Floor piping needs a stair for the riser: no stair on this level.');
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const stair = rl.stairAreas.find((s) => s.id === riser.stairId);
  let dx = 1;
  let dy = 0;
  if (stair) {
    const c = centroid(stair.polygon);
    const d = Math.hypot(c.x - riser.x, c.y - riser.y);
    if (d > 1e-9) {
      dx = (c.x - riser.x) / d;
      dy = (c.y - riser.y) / d;
    }
  }
  const targetPsi = p.settings.floorValveTargetPsi ?? 60;
  const systems: FloorSystemPiping[] = [];
  let i = 0;
  for (const sys of rl.systems) {
    if (sys.kind !== 'sprinkler') continue;
    const rooms = rl.rooms.filter((r) => r.systemId === sys.id && r.protection === 'sprinkler' && r.sprinklers.length > 0);
    if (rooms.length === 0) continue;
    const off = (i * FV_OFFSET_M) / mpu;
    i++;
    const fvRiser = { ...riser, x: riser.x + dx * off, y: riser.y + dy * off };
    const net = buildFloorNetwork(p, levelId, sys.id, fvRiser);

    const design: HazardDesignMap = {};
    for (const room of rooms) {
      const rules = headRulesFor(room, sys.systemType, p.settings);
      const e = design[room.hazard];
      design[room.hazard] = {
        densityGpmFt2: Math.max(e?.densityGpmFt2 ?? 0, rules.densityGpmFt2),
        areaFt2: Math.max(e?.areaFt2 ?? 0, rules.designAreaFt2)
      };
    }

    const sized = autoSize(net, design, targetPsi);
    const calc = sized.calc;
    const checks: DesignCheck[] = [];
    const upN = calc.upsized.length;
    const fvDetail = `${calc.flowAtFvGpm.toFixed(0)} gpm @ ${calc.pressureAtFvPsi.toFixed(1)} psi at the floor valve`;
    checks.push({
      id: 'floor-hydraulics',
      title: 'Floor sprinkler demand at the floor valve',
      reference: 'NFPA 13-2019 §28.2 (hydraulic calculation) / §19.3.3 (density/area)',
      status: calc.passes ? 'pass' : 'fail',
      detail: calc.passes
        ? `${fvDetail} ≤ target ${targetPsi} psi; ${upN} segments upsized`
        : `${fvDetail} exceeds the target ${targetPsi} psi by ${(calc.pressureAtFvPsi - targetPsi).toFixed(1)} psi (shortfall) with the critical path at 6"`
    });
    const over = sized.network.branchLines.filter((b) => b.headNodeIds.length > 8);
    if (over.length > 0) {
      checks.push({
        id: 'branch-over-8',
        title: 'Branch lines with more than 8 heads',
        reference: 'NFPA 13-2019 §28.5 (pipe schedule limit; hydraulic calculation governs)',
        status: 'warn',
        detail: `${over.length} branch line(s) have more than 8 heads; the hydraulic calculation governs their sizes.`
      });
    }
    systems.push({ ...sized.network, remoteArea: sized.area, calc, checks });
  }
  return { version: 1, riser, systems };
}

export const floorFinishedHook: FloorFinishedHook = (p, levelId) => ({
  ...p,
  levels: p.levels.map((l) => (l.id === levelId ? { ...l, generated: { ...l.generated, floorPiping: generateFloorPiping(p, levelId), stale: false } } : l))
});
