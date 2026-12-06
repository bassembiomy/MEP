/**
 * Routed floor tree (sub-project 7, spec §3): FV (in the stair) → feed → cross mains in the corridors → branch lines
 * (rows of heads) → drops, sized from the NFPA 13-2019 pipe schedule (§28.5; see pipeSchedule.ts). Pure; does not
 * mutate its inputs. Computed in metres internally; output in drawing units.
 *
 * Rows of heads are laid per room (rows run toward the nearest corridor, or toward the floor valve when the level has
 * none). The rows are connected in order of distance from FV: each row's tee point (the head end nearest the tree, or
 * the gap between the middle heads when more than 8 heads would hang on one side, NFPA 13 §28.5) is routed with the
 * orthogonal router (routing/orthoRouter.ts) to the tree built so far. The path becomes pipe with a junction node at
 * every bend (elbow-90) and at the tie-in (tee-branch). Rows the router cannot reach stay out of the network and are
 * reported by the check floor-route. Rooms that are themselves a hard obstacle (electrical, shaft, lift) are not piped
 * by the floor tree (NFPA 70 §110.26(E), ASME A17.1 §2.8.1).
 */
import type { HazardClass } from '../fpTypes';
import { resolveLevel } from '../project/fireProjectModel';
import { pointInPolygon } from '../project/levelGeometry';
import type { FireProject, Id, Room } from '../project/fireProjectTypes';
import { createRouter, type Router, type TargetSet } from '../routing/orthoRouter';
import type { BranchLine, FloorNetwork, FloorRoutingInfo, PipeNode, PipeRole, PipeSegment, RiserPoint } from './floorTypes';
import { scheduleSizeIn } from './pipeSchedule';
import { headCoveragesM2, headRulesFor, roomFrame } from './sprinklerLayout';

const FT2_M2 = 0.09290304;
const TOL = 1e-3; // 1 mm
const ROW_GAP = 0.3;
const PIPE_BELOW_CEILING = 0.3;
const MAX_HEADS_PER_SIDE = 8;
const SAMPLE_M = 0.1;
/** Placed branch lines are kept clear of new pipe except this close to their tee. */
const KEEP_TEE_M = 0.6;

interface V2 { x: number; y: number }
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y);

interface HeadRec { node: PipeNode; junction: PipeNode; drop: PipeSegment; room: Room; committed: boolean }
interface Row { id: number; room: Room; recs: HeadRec[] }
interface SubRow { row: Row; heads: HeadRec[]; /** bends[i]: intermediate points of the link heads[i] → heads[i+1], metres. */ bends: V2[][] }
type Item = { rec: HeadRec } | { pt: V2 };

/** Sprinklered rooms that nothing may enter (no heads are expected in them). Electrical rooms are entered by their own piping only. */
const HARD_ROOM_KIND: Record<string, string> = { shaft: 'shaft', lift: 'lift' };
const OWN_PASS_KIND: Record<string, string> = { electrical: 'electrical', transformer: 'electrical' };

function closestOnPolygon(poly: number[], mpu: number, pt: V2): V2 {
  let best = { x: poly[0] * mpu, y: poly[1] * mpu, d: Infinity };
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = poly[2 * i] * mpu, ay = poly[2 * i + 1] * mpu, bx = poly[2 * j] * mpu, by = poly[2 * j + 1] * mpu;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((pt.x - ax) * dx + (pt.y - ay) * dy) / l2));
    const q = { x: ax + t * dx, y: ay + t * dy };
    const d = dist(q, pt);
    if (d < best.d) best = { ...q, d };
  }
  return best;
}

export function buildFloorNetwork(p: FireProject, levelId: Id, systemId: Id, riser: RiserPoint, routerIn?: Router): FloorNetwork {
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const sys = rl.systems.find((s) => s.id === systemId);
  if (!sys || sys.kind !== 'sprinkler') throw new Error(`buildFloorNetwork: ${systemId} is not a sprinkler system on this level`);
  const c = sys.systemType === 'wet' ? 120 : 100;
  const branchSchedule = p.settings.branchLinePipe.schedule;
  const mainSchedule = p.settings.crossMainPipe.schedule;
  const router = routerIn ?? createRouter(p, levelId);

  const sprinklered = rl.rooms.filter((r) => r.systemId === systemId && r.protection === 'sprinkler' && r.sprinklers.length > 0);
  const excluded: FloorRoutingInfo['excluded'] = [];
  const rooms: Room[] = [];
  for (const r of sprinklered) {
    const kind = HARD_ROOM_KIND[r.roomTypeId];
    if (kind) excluded.push({ roomId: r.id, roomName: r.name, kind, heads: r.sprinklers.length });
    else rooms.push(r);
  }
  const unreached = new Map<Id, { roomId: Id; roomName: string; heads: number }>();

  const nodes: PipeNode[] = [];
  const segments: PipeSegment[] = [];
  const branchLines: BranchLine[] = [];
  const rowOfHead = new Map<Id, number>();
  const lineRow = new Map<Id, number>();
  const rowRoom = new Map<number, Id>();
  const headJunctions = new Set<Id>();
  let nHead = 0, nJ = 0, nSeg = 0, nBL = 0;

  const newNode = (n: Omit<PipeNode, 'id' | 'label'>, prefix: 'H' | 'J'): PipeNode => {
    const k = prefix === 'H' ? ++nHead : ++nJ;
    return { id: `${prefix}${k}`, label: `${prefix}${k}`, ...n };
  };
  const mkSeg = (from: PipeNode, to: PipeNode, role: PipeRole): PipeSegment => ({
    id: `seg-${++nSeg}`,
    from: from.id,
    to: to.id,
    role,
    lengthM: 0,
    nominalIn: 1,
    schedule: branchSchedule,
    c,
    fittings: {}
  });
  const addSeg = (from: PipeNode, to: PipeNode, role: PipeRole = 'branch'): PipeSegment => {
    const s = mkSeg(from, to, role);
    segments.push(s);
    return s;
  };

  // ── Heads, junctions and drops (staged; committed with their row) ──
  const recs: HeadRec[] = [];
  for (const room of rooms) {
    const rules = headRulesFor(room, sys.systemType, p.settings);
    const cov = headCoveragesM2(room, room.sprinklers, mpu);
    const pipeElev = room.ceilingHeightM - PIPE_BELOW_CEILING;
    const headElev = rules.orientation === 'pendent' || rules.orientation === 'dry-pendent' ? room.ceilingHeightM : pipeElev + 0.1;
    for (const h of room.sprinklers) {
      const pos = { x: h.x * mpu, y: h.y * mpu };
      const node = newNode(
        { kind: 'head', ...pos, elevM: headElev, roomId: room.id, k: rules.k, hazard: room.hazard, coverageFt2: (cov[h.id] ?? 0) / FT2_M2 },
        'H'
      );
      const junction = newNode({ kind: 'junction', ...pos, elevM: pipeElev }, 'J');
      headJunctions.add(junction.id);
      const drop = mkSeg(node, junction, 'drop');
      drop.fittings = { 'tee-branch': 1 };
      recs.push({ node, junction, drop, room, committed: false });
    }
  }
  const commitRec = (r: HeadRec): void => {
    if (r.committed) return;
    r.committed = true;
    nodes.push(r.node, r.junction);
    segments.push(r.drop);
  };

  const fvPos: V2 = { x: riser.x * mpu, y: riser.y * mpu };
  const spineElev = rooms.length > 0 ? Math.min(...rooms.map((r) => r.ceilingHeightM)) - PIPE_BELOW_CEILING : 2.7;
  const fv: PipeNode = { id: 'FV', label: 'FV', kind: 'fcva', x: fvPos.x, y: fvPos.y, elevM: spineElev };
  nodes.push(fv);

  const du = (v: V2) => ({ x: v.x / mpu, y: v.y / mpu });
  const toM = (x: number, y: number): V2 => ({ x: x * mpu, y: y * mpu });
  const polyDu = (pts: V2[]): number[] => pts.flatMap((q) => [q.x / mpu, q.y / mpu]);
  const stairObsId = `stair-${riser.stairId}`;
  const ownStairObs = router.obstacles.find((o) => o.id === stairObsId);
  let fvConnected = false;
  const tree: TargetSet = router.targets();
  tree.addPoint(fvPos.x / mpu, fvPos.y / mpu);

  // ── Rows ──
  const corridors = rl.rooms.filter((r) => r.roomTypeId === 'corridor' && r.polygon.length >= 6);
  const rowAxis = (room: Room): { a: V2; o: V2 } => {
    const f = roomFrame(room.polygon, mpu);
    const u: V2 = { x: Math.cos(f.angleRad), y: Math.sin(f.angleRad) };
    const v: V2 = { x: -u.y, y: u.x };
    let a: V2;
    if (room.roomTypeId === 'corridor') a = f.lengthU >= f.lengthV ? u : v;
    else {
      const n = room.polygon.length / 2;
      let cx = 0, cy = 0;
      for (let i = 0; i < n; i++) { cx += room.polygon[2 * i]; cy += room.polygon[2 * i + 1]; }
      const cm: V2 = { x: (cx / n) * mpu, y: (cy / n) * mpu };
      let target: V2 | null = null;
      let bestD = Infinity;
      for (const cr of corridors) {
        if (cr.id === room.id) continue;
        const q = closestOnPolygon(cr.polygon, mpu, cm);
        const d = dist(q, cm);
        if (d < bestD) { bestD = d; target = q; }
      }
      const t = target ?? fvPos;
      const dv = sub(t, cm);
      a = Math.abs(dot(dv, u)) >= Math.abs(dot(dv, v)) ? u : v;
    }
    return { a, o: { x: -a.y, y: a.x } };
  };

  let nRow = 0;
  const rows: Row[] = [];
  for (const room of rooms) {
    const rr = recs.filter((r) => r.room.id === room.id);
    if (rr.length === 0) continue;
    const { a, o } = rowAxis(room);
    const sorted = [...rr].sort((p1, p2) => dot(p1.node, o) - dot(p2.node, o));
    const groups: HeadRec[][] = [];
    for (const r of sorted) {
      const g = groups[groups.length - 1];
      if (g && dot(r.node, o) - dot(g[g.length - 1].node, o) <= ROW_GAP) g.push(r);
      else groups.push([r]);
    }
    for (const g of groups) {
      g.sort((p1, p2) => dot(p1.node, a) - dot(p2.node, a));
      rows.push({ id: nRow++, room, recs: g });
    }
  }
  const rowKey = (r: Row): number => Math.min(dist(r.recs[0].node, fvPos), dist(r.recs[r.recs.length - 1].node, fvPos));
  rows.sort((r1, r2) => rowKey(r1) - rowKey(r2) || r1.id - r2.id);

  const pipeElevOf = (room: Room): number => room.ceilingHeightM - PIPE_BELOW_CEILING;
  const flatSegs = (): PipeSegment[] => segments.filter((s) => s.role !== 'drop');
  const nodeById = new Map<Id, PipeNode>();
  nodeById.set(fv.id, fv);
  const reg = (n: PipeNode): PipeNode => {
    nodes.push(n);
    nodeById.set(n.id, n);
    return n;
  };

  /** Geometry the rows can tie into (metres): the routed paths and the corridor rows; branch lines never feed branch lines. */
  const treePolys: V2[][] = [];
  /** Committed branch lines other rows must not cross (metres), without their last 0.6 m at the tee. */
  const keepPolys: number[][] = [];
  /** Distance from a point to the tree built so far (FV and the tie-in geometry), m. */
  const distToTree = (pt: V2): number => {
    let best = dist(pt, fvPos);
    for (const poly of treePolys) {
      for (let i = 0; i + 1 < poly.length; i++) {
        const a = poly[i], b = poly[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2));
        best = Math.min(best, Math.hypot(pt.x - a.x - t * dx, pt.y - a.y - t * dy));
      }
    }
    return best;
  };
  /** A branch line (far end first) as a keep-off polyline in drawing units, shortened by 0.6 m at the tee. */
  const keepOffOf = (ns: PipeNode[]): number[] => {
    const pts = ns.map((q) => ({ x: q.x, y: q.y }));
    const lastSeg = pts.length >= 2 ? dist(pts[pts.length - 2], pts[pts.length - 1]) : 0;
    if (pts.length >= 2) {
      if (lastSeg > KEEP_TEE_M) {
        const a = pts[pts.length - 2], b = pts[pts.length - 1];
        pts[pts.length - 1] = { x: b.x + ((a.x - b.x) * KEEP_TEE_M) / lastSeg, y: b.y + ((a.y - b.y) * KEEP_TEE_M) / lastSeg };
      } else pts.pop();
    }
    return pts.length >= 2 ? polyDu(pts) : [];
  };

  /** Obstacle ids of the room itself that its own piping may enter (NFPA 70 §110.26(E)). */
  const ownPass = (room: Room): string[] => (OWN_PASS_KIND[room.roomTypeId] ? [`${OWN_PASS_KIND[room.roomTypeId]}-${room.id}`] : []);

  /** Split the rows at links the router had to detour; links it cannot route cut the row there. */
  const splitRow = (row: Row): SubRow[] => {
    const out: SubRow[] = [];
    let cur: SubRow = { row, heads: [row.recs[0]], bends: [] };
    for (let i = 0; i + 1 < row.recs.length; i++) {
      const A = row.recs[i], B = row.recs[i + 1];
      if (router.segmentClear(du(A.junction), du(B.junction), ownPass(row.room))) {
        cur.heads.push(B);
        cur.bends.push([]);
        continue;
      }
      const tg = router.targets();
      tg.addPoint(B.junction.x / mpu, B.junction.y / mpu);
      const r = router.route(du(A.junction), tg, { pass: ownPass(row.room) });
      if (r && Math.hypot(r.tie.x - B.junction.x / mpu, r.tie.y - B.junction.y / mpu) * mpu <= TOL * 2 && r.points.length >= 4) {
        const bends: V2[] = [];
        for (let k = 2; k + 2 < r.points.length; k += 2) bends.push(toM(r.points[k], r.points[k + 1]));
        cur.heads.push(B);
        cur.bends.push(bends);
      } else {
        out.push(cur);
        cur = { row, heads: [B], bends: [] };
      }
    }
    out.push(cur);
    return out;
  };

  const subPolyline = (s: SubRow): number[] => {
    const pts: V2[] = [];
    s.heads.forEach((h, i) => {
      pts.push(h.junction);
      if (i + 1 < s.heads.length) pts.push(...s.bends[i]);
    });
    return polyDu(pts);
  };

  /** A node at (or the segment through) a point of the existing tree. */
  const findTie = (X: V2): { node?: PipeNode; seg?: PipeSegment } => {
    for (const n of nodes) {
      if (n.kind === 'head') continue;
      if (dist(n, X) <= TOL) return { node: n };
    }
    let best: { seg: PipeSegment; d: number } | null = null;
    for (const s of flatSegs()) {
      const a = nodeById.get(s.from)!, b = nodeById.get(s.to)!;
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((X.x - a.x) * dx + (X.y - a.y) * dy) / l2));
      const d = Math.hypot(X.x - a.x - t * dx, X.y - a.y - t * dy);
      if (!best || d < best.d) best = { seg: s, d };
    }
    return best && best.d <= 0.05 ? { seg: best.seg } : {};
  };
  const splitAt = (seg: PipeSegment, node: PipeNode): void => {
    const rest = mkSeg(node, nodeById.get(seg.to)!, seg.role);
    seg.to = node.id;
    segments.push(rest);
  };

  /** Connect one sub-row to the tree. Returns false when no tee point can reach it. */
  const connect = (s: SubRow): boolean => {
    const n = s.heads.length;
    const room = s.row.room;
    const pipeElev = pipeElevOf(room);
    const chainDu = subPolyline(s);
    interface Cand { pos: V2; kind: 'end'; end: 0 | 1 }
    interface MidCand { pos: V2; kind: 'mid' }
    const cands: (Cand | MidCand)[] = [];
    const k = Math.floor(n / 2);
    if (n > MAX_HEADS_PER_SIDE) {
      const a = s.heads[k - 1].junction, b = s.heads[k].junction;
      cands.push({ kind: 'mid', pos: s.bends[k - 1].length === 0 ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: a.x, y: a.y } });
    } else {
      const ends: Cand[] = [{ kind: 'end', end: 0, pos: s.heads[0].junction }];
      if (n > 1) ends.push({ kind: 'end', end: 1, pos: s.heads[n - 1].junction });
      ends.sort((x, y) => distToTree(x.pos) - distToTree(y.pos));
      cands.push(...ends);
    }

    for (const cand of cands) {
      const res = router.route(du(cand.pos), tree, {
        pass: [...(fvConnected ? [] : [stairObsId]), ...ownPass(room)],
        keepOff: chainDu.length >= 4 ? [chainDu] : [],
        keepClear: keepPolys
      });
      if (!res) continue;
      // ── resolve the tie-in on the existing tree before anything is added ──
      const X = toM(res.tie.x, res.tie.y);
      const interior: V2[] = [];
      for (let q = 2; q + 2 < res.points.length; q += 2) interior.push(toM(res.points[q], res.points[q + 1]));
      const tie = findTie(X);

      // ── chain ──
      const headNode = (r: HeadRec): PipeNode => { commitRec(r); nodeById.set(r.junction.id, r.junction); return r.junction; };
      const addChain = (items: Item[], end: PipeNode | null): PipeNode[] => {
        const ns: PipeNode[] = items.map((it) => {
          if ('rec' in it) return headNode(it.rec);
          return reg(newNode({ kind: 'junction', x: it.pt.x, y: it.pt.y, elevM: pipeElev }, 'J'));
        });
        if (end) ns.push(end);
        for (let i = 0; i + 1 < ns.length; i++) addSeg(ns[i], ns[i + 1], 'branch');
        return ns;
      };
      const fwd = (from: number, to: number): Item[] => {
        const items: Item[] = [];
        if (from <= to) for (let i = from; i <= to; i++) { items.push({ rec: s.heads[i] }); if (i < to) for (const b of s.bends[i]) items.push({ pt: b }); }
        else for (let i = from; i >= to; i--) { items.push({ rec: s.heads[i] }); if (i > to) for (const b of [...s.bends[i - 1]].reverse()) items.push({ pt: b }); }
        return items;
      };
      let teeNode: PipeNode;
      const halves: PipeNode[][] = [];
      const lines: { heads: HeadRec[] }[] = [];
      const trivial = interior.length === 0 && dist(X, cand.pos) <= TOL;
      if (cand.kind === 'end') {
        const items = cand.end === 1 ? fwd(0, n - 1) : fwd(n - 1, 0);
        const ns = addChain(items, null);
        teeNode = ns[ns.length - 1];
        halves.push(ns);
        lines.push({ heads: cand.end === 1 ? [...s.heads] : [...s.heads].reverse() });
      } else if (s.bends[k - 1].length === 0) {
        teeNode = reg(newNode({ kind: 'junction', x: cand.pos.x, y: cand.pos.y, elevM: pipeElev }, 'J'));
        halves.push(addChain(fwd(0, k - 1), teeNode), addChain(fwd(n - 1, k), teeNode));
        lines.push({ heads: s.heads.slice(0, k) }, { heads: s.heads.slice(k).reverse() });
      } else {
        const ns = addChain(fwd(0, k - 1), null);
        teeNode = ns[ns.length - 1];
        const right = fwd(n - 1, k);
        for (const b of [...s.bends[k - 1]].reverse()) right.push({ pt: b });
        halves.push(ns, addChain(right, teeNode));
        lines.push({ heads: s.heads.slice(0, k) }, { heads: s.heads.slice(k).reverse() });
      }
      for (const l of lines) {
        const id = `BL${++nBL}`;
        branchLines.push({ id, roomId: room.id, hazard: room.hazard, teeNodeId: teeNode.id, headNodeIds: l.heads.map((h) => h.node.id), spineCoordM: 0 });
        lineRow.set(id, s.row.id);
        rowRoom.set(s.row.id, room.id);
        for (const h of l.heads) rowOfHead.set(h.node.id, s.row.id);
      }

      // ── path ──
      let last = teeNode;
      for (const pt of interior) {
        const bn = reg(newNode({ kind: 'junction', x: pt.x, y: pt.y, elevM: spineElev }, 'J'));
        addSeg(last, bn, 'branch');
        last = bn;
      }
      let target: PipeNode | null = null;
      if (tie.node) target = tie.node;
      else if (tie.seg) {
        if (trivial) {
          splitAt(tie.seg, teeNode);
          target = null;
        } else {
          const a = nodeById.get(tie.seg.from)!, b = nodeById.get(tie.seg.to)!;
          target = reg(newNode({ kind: 'junction', x: X.x, y: X.y, elevM: (a.elevM + b.elevM) / 2 }, 'J'));
          splitAt(tie.seg, target);
        }
      } else {
        target = fv;
      }
      if (target && target !== last) addSeg(last, target, 'branch');

      // ── the new pipe is part of the tree now ──
      for (const h of halves) {
        if (room.roomTypeId === 'corridor') {
          tree.addPolyline(polyDu(h));
          treePolys.push(h.map((q) => ({ x: q.x, y: q.y })));
        } else {
          const kp = keepOffOf(h);
          if (kp.length >= 4) keepPolys.push(kp);
        }
      }
      if (res.points.length >= 4) {
        tree.addPolyline(res.points);
        treePolys.push([cand.pos, ...interior, X]);
      }
      fvConnected = true;
      return true;
    }
    return false;
  };

  for (const row of rows) {
    for (const sr of splitRow(row)) {
      if (!connect(sr)) {
        const e = unreached.get(row.room.id) ?? { roomId: row.room.id, roomName: row.room.name, heads: 0 };
        e.heads += sr.heads.length;
        unreached.set(row.room.id, e);
      }
    }
  }

  return finish();

  // ── Roles, fittings, lengths, sizes, output ──
  function finish(): FloorNetwork {
    const byId = new Map<Id, PipeNode>(nodes.map((n) => [n.id, n]));
    const out = new Map(segments.map((sg) => [sg.from, sg]));
    const children = new Map<Id, PipeSegment[]>();
    for (const sg of segments) {
      const l = children.get(sg.to) ?? [];
      l.push(sg);
      children.set(sg.to, l);
    }

    // lengths: horizontal run + vertical offset
    for (const sg of segments) {
      const a = byId.get(sg.from)!, b = byId.get(sg.to)!;
      sg.lengthM = Math.hypot(b.x - a.x, b.y - a.y) + Math.abs(a.elevM - b.elevM);
    }

    // rows carried by each node (distinct rows upstream)
    const rowsUp = new Map<Id, Set<number>>();
    const headCount = new Map<Id, number>();
    const stricter = new Map<Id, HazardClass | null>();
    const walk = (id: Id): void => {
      const n = byId.get(id)!;
      let cnt = n.kind === 'head' ? 1 : 0;
      let haz: HazardClass | null = n.kind === 'head' && n.hazard !== 'light' ? n.hazard! : null;
      const rs = new Set<number>();
      if (n.kind === 'head' && rowOfHead.has(id)) rs.add(rowOfHead.get(id)!);
      for (const ch of children.get(id) ?? []) {
        walk(ch.from);
        cnt += headCount.get(ch.from)!;
        haz = haz ?? stricter.get(ch.from)!;
        for (const r of rowsUp.get(ch.from)!) rs.add(r);
      }
      headCount.set(id, cnt);
      stricter.set(id, haz);
      rowsUp.set(id, rs);
    };
    walk(fv.id);

    // roles: feed = FV → first junction (a head junction or a split); cross-main carries > 1 row; branch carries one
    const feedIds = new Set<Id>();
    for (let cur = fv.id; ; ) {
      const kids = (children.get(cur) ?? []).filter((sg) => sg.role !== 'drop');
      if (kids.length !== 1) break;
      feedIds.add(kids[0].id);
      cur = kids[0].from;
      if (headJunctions.has(cur)) break;
    }
    for (const sg of segments) {
      if (sg.role === 'drop') continue;
      sg.role = feedIds.has(sg.id) ? 'feed' : rowsUp.get(sg.from)!.size > 1 ? 'cross-main' : 'branch';
      sg.schedule = sg.role === 'feed' || sg.role === 'cross-main' ? mainSchedule : branchSchedule;
    }

    // fittings: elbow at a bend, tee-branch where a pipe enters a junction sideways (drops keep their tee)
    for (const sg of segments) {
      if (sg.role === 'drop') continue;
      const a = byId.get(sg.from)!, n = byId.get(sg.to)!;
      const o = out.get(n.id);
      sg.fittings = {};
      if (!o) continue;
      const b = byId.get(o.to)!;
      const din = { x: n.x - a.x, y: n.y - a.y }, dout = { x: b.x - n.x, y: b.y - n.y };
      const li = Math.hypot(din.x, din.y), lo = Math.hypot(dout.x, dout.y);
      if (li < 1e-9 || lo < 1e-9) continue;
      const straight = Math.abs(din.x * dout.y - din.y * dout.x) <= 1e-6 * li * lo && din.x * dout.x + din.y * dout.y > 0;
      if (straight) continue;
      const flatIn = (children.get(n.id) ?? []).filter((q) => q.role !== 'drop').length;
      sg.fittings = flatIn >= 2 ? { 'tee-branch': 1 } : { 'elbow-90': 1 };
    }

    for (const sg of segments) {
      sg.nominalIn = sg.role === 'drop' ? 1 : scheduleSizeIn(headCount.get(sg.from)!, stricter.get(sg.from) ?? 'light');
    }
    // Monotone toward FV: post-order, each segment ≥ every upstream segment.
    const mono = (id: Id): number => {
      let m = 0;
      for (const ch of children.get(id) ?? []) m = Math.max(m, mono(ch.from));
      const sg = out.get(id);
      if (sg) {
        sg.nominalIn = Math.max(sg.nominalIn, m);
        return sg.nominalIn;
      }
      return m;
    };
    mono(fv.id);

    // path length to FV for the branch lines
    const toFv = new Map<Id, number>();
    const pathLen = (id: Id): number => {
      const known = toFv.get(id);
      if (known !== undefined) return known;
      const sg = out.get(id);
      const v = sg ? sg.lengthM + pathLen(sg.to) : 0;
      toFv.set(id, v);
      return v;
    };
    for (const bl of branchLines) bl.spineCoordM = pathLen(bl.teeNodeId);

    // main route polylines (feed + cross mains), drawing units
    const mainSegs = segments.filter((sg) => sg.role === 'feed' || sg.role === 'cross-main');
    const mainOut = new Map(mainSegs.map((sg) => [sg.from, sg]));
    const hasMainIn = new Set(mainSegs.map((sg) => sg.to));
    const visited = new Set<Id>();
    const mainRoute: number[][] = [];
    const toU = (v: number) => v / mpu;
    const starts = nodes.filter((n) => mainOut.has(n.id) && !hasMainIn.has(n.id));
    for (const st of starts) {
      const pts: number[] = [toU(st.x), toU(st.y)];
      let cur = st.id;
      for (;;) {
        const sg = mainOut.get(cur);
        if (!sg || visited.has(sg.id)) break;
        visited.add(sg.id);
        const nx = byId.get(sg.to)!;
        pts.push(toU(nx.x), toU(nx.y));
        cur = sg.to;
      }
      if (pts.length >= 4) mainRoute.push(pts);
    }

    // routing report
    let violations = 0;
    let routeLen = 0, mainLen = 0, mainSamples = 0, mainInCorr = 0;
    const hardObs = router.obstacles.filter((ob) => ob.hard);
    for (const sg of segments) {
      if (sg.role === 'drop') continue;
      const a = byId.get(sg.from)!, b = byId.get(sg.to)!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      routeLen += len;
      const isMain = sg.role === 'feed' || sg.role === 'cross-main';
      if (isMain) mainLen += len;
      const steps = Math.max(1, Math.ceil(len / SAMPLE_M));
      const inOwnStair = ownStairObs && (pointInPolygon(a.x / mpu, a.y / mpu, ownStairObs.polygon) || pointInPolygon(b.x / mpu, b.y / mpu, ownStairObs.polygon));
      let crossed = false;
      for (let q = isMain ? 0 : 1; q <= steps; q++) {
        const pt = { x: (a.x + ((b.x - a.x) * q) / steps) / mpu, y: (a.y + ((b.y - a.y) * q) / steps) / mpu };
        if (isMain) {
          mainSamples++;
          if (corridors.some((cr) => pointInPolygon(pt.x, pt.y, cr.polygon))) mainInCorr++;
        }
        if (q > 0 && q < steps) {
          for (const ob of hardObs) {
            if (ob.kind === 'stair' && inOwnStair) continue;
            if (ob.id.startsWith('electrical-')) {
              // sprinkler piping of the room itself may enter it; anything carrying other rooms' rows may not
              const only = ob.id.slice('electrical-'.length);
              if ([...rowsUp.get(sg.from)!].every((r) => rowRoom.get(r) === only)) continue;
            }
            if (pointInPolygon(pt.x, pt.y, ob.polygon)) { crossed = true; break; }
          }
        }
      }
      if (crossed) violations++;
    }
    const obstacleKinds: Record<string, number> = {};
    for (const ob of router.obstacles) obstacleKinds[ob.kind] = (obstacleKinds[ob.kind] ?? 0) + 1;
    const routing: FloorRoutingInfo = {
      unreached: [...unreached.values()],
      excluded,
      obstacleKinds,
      violations,
      routeLengthM: routeLen,
      mainLengthM: mainLen,
      corridorShare: mainSamples > 0 ? mainInCorr / mainSamples : 0
    };

    return {
      systemId,
      mainRoute,
      nodes: nodes.map((n) => ({ ...n, x: toU(n.x), y: toU(n.y) })),
      segments,
      branchLines,
      metresPerUnit: mpu,
      routing
    };
  }
}
