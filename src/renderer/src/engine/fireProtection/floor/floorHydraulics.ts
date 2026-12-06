/**
 * Node-by-node floor calculation with junction balancing, governing remote area and auto-sizing.
 * NFPA 13-2019 §28.2 (hydraulic calculation, Hazen-Williams §28.2.2.1, balancing §28.2.4.2),
 * §19.3.3 (density / area), §8.3.2 / §28.2.4.8 (7 psi minimum head pressure from the listed minimum).
 * Pure: autoSize works on a deep copy and never mutates its input.
 */
import type { HydraulicNodeRow } from '../fpTypes';
import { calculatePipeSegment } from '../hydraulics';
import { pathLengthsToFvM, remoteAreaCandidates } from './remoteArea';
import type { FloorCalcResult, FloorNetwork, HazardDesignMap, PipeNode, PipeSegment, RemoteArea } from './floorTypes';

const FT = 3.28084;
const MIN_HEAD_PSI = 7;
const SIZE_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6];

type AreaLike = Pick<RemoteArea, 'hazard' | 'headIds' | 'densityGpmFt2' | 'areaFt2'>;

interface NodeResult {
  q: number;
  p: number;
  /** Flow discharged by this node itself (flowing head), gpm. */
  own: number;
}

export function calculateFloor(net: FloorNetwork, area: AreaLike, targetPsi: number): FloorCalcResult {
  const nodes = new Map<string, PipeNode>(net.nodes.map((n) => [n.id, n]));
  const children = new Map<string, PipeSegment[]>();
  for (const s of net.segments) {
    const l = children.get(s.to);
    if (l) l.push(s);
    else children.set(s.to, [s]);
  }
  const flowing = new Set(area.headIds);
  const rows: HydraulicNodeRow[] = [];
  const pminOf = (n: PipeNode): number => {
    if (!flowing.has(n.id) || n.kind !== 'head') return 0;
    return Math.max(MIN_HEAD_PSI, Math.pow((area.densityGpmFt2 * (n.coverageFt2 ?? 0)) / (n.k ?? 5.6), 2));
  };

  const solve = (id: string): NodeResult => {
    const node = nodes.get(id)!;
    const pmin = pminOf(node);
    const kids: { seg: PipeSegment; q: number; pi: number; rowIdx: number }[] = [];
    for (const seg of children.get(id) ?? []) {
      const child = nodes.get(seg.from)!;
      const c = solve(seg.from);
      if (!(c.q > 0)) continue;
      const row = calculatePipeSegment({
        fromNode: child.label,
        toNode: node.label,
        description: seg.role,
        flowAddedGpm: child.kind === 'head' ? c.own : 0,
        kFactor: child.kind === 'head' ? child.k : undefined,
        totalFlowGpm: c.q,
        startPressurePsi: c.p,
        run: {
          pipe: { nominalIn: seg.nominalIn, schedule: seg.schedule, c: seg.c },
          lengthFt: seg.lengthM * FT,
          elevationRiseFt: (child.elevM - node.elevM) * FT,
          fittings: seg.fittings
        }
      });
      rows.push(row);
      kids.push({ seg, q: c.q, pi: row.ptEndPsi, rowIdx: rows.length - 1 });
    }
    if (kids.length === 0 && pmin === 0) return { q: 0, p: 0, own: 0 };
    const p = Math.max(pmin, ...kids.map((k) => k.pi));
    let q = 0;
    for (const k of kids) {
      if (k.pi < p - 1e-12) {
        const scaled = k.q * Math.sqrt(p / k.pi);
        q += scaled;
        rows[k.rowIdx].description += ` (balanced to ${scaled.toFixed(1)} gpm at ${p.toFixed(1)} psi)`;
      } else q += k.q;
    }
    const own = flowing.has(id) && node.kind === 'head' ? (node.k ?? 5.6) * Math.sqrt(p) : 0;
    return { q: q + own, p, own };
  };

  const fv = net.nodes.find((n) => n.kind === 'fcva')!;
  const root = solve(fv.id);

  const pathM = pathLengthsToFvM(net);
  let remote: PipeNode | undefined;
  for (const id of area.headIds) {
    const n = nodes.get(id);
    if (!n) continue;
    if (!remote || (pathM.get(id) ?? 0) > (pathM.get(remote.id) ?? 0)) remote = n;
  }
  const remoteP = remote ? pminOf(remote) : 0;
  return {
    hazard: area.hazard,
    densityGpmFt2: area.densityGpmFt2,
    designAreaFt2: area.areaFt2,
    flowingHeads: area.headIds.filter((id) => nodes.get(id)?.kind === 'head').length,
    flowAtFvGpm: root.q,
    pressureAtFvPsi: root.p,
    remoteHeadPressurePsi: remoteP,
    minHeadFlowGpm: remote ? area.densityGpmFt2 * (remote.coverageFt2 ?? 0) : 0,
    targetPsi,
    passes: root.p <= targetPsi + 1e-9,
    assemblyLossPsi: 0,
    upsized: [],
    rows
  };
}

export function governingArea(net: FloorNetwork, design: HazardDesignMap, targetPsi: number): { area: RemoteArea; calc: FloorCalcResult } {
  let best: { area: RemoteArea; calc: FloorCalcResult } | undefined;
  for (const area of remoteAreaCandidates(net, design)) {
    const calc = calculateFloor(net, area, targetPsi);
    if (
      !best ||
      calc.pressureAtFvPsi > best.calc.pressureAtFvPsi ||
      (calc.pressureAtFvPsi === best.calc.pressureAtFvPsi && calc.flowAtFvGpm > best.calc.flowAtFvGpm)
    )
      best = { area, calc };
  }
  if (!best) throw new Error('governingArea: the network has no remote-area candidates');
  return best;
}

export function autoSize(
  net: FloorNetwork,
  design: HazardDesignMap,
  targetPsi: number
): { network: FloorNetwork; area: RemoteArea; calc: FloorCalcResult } {
  const network: FloorNetwork = JSON.parse(JSON.stringify(net));
  const nodes = new Map(network.nodes.map((n) => [n.id, n]));
  const out = new Map(network.segments.map((s) => [s.from, s]));
  const log: { segmentId: string; fromIn: number; toIn: number }[] = [];

  let g = governingArea(network, design, targetPsi);
  for (let iter = 0; iter < 500 && !g.calc.passes; iter++) {
    // critical path: hydraulically most remote flowing head → FV
    const pathM = pathLengthsToFvM(network);
    const remoteId = g.area.headIds.reduce((a, b) => ((pathM.get(b) ?? 0) > (pathM.get(a) ?? 0) ? b : a));
    const rowOf = new Map(g.calc.rows.map((r) => [`${r.fromNode}>${r.toNode}`, r]));
    const pickOn = (path: PipeSegment[]) => {
      let best: { seg: PipeSegment; idx: number; pf: number } | undefined;
      path.forEach((seg, idx) => {
        if (seg.role === 'drop' || seg.nominalIn >= 6) return;
        const pf = rowOf.get(`${nodes.get(seg.from)!.label}>${nodes.get(seg.to)!.label}`)?.pfPerFt ?? 0;
        if (!best || pf > best.pf) best = { seg, idx, pf };
      });
      return best;
    };
    // critical path: hydraulically most remote flowing head (longest run) → FV
    const path: PipeSegment[] = [];
    for (let s = out.get(remoteId); s; s = out.get(s.to)) path.push(s);
    let pick = pickOn(path);
    if (!pick) {
      // fallback once that path is exhausted: follow the pressure-governing child from FV back to the remote side
      const byTo = new Map<string, HydraulicNodeRow[]>();
      for (const r of g.calc.rows) byTo.set(r.toNode, [...(byTo.get(r.toNode) ?? []), r]);
      const segByLabel = new Map(network.segments.map((sg) => [`${nodes.get(sg.from)!.label}>${nodes.get(sg.to)!.label}`, sg]));
      const rev: PipeSegment[] = [];
      let at = network.nodes.find((n) => n.kind === 'fcva')!.label;
      for (;;) {
        const rs = byTo.get(at);
        if (!rs || rs.length === 0) break;
        const r = rs.reduce((x, y) => (y.ptEndPsi > x.ptEndPsi ? y : x));
        rev.push(segByLabel.get(`${r.fromNode}>${r.toNode}`)!);
        at = r.fromNode;
      }
      pick = pickOn(rev.reverse());
      if (pick) path.splice(0, path.length, ...rev);
    }
    if (!pick) break;
    const next = SIZE_STEPS.find((s) => s > pick!.seg.nominalIn)!;
    log.push({ segmentId: pick.seg.id, fromIn: pick.seg.nominalIn, toIn: next });
    pick.seg.nominalIn = next;
    // monotone toward FV
    for (let i = pick.idx + 1; i < path.length; i++) {
      if (path[i].nominalIn < next) {
        log.push({ segmentId: path[i].id, fromIn: path[i].nominalIn, toIn: next });
        path[i].nominalIn = next;
      }
    }
    g = governingArea(network, design, targetPsi);
  }

  // merge repeated upsizes of one segment into a single entry
  const merged = new Map<string, { segmentId: string; fromIn: number; toIn: number }>();
  for (const u of log) {
    const m = merged.get(u.segmentId);
    if (m) m.toIn = u.toIn;
    else merged.set(u.segmentId, { ...u });
  }
  g.calc.upsized = [...merged.values()];
  return { network, area: g.area, calc: g.calc };
}
