/**
 * Acceptance tests — sub-project 3, Section 2: tree network on a spine (sizes from the pipe schedule).
 * Run: npx tsx <file>
 */
import { buildFloorNetwork } from '../fireProtection/floor/floorNetwork';
import { autoRiserPoint } from '../fireProtection/floor/riserPlacement';
import { createFireProject, addLevel, setDrawing, addRoom, addStairArea, addSystem, updateRoom } from '../fireProtection/project/fireProjectModel';
import type { FloorNetwork } from '../fireProtection/floor/floorTypes';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import { assert, buildFixture, mmDrawing, rect, text, wall } from './fireProjectFixture';

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/** Tree rooted at FV: one outgoing segment per non-FV node, every node reaches FV, no cycles. */
function assertTree(net: FloorNetwork, label: string): void {
  const fv = net.nodes.filter((n) => n.kind === 'fcva');
  assert(fv.length === 1, `${label}: one FV node`);
  assert(net.segments.length === net.nodes.length - 1, `${label}: segments = nodes − 1`);
  const out = new Map<Id, string>();
  for (const s of net.segments) {
    assert(!out.has(s.from), `${label}: node ${s.from} has one downstream segment`);
    out.set(s.from, s.to);
  }
  assert(!out.has(fv[0].id), `${label}: FV has no downstream segment`);
  for (const n of net.nodes) {
    let cur: Id = n.id;
    for (let i = 0; i <= net.nodes.length && cur !== fv[0].id; i++) cur = out.get(cur) as Id;
    assert(cur === fv[0].id, `${label}: node ${n.label} reaches FV`);
  }
  const ids = new Set(net.nodes.map((n) => n.id));
  assert(net.segments.every((s) => ids.has(s.from) && ids.has(s.to)), `${label}: segment ends exist`);
}
/** Sizes never decrease toward FV. */
function assertMonotone(net: FloorNetwork, label: string): void {
  const outSeg = new Map(net.segments.map((s) => [s.from, s]));
  for (const s of net.segments) {
    const next = outSeg.get(s.to);
    if (next) assert(next.nominalIn >= s.nominalIn - 1e-9, `${label}: ${s.id} ${s.nominalIn}" → ${next.id} ${next.nominalIn}"`);
  }
}
const pos = (net: FloorNetwork, id: Id) => net.nodes.find((n) => n.id === id)!;

// 1. Fixture Ground Floor: office 30 × 20 (light), elec 5 × 10 (OH1), storage 5 × 10 (OH2), one wet system
{
  const { project, ids } = buildFixture();
  const gf = project.levels.find((l) => l.id === ids.gf)!;
  const sys = gf.systems.find((s) => s.kind === 'sprinkler')!;
  const riser = autoRiserPoint(project, ids.gf)!;
  const net = buildFloorNetwork(project, ids.gf, sys.id, riser);
  assertTree(net, 'GF');
  assertMonotone(net, 'GF');

  const heads = net.nodes.filter((n) => n.kind === 'head');
  const roomHeads = gf.rooms.filter((r) => r.systemId === sys.id).flatMap((r) => r.sprinklers);
  // The electrical room (6 heads) is a hard routing obstacle (NFPA 70 §110.26(E)): the floor tree does not pipe it.
  const pipedHeads = gf.rooms.filter((r) => r.systemId === sys.id && r.roomTypeId !== 'electrical').flatMap((r) => r.sprinklers);
  assert(roomHeads.length === 35 + 6 + 6 && heads.length === pipedHeads.length && heads.length === 35 + 6, `every head of the piped rooms once (41), got ${heads.length}`);
  assert(heads.every((h) => h.roomId && h.k === 5.6 && (h.coverageFt2 ?? 0) > 0 && h.hazard), 'head nodes carry room, K, coverage, hazard');
  const office = heads.filter((h) => h.roomId === gf.rooms[0].id);
  assert(office.every((h) => near(h.coverageFt2!, (30 / 7) * 4 / 0.09290304, 0.5)), 'office head coverage 4.29 × 4.0 m = 184.5 ft²');

  const fv = net.nodes.find((n) => n.kind === 'fcva')!;
  assert(near(fv.x, riser.x, 1e-6) && near(fv.y, riser.y, 1e-6) && fv.label === 'FV', 'FV at the riser point');
  // Main route (routed tree, sub-project 7): the main reaches the floor valve and every flat pipe is orthogonal
  const reachesFv = net.mainRoute.some((m) => near(m[m.length - 2], fv.x, 1) && near(m[m.length - 1], fv.y, 1));
  assert(net.mainRoute.length > 0 && reachesFv, 'main route reaches FV');
  const ortho = (s: { from: Id; to: Id }) => near(pos(net, s.from).x, pos(net, s.to).x, 1) || near(pos(net, s.from).y, pos(net, s.to).y, 1);
  for (const s of net.segments.filter((x) => x.role === 'cross-main' || x.role === 'feed')) assert(ortho(s), `main pipe ${s.id} orthogonal`);
  for (const s of net.segments.filter((x) => x.role === 'branch')) assert(ortho(s), `branch ${s.id} orthogonal`);
  const feed = net.segments.filter((x) => x.role === 'feed');
  assert(feed.length >= 1 && feed.some((s) => s.to === fv.id), 'feed ends at FV');
  assert(net.segments.filter((s) => s.role === 'arm').length === 0, 'no arms for axis-aligned rooms');

  // Elevations: spine at lowest ceiling − 0.3 (office 3.0 → 2.7); pendent head at the ceiling; drop 1" with a tee
  assert(near(fv.elevM, 2.7, 1e-9), 'FV at 2.7 m');
  assert(office.every((h) => near(h.elevM, 3.0, 1e-9)), 'office pendent heads at the 3.0 m ceiling');
  const drops = net.segments.filter((s) => s.role === 'drop');
  assert(drops.length === heads.length && drops.every((d) => d.nominalIn === 1 && d.fittings['tee-branch'] === 1), 'one 1" drop with a tee per head');
  assert(net.segments.every((s) => s.c === 120), 'wet system C = 120');

  // Pipe schedule start sizes: a 5-head office column (light) → its tee-side segment carries 5 heads ≥ 1½"
  const mainFrom = new Set(net.segments.filter((s) => s.role === 'cross-main' || s.role === 'feed').map((s) => s.from));
  const into = net.segments.filter((s) => s.role === 'branch' && mainFrom.has(s.to));
  assert(into.length > 0 && into.some((s) => s.fittings['tee-branch'] === 1), 'a branch entering the main tee has a tee');
  assert(Math.max(...feed.map((s) => s.nominalIn)) >= 3, 'feed carries 47 heads → ≥ 3"');

  // Branch lines: every head in exactly one line, far end first
  const all = net.branchLines.flatMap((b) => b.headNodeIds);
  assert(all.length === heads.length && new Set(all).size === heads.length, 'each head in exactly one branch line');
  for (const b of net.branchLines) {
    const t = pos(net, b.teeNodeId);
    const d = (id: Id) => Math.hypot(pos(net, id).x - t.x, pos(net, id).y - t.y);
    assert(d(b.headNodeIds[0]) >= d(b.headNodeIds[b.headNodeIds.length - 1]) - 1e-6, `line ${b.id} far end first`);
  }
  console.log(`✓ fixture GF network (${net.nodes.length} nodes, ${net.branchLines.length} branch lines)`);

  // 2. A second (dry) system for the storage room only
  let p = addSystem(project, ids.gf, { kind: 'sprinkler', systemType: 'dry' }).project;
  const dry = p.levels.find((l) => l.id === ids.gf)!.systems.filter((s) => s.kind === 'sprinkler')[1];
  const storeId = gf.rooms[2].id;
  p = updateRoom(p, ids.gf, storeId, { systemId: dry.id });
  const dn = buildFloorNetwork(p, ids.gf, dry.id, riser);
  assertTree(dn, 'dry');
  const dh = dn.nodes.filter((n) => n.kind === 'head');
  assert(dh.length === 6 && dh.every((h) => h.roomId === storeId), 'dry network holds only the storage heads');
  assert(dn.segments.every((s) => s.c === 100), 'dry C = 100');
  assert(dh.every((h) => near(h.elevM, 3.7 - 0.3 + 0.1, 1e-9)), 'upright heads 0.1 m above the pipe (storage ceiling 3.7)');
  const wn = buildFloorNetwork(p, ids.gf, sys.id, riser);
  assert(wn.nodes.filter((n) => n.kind === 'head').length === 35, 'wet network no longer has the storage heads (35 office heads; the electrical room is not piped)');
  console.log('✓ second system');
}

function level(build: (p: FireProject, levelId: Id, sysId: Id) => FireProject): { p: FireProject; levelId: Id; sysId: Id } {
  let p = createFireProject();
  const l = addLevel(p, { name: 'L', elevationM: 0, floorToFloorM: 4 });
  p = setDrawing(l.project, l.id, mmDrawing('L.dxf', [wall(rect(0, 0, 40000, 30000)), text(1, 1, 'X')]));
  const s = addSystem(p, l.id, { kind: 'sprinkler', systemType: 'wet' });
  p = build(s.project, l.id, s.id);
  return { p, levelId: l.id, sysId: s.id };
}

// 3. Corridor spine: offices 30 × 4 below and 30 × 14 above a 30 × 2 corridor (y 4–6) → spine on y = 5 m
{
  const { p, levelId, sysId } = level((q, id) => {
    q = addRoom(q, id, { polygon: rect(0, 0, 30000, 4000), roomTypeId: 'office' }).project;
    q = addRoom(q, id, { polygon: rect(0, 4000, 30000, 2000), roomTypeId: 'corridor' }).project;
    q = addRoom(q, id, { polygon: rect(0, 6000, 30000, 14000), roomTypeId: 'office' }).project;
    return addStairArea(q, id, { polygon: rect(31000, 0, 3000, 5000), tag: 'ST-1' }).project;
  });
  const net = buildFloorNetwork(p, levelId, sysId, autoRiserPoint(p, levelId)!);
  assertTree(net, 'corridor');
  const onCentreline = net.mainRoute.some((m) => {
    for (let i = 0; i + 3 < m.length; i += 2) {
      if (near(m[i + 1], 5000, 300) && near(m[i + 3], 5000, 300) && Math.abs(m[i + 2] - m[i]) >= 3000) return true;
    }
    return false;
  });
  assert(onCentreline, 'the main route has a run on the corridor centreline (±0.3 m)');
  console.log('✓ corridor spine');
}

// 4. A rotated room: its rows are not parallel to the routing frame → they reach the main through routed pipe with an elbow
{
  const a = Math.PI / 6;
  const rot = rect(0, 0, 6000, 4000).reduce<number[]>((acc, _v, i, arr) => {
    if (i % 2) return acc;
    const x = arr[i];
    const y = arr[i + 1];
    acc.push(5000 + x * Math.cos(a) - y * Math.sin(a), 22000 + x * Math.sin(a) + y * Math.cos(a));
    return acc;
  }, []);
  const { p, levelId, sysId } = level((q, id) => {
    q = addRoom(q, id, { polygon: rect(0, 0, 30000, 10000), roomTypeId: 'office' }).project;
    q = addRoom(q, id, { polygon: rot, roomTypeId: 'office' }).project;
    return addStairArea(q, id, { polygon: rect(31000, 0, 3000, 5000), tag: 'ST-1' }).project;
  });
  const net = buildFloorNetwork(p, levelId, sysId, autoRiserPoint(p, levelId)!);
  assertTree(net, 'rotated');
  const rotatedRoom = p.levels.find((l) => l.id === levelId)!.rooms[1].id;
  const outOf = new Map(net.segments.map((s) => [s.from, s]));
  const rotatedPipes = new Set<string>();
  for (const h of net.nodes.filter((n) => n.kind === 'head' && n.roomId === rotatedRoom)) {
    for (let s = outOf.get(h.id); s; s = outOf.get(s.to)) rotatedPipes.add(s.id);
  }
  const elbowed = net.segments.filter((s) => rotatedPipes.has(s.id) && s.role !== 'drop' && (s.fittings['elbow-90'] ?? 0) >= 1);
  assert(net.nodes.some((n) => n.kind === 'head' && n.roomId === rotatedRoom) && elbowed.length > 0, 'rotated room rows reach the main through routed pipe with an elbow');
  console.log('✓ rotated room routed connection');
}

console.log('\nAll floor network tests passed.');
