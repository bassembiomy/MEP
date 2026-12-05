/**
 * Acceptance tests — sub-project 3, Section 3: node-by-node floor calc, balancing, remote area, upsizing.
 * Run: npx tsx <file>
 */
import { calculateFloor, governingArea, autoSize } from '../fireProtection/floor/floorHydraulics';
import { remoteAreaCandidates } from '../fireProtection/floor/remoteArea';
import { buildFloorNetwork } from '../fireProtection/floor/floorNetwork';
import { autoRiserPoint } from '../fireProtection/floor/riserPlacement';
import { internalDiameterIn } from '../fireProtection/standards/pipeData';
import type { FloorNetwork, HazardDesignMap, PipeNode, PipeSegment } from '../fireProtection/floor/floorTypes';
import { assert, buildFixture } from './fireProjectFixture';

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const FT = 3.28084;
/** Independent Hazen-Williams, psi/ft (NFPA 13 §28.2.2.1). */
const hw = (q: number, nominal: number, c = 120) => (4.52 * Math.pow(q, 1.85)) / (Math.pow(c, 1.85) * Math.pow(internalDiameterIn(nominal, 'sch40'), 4.87));

const head = (id: string, elevM = 3, cov = 130, k = 5.6): PipeNode => ({ id, label: id, kind: 'head', x: 0, y: 0, elevM, roomId: 'R', k, hazard: 'light', coverageFt2: cov });
const node = (id: string, kind: PipeNode['kind'], elevM = 3): PipeNode => ({ id, label: id, kind, x: 0, y: 0, elevM });
const seg = (id: string, from: string, to: string, lengthM: number, nominalIn = 1): PipeSegment => ({ id, from, to, role: 'branch', lengthM, nominalIn, schedule: 'sch40', c: 120, fittings: {} });
const net = (nodes: PipeNode[], segments: PipeSegment[]): FloorNetwork => ({ systemId: 'S', mainRoute: [], nodes, segments, branchLines: [] });
const area = (headIds: string[], densityGpmFt2 = 0.1) => ({ hazard: 'light' as const, headIds, densityGpmFt2, areaFt2: 1500 });

// 1. Two heads in line, 1", no fittings: remote head at 7 psi (13 gpm needed → 5.39 psi < 7)
{
  const n = net([head('H1'), head('H2'), node('FV', 'fcva', 2.7)], [seg('s1', 'H1', 'H2', 3.66), seg('s2', 'H2', 'FV', 2.0)]);
  const r = calculateFloor(n, area(['H1', 'H2']), 60);
  const q1 = 5.6 * Math.sqrt(7);
  const p2 = 7 + hw(q1, 1) * 3.66 * FT;
  const q2 = 5.6 * Math.sqrt(p2);
  const pfv = p2 + hw(q1 + q2, 1) * 2.0 * FT + 0.433 * 0.3 * FT; // FV 0.3 m below the heads
  assert(near(r.remoteHeadPressurePsi, 7, 1e-9) && near(r.minHeadFlowGpm, 13, 1e-9), 'remote head 7 psi, minimum flow 0.1 × 130 = 13 gpm');
  assert(near(r.flowAtFvGpm, q1 + q2, 0.01), `flow at FV ${(q1 + q2).toFixed(2)}, got ${r.flowAtFvGpm.toFixed(2)}`);
  assert(near(r.pressureAtFvPsi, pfv, 0.01), `pressure at FV ${pfv.toFixed(2)}, got ${r.pressureAtFvPsi.toFixed(2)}`);
  assert(r.flowingHeads === 2 && r.passes && r.targetPsi === 60 && r.upsized.length === 0, 'passes the 60 psi target');
  assert(r.rows.length === 2 && r.rows[0].fromNode === 'H1' && r.rows[1].toNode === 'FV', 'rows from the remote head to FV');
  assert(near(r.rows[1].pePsi, 0.433 * 0.3 * FT, 0.001), 'elevation row term');
  console.log(`✓ two-head branch (${r.pressureAtFvPsi.toFixed(2)} psi @ ${r.flowAtFvGpm.toFixed(1)} gpm)`);
}

// 2. Junction balancing: short side A (1 m) scaled up to the long side B (4 m) pressure at the tee
const tee = () =>
  net(
    [head('HA'), head('HB'), node('T', 'junction'), node('FV', 'fcva')],
    [seg('a', 'HA', 'T', 1.0), seg('b', 'HB', 'T', 4.0), seg('t', 'T', 'FV', 2.0, 1.5)]
  );
{
  const r = calculateFloor(tee(), area(['HA', 'HB']), 60);
  const q = 5.6 * Math.sqrt(7);
  const pa = 7 + hw(q, 1) * 1.0 * FT;
  const pb = 7 + hw(q, 1) * 4.0 * FT;
  const qa = q * Math.sqrt(pb / pa);
  const pfv = pb + hw(q + qa, 1.5) * 2.0 * FT;
  assert(near(r.flowAtFvGpm, q + qa, 0.01), `balanced flow ${(q + qa).toFixed(3)}, got ${r.flowAtFvGpm.toFixed(3)}`);
  assert(near(r.pressureAtFvPsi, pfv, 0.01), `pressure at FV ${pfv.toFixed(3)}, got ${r.pressureAtFvPsi.toFixed(3)}`);
  // only HB flowing → the A pipe carries nothing and has no row
  const one = calculateFloor(tee(), area(['HB']), 60);
  assert(near(one.flowAtFvGpm, q, 0.01) && one.rows.every((x) => x.fromNode !== 'HA'), 'non-flowing head adds no flow and no row');
  console.log('✓ junction balancing');
}

// 3. Minimum flow by coverage: 200 ft² at 0.15 gpm/ft² → 30 gpm → P = (30 / 5.6)² = 28.70 psi
{
  const n = net([head('H', 3, 200), node('FV', 'fcva')], [seg('s', 'H', 'FV', 1.0)]);
  const r = calculateFloor(n, area(['H'], 0.15), 60);
  assert(near(r.remoteHeadPressurePsi, (30 / 5.6) ** 2, 1e-6) && near(r.minHeadFlowGpm, 30, 1e-9), 'pressure set by the minimum flow');
  console.log('✓ minimum flow by coverage');
}

// 4. Remote area, governing area and upsizing on the fixture Ground Floor network
{
  const { project, ids } = buildFixture();
  const gf = project.levels.find((l) => l.id === ids.gf)!;
  const sys = gf.systems.find((s) => s.kind === 'sprinkler')!;
  const n = buildFloorNetwork(project, ids.gf, sys.id, autoRiserPoint(project, ids.gf)!);
  const design: HazardDesignMap = { light: { densityGpmFt2: 0.1, areaFt2: 1500 }, 'ordinary-1': { densityGpmFt2: 0.15, areaFt2: 1500 }, 'ordinary-2': { densityGpmFt2: 0.2, areaFt2: 1500 } };

  const cands = remoteAreaCandidates(n, design);
  const light = cands.filter((c) => c.hazard === 'light');
  // The electrical room (OH1) is a hard routing obstacle (NFPA 70 §110.26(E)): the floor tree does not pipe it, so it has no candidate.
  assert(light.length > 0 && !cands.some((c) => c.hazard === 'ordinary-1') && cands.some((c) => c.hazard === 'ordinary-2'), 'candidates per hazard group');
  // light: N = ⌈1500 / 184.5⌉ = 9 heads; OH2 storage has only 6 heads → all of them
  assert(light.every((c) => c.headIds.length === 9 && c.densityGpmFt2 === 0.1), 'light candidates hold 9 heads');
  assert(cands.filter((c) => c.hazard === 'ordinary-2').every((c) => c.headIds.length === 6), 'OH2 group smaller than N → all its heads');
  const heads = new Map(n.nodes.map((x) => [x.id, x]));
  assert(cands.every((c) => c.headIds.every((h) => heads.get(h)?.hazard === c.hazard)), 'a candidate holds heads of its own hazard only');
  // the farthest light head from FV (office west edge) is in at least one candidate
  const fv = n.nodes.find((x) => x.kind === 'fcva')!;
  const far = [...heads.values()].filter((h) => h.hazard === 'light').sort((a, b) => Math.hypot(b.x - fv.x, b.y - fv.y) - Math.hypot(a.x - fv.x, a.y - fv.y))[0];
  assert(light.some((c) => c.headIds.includes(far.id)), 'the most remote light head is in a candidate');

  const g = governingArea(n, design, 60);
  const maxP = Math.max(...cands.map((c) => calculateFloor(n, c, 60).pressureAtFvPsi));
  assert(near(g.calc.pressureAtFvPsi, maxP, 1e-9), 'governing area = highest pressure at FV over all candidates');
  assert(g.area.polygon.length >= 6, 'remote area polygon');

  const p0 = g.calc.pressureAtFvPsi;
  assert(p0 > 12, `pipe-schedule demand ${p0.toFixed(1)} psi leaves room to upsize`);
  const before = n.segments.map((x) => x.nominalIn);
  const s = autoSize(n, design, p0 - 2);
  assert(s.calc.passes && s.calc.pressureAtFvPsi <= p0 - 2 + 1e-9 && s.calc.upsized.length >= 1, `upsized to meet ${(p0 - 2).toFixed(1)} psi`);
  const outSeg = new Map(s.network.segments.map((x) => [x.from, x]));
  assert(s.network.segments.every((x) => !outSeg.get(x.to) || outSeg.get(x.to)!.nominalIn >= x.nominalIn), 'sizes never decrease toward FV');
  assert(s.calc.upsized.every((u) => u.toIn > u.fromIn && u.toIn !== 3.5), 'each upsize is a larger size, skipping 3½"');
  assert(n.segments.every((x, i) => x.nominalIn === before[i]), 'input network not mutated');

  const bad = autoSize(n, design, 5);
  assert(!bad.calc.passes && bad.calc.pressureAtFvPsi > 5, 'an impossible 5 psi target fails');
  console.log(`✓ remote area / governing / autoSize (pipe schedule ${p0.toFixed(1)} psi → ${s.calc.pressureAtFvPsi.toFixed(1)} psi)`);
}

console.log('\nAll floor hydraulics tests passed.');
