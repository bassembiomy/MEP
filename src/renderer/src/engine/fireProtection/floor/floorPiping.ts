/**
 * Floor-finished generation (sub-project 3): riser → one network per sprinkler system → remote area → auto-sized calc.
 * NFPA 13-2019 §28.2 (hydraulic calculation), §19.3.3 (density / area), §28.5 (pipe schedule).
 */
import type { DesignCheck } from '../fpTypes';
import { FireProjectError, resolveLevel } from '../project/fireProjectModel';
import type { FireProject, FloorFinishedHook, Id } from '../project/fireProjectTypes';
import { createRouter } from '../routing/orthoRouter';
import { buildFloorNetwork } from './floorNetwork';
import { autoSize } from './floorHydraulics';
import type { FloorCalcResult, FloorNetwork, FloorPiping, FloorSystemPiping, HazardDesignMap, RemoteArea } from './floorTypes';
import { FLOOR_PIPING_VERSION } from './floorTypes';
import { autoRiserPoint } from './riserPlacement';
import { headRulesFor } from './sprinklerLayout';
import { assemblyLossPsi, buildFloorAssembly, pathLengthMm, trimComponents } from './zoneAssembly';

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

/** Result for a floor whose heads the router could not connect at all: nothing to calculate. */
function emptySized(net: FloorNetwork, targetPsi: number): { network: FloorNetwork; area: RemoteArea; calc: FloorCalcResult } {
  return {
    network: net,
    area: { hazard: 'light', headIds: [], polygon: [], areaFt2: 0, densityGpmFt2: 0, coverageFt2: 0 },
    calc: {
      hazard: 'light',
      densityGpmFt2: 0,
      designAreaFt2: 0,
      flowingHeads: 0,
      flowAtFvGpm: 0,
      pressureAtFvPsi: 0,
      remoteHeadPressurePsi: 0,
      minHeadFlowGpm: 0,
      targetPsi,
      passes: false,
      assemblyLossPsi: 0,
      upsized: [],
      rows: []
    }
  };
}

const OBSTACLE_REFERENCES: Record<string, string> = {
  stair: 'NFPA 14 §7.3.2 / IBC 1023.5 (exit stair kept clear)',
  electrical: 'NFPA 70 §110.26(E) (dedicated electrical space: entered only by its own sprinkler piping)',
  lift: 'ASME A17.1 §2.8.1 (hoistway)',
  shaft: 'shaft / void',
  layer: 'obstacle layers',
  'no-go': 'no-go areas',
  'agent-room': 'gas-protected and IT rooms (soft, cost × 4)'
};

/** Checks of the router's report: floor-route, floor-obstacles and the warning for rooms inside a hard obstacle. */
function routingChecks(net: FloorNetwork): DesignCheck[] {
  const r = net.routing;
  if (!r) return [];
  const out: DesignCheck[] = [];
  const connected = net.nodes.filter((n) => n.kind === 'head').length;
  const lost = r.unreached.reduce((a, u) => a + u.heads, 0);
  if (lost === 0) {
    out.push({
      id: 'floor-route',
      title: 'Floor piping routed to every sprinkler head',
      reference: 'NFPA 13-2019 §28.5 (tree system: branch lines on cross mains fed from the floor valve)',
      status: 'pass',
      detail: `All ${connected} heads are connected: ${r.routeLengthM.toFixed(0)} m of pipe, ${r.mainLengthM.toFixed(0)} m of feed and cross main with ${(100 * r.corridorShare).toFixed(0)} % inside corridors.`
    });
  } else {
    out.push({
      id: 'floor-route',
      title: 'Floor piping routed to every sprinkler head',
      reference: 'NFPA 13-2019 §28.5 (tree system: branch lines on cross mains fed from the floor valve)',
      status: 'fail',
      detail: `${lost} of ${connected + lost} heads cannot be reached: ${r.unreached.map((u) => `${u.roomName} (${u.heads} heads)`).join(', ')}. Open a path or remove the no-go area.`
    });
  }
  const kinds = Object.entries(r.obstacleKinds);
  const refs = kinds.map(([k]) => OBSTACLE_REFERENCES[k] ?? k);
  out.push({
    id: 'floor-obstacles',
    title: 'No pipe crosses a hard obstacle',
    reference: kinds.length > 0 ? refs.join('; ') : 'NFPA 70 §110.26(E); ASME A17.1 §2.8.1',
    status: r.violations === 0 ? 'pass' : 'fail',
    detail:
      r.violations === 0
        ? kinds.length > 0
          ? `Routed around ${kinds.map(([k, n]) => `${k} × ${n}`).join(', ')}; electrical rooms are entered only by their own sprinkler piping (NFPA 70 §110.26(E)).`
          : 'No obstacles on this level.'
        : `${r.violations} pipe run(s) still cross a hard obstacle.`
  });
  if (r.excluded.length > 0) {
    out.push({
      id: 'floor-obstacle-rooms',
      title: 'Sprinklered rooms inside a hard obstacle are not on the floor tree',
      reference: 'NFPA 70 §110.26(E); ASME A17.1 §2.8.1',
      status: 'warn',
      detail: `${r.excluded.map((e) => `${e.roomName} (${e.kind}, ${e.heads} heads)`).join(', ')}: the floor tree does not enter these rooms; feed their heads from a dedicated line.`
    });
  }
  return out;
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
  const router = createRouter(p, levelId);
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const systems: FloorSystemPiping[] = [];
  let i = 0;
  for (const sys of rl.systems) {
    if (sys.kind !== 'sprinkler') continue;
    const rooms = rl.rooms.filter((r) => r.systemId === sys.id && r.protection === 'sprinkler' && r.sprinklers.length > 0);
    if (rooms.length === 0) continue;
    const off = (i * FV_OFFSET_M) / mpu;
    i++;
    const fvRiser = { ...riser, x: riser.x + dx * off, y: riser.y + dy * off };
    const net = buildFloorNetwork(p, levelId, sys.id, fvRiser, router);

    const design: HazardDesignMap = {};
    for (const room of rooms) {
      const rules = headRulesFor(room, sys.systemType, p.settings);
      const e = design[room.hazard];
      design[room.hazard] = {
        densityGpmFt2: Math.max(e?.densityGpmFt2 ?? 0, rules.densityGpmFt2),
        areaFt2: Math.max(e?.areaFt2 ?? 0, rules.designAreaFt2)
      };
    }

    // The zone control valve assembly (gate valve, check valve, path pipe) sits between the riser and the floor piping: its
    // friction loss is part of the pressure the floor needs at the riser connection (NFPA 13-2019 §28.2).
    const stairPoly = stair?.polygon ?? null;
    const assemblyFor = (s: { network: FloorNetwork; calc: FloorCalcResult }): { built: ReturnType<typeof buildFloorAssembly>; lossPsi: number } => {
      const built = buildFloorAssembly(s.network, owner.name, stairPoly, null);
      const fv = s.network.nodes.find((n) => n.kind === 'fcva');
      const feed = fv ? s.network.segments.filter((g) => g.to === fv.id && g.role !== 'drop').sort((a, b) => b.nominalIn - a.nominalIn)[0] : undefined;
      if (!built || s.calc.flowAtFvGpm <= 0) return { built, lossPsi: 0 };
      const lossPsi = assemblyLossPsi({
        pathLengthMm: pathLengthMm(built.path, s.network.metresPerUnit ?? 1) + pathLengthMm(built.connector, s.network.metresPerUnit ?? 1),
        feedIn: built.feedIn,
        schedule: feed?.schedule ?? 'sch40',
        c: feed?.c ?? 120,
        flowGpm: s.calc.flowAtFvGpm
      });
      return { built, lossPsi };
    };
    let sized = net.branchLines.length > 0 ? autoSize(net, design, targetPsi) : emptySized(net, targetPsi);
    let asm = assemblyFor(sized);
    if (net.branchLines.length > 0 && sized.calc.passes && sized.calc.pressureAtFvPsi + asm.lossPsi > targetPsi + 1e-9) {
      const again = autoSize(net, design, targetPsi - asm.lossPsi);
      const asm2 = assemblyFor(again);
      if (again.calc.pressureAtFvPsi + asm2.lossPsi <= targetPsi + 1e-9) {
        sized = again;
        asm = asm2;
      }
    }
    const calc = sized.calc;
    calc.targetPsi = targetPsi;
    calc.assemblyLossPsi = asm.lossPsi;
    calc.pressureAtFvPsi += asm.lossPsi;
    calc.passes = net.branchLines.length > 0 && calc.pressureAtFvPsi <= targetPsi + 1e-9;
    const checks: DesignCheck[] = [];
    const upN = calc.upsized.length;
    const fvDetail = `${calc.flowAtFvGpm.toFixed(0)} gpm @ ${calc.pressureAtFvPsi.toFixed(1)} psi at the floor valve (incl. ${calc.assemblyLossPsi.toFixed(1)} psi in the control valve assembly)`;
    if (net.branchLines.length > 0) {
      checks.push({
        id: 'floor-hydraulics',
        title: 'Floor sprinkler demand at the floor valve',
        reference: 'NFPA 13-2019 §28.2 (hydraulic calculation) / §19.3.3 (density/area)',
        status: calc.passes ? 'pass' : 'fail',
        detail: calc.passes
          ? `${fvDetail} ≤ target ${targetPsi} psi; ${upN} segments upsized`
          : `${fvDetail} exceeds the target ${targetPsi} psi by ${(calc.pressureAtFvPsi - targetPsi).toFixed(1)} psi (shortfall) with the critical path at 6"`
      });
    } else {
      checks.push({
        id: 'floor-hydraulics',
        title: 'Floor sprinkler demand at the floor valve',
        reference: 'NFPA 13-2019 §28.2 (hydraulic calculation) / §19.3.3 (density/area)',
        status: 'fail',
        detail: 'No sprinkler head is connected to the floor valve, so the floor cannot be calculated.'
      });
    }
    checks.push(...routingChecks(sized.network));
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
    systems.push({ ...sized.network, remoteArea: sized.area, calc, checks, trim: asm.built ? trimComponents(asm.built.items) : [] });
  }
  return { version: FLOOR_PIPING_VERSION, riser, systems };
}

export const floorFinishedHook: FloorFinishedHook = (p, levelId) => ({
  ...p,
  levels: p.levels.map((l) => (l.id === levelId ? { ...l, generated: { ...l.generated, floorPiping: generateFloorPiping(p, levelId), stale: false } } : l))
});
