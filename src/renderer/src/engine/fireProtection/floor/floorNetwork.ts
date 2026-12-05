/**
 * Floor tree network on a spine (sub-project 3, Section 2): feed → spine cross main → branch lines → drops,
 * sized from the NFPA 13-2019 pipe schedule (§28.5; see pipeSchedule.ts). Pure; does not mutate its inputs.
 * Computed in metres internally; output in drawing units.
 */
import type { HazardClass } from '../fpTypes';
import { resolveLevel } from '../project/fireProjectModel';
import { polygonAreaM2 } from '../project/levelGeometry';
import type { FireProject, Id, Room } from '../project/fireProjectTypes';
import type { BranchLine, FloorNetwork, PipeNode, PipeRole, PipeSegment, RiserPoint } from './floorTypes';
import { scheduleSizeIn } from './pipeSchedule';
import { headCoveragesM2, headRulesFor, roomFrame } from './sprinklerLayout';

const FT2_M2 = 0.09290304;
const TOL = 1e-3; // 1 mm
const ROW_GAP = 0.3;
const PIPE_BELOW_CEILING = 0.3;
const SPINE_OVERRUN = 0.3;
const PARALLEL_RAD = (1 * Math.PI) / 180;

interface V2 { x: number; y: number }
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y);

interface HeadRec { node: PipeNode; junction: PipeNode; drop: PipeSegment; room: Room }

export function buildFloorNetwork(p: FireProject, levelId: Id, systemId: Id, riser: RiserPoint): FloorNetwork {
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const sys = rl.systems.find((s) => s.id === systemId);
  if (!sys || sys.kind !== 'sprinkler') throw new Error(`buildFloorNetwork: ${systemId} is not a sprinkler system on this level`);
  const c = sys.systemType === 'wet' ? 120 : 100;
  const branchSchedule = p.settings.branchLinePipe.schedule;
  const mainSchedule = p.settings.crossMainPipe.schedule;

  const rooms = rl.rooms.filter((r) => r.systemId === systemId && r.protection === 'sprinkler' && r.sprinklers.length > 0);

  const nodes: PipeNode[] = [];
  const segments: PipeSegment[] = [];
  const branchLines: BranchLine[] = [];
  let nHead = 0, nJ = 0, nSeg = 0, nBL = 0;

  const addNode = (n: Omit<PipeNode, 'id' | 'label'>, prefix: 'H' | 'J'): PipeNode => {
    const k = prefix === 'H' ? ++nHead : ++nJ;
    const node: PipeNode = { id: `${prefix}${k}`, label: `${prefix}${k}`, ...n };
    nodes.push(node);
    return node;
  };
  const addFv = (pt: V2, elevM: number): PipeNode => {
    const node: PipeNode = { id: 'FV', label: 'FV', kind: 'fcva', x: pt.x, y: pt.y, elevM };
    nodes.push(node);
    return node;
  };
  const addSeg = (from: PipeNode, to: PipeNode, role: PipeRole, lengthM: number, fittings: PipeSegment['fittings']): PipeSegment => {
    const seg: PipeSegment = {
      id: `seg-${++nSeg}`,
      from: from.id,
      to: to.id,
      role,
      lengthM,
      nominalIn: 1,
      schedule: role === 'feed' || role === 'cross-main' ? mainSchedule : branchSchedule,
      c,
      fittings
    };
    segments.push(seg);
    return seg;
  };

  // ── 2. Heads, junctions and drops ──
  const recs: HeadRec[] = [];
  for (const room of rooms) {
    const rules = headRulesFor(room, sys.systemType, p.settings);
    const cov = headCoveragesM2(room, room.sprinklers, mpu);
    const pipeElev = room.ceilingHeightM - PIPE_BELOW_CEILING;
    const headElev = rules.orientation === 'pendent' || rules.orientation === 'dry-pendent' ? room.ceilingHeightM : pipeElev + 0.1;
    for (const h of room.sprinklers) {
      const pos = { x: h.x * mpu, y: h.y * mpu };
      const node = addNode(
        { kind: 'head', ...pos, elevM: headElev, roomId: room.id, k: rules.k, hazard: room.hazard, coverageFt2: (cov[h.id] ?? 0) / FT2_M2 },
        'H'
      );
      const junction = addNode({ kind: 'junction', ...pos, elevM: pipeElev }, 'J');
      const drop = addSeg(node, junction, 'drop', Math.abs(headElev - pipeElev), { 'tee-branch': 1 });
      recs.push({ node, junction, drop, room });
    }
  }
  if (recs.length === 0) {
    const only = addFv({ x: riser.x * mpu, y: riser.y * mpu }, 0);
    return finish({ a: only, b: only });
  }
  const headRecByJunction = new Map(recs.map((r) => [r.junction.id, r]));

  // ── 3. Spine ──
  const spineElev = Math.min(...rooms.map((r) => r.ceilingHeightM)) - PIPE_BELOW_CEILING;
  let s: V2;
  let anchor: V2;
  const corridors = rooms.filter((r) => r.roomTypeId === 'corridor');
  if (corridors.length > 0) {
    const big = corridors.reduce((a, b) => (polygonAreaM2(b.polygon, mpu) > polygonAreaM2(a.polygon, mpu) ? b : a));
    const f = roomFrame(big.polygon, mpu);
    const u = { x: Math.cos(f.angleRad), y: Math.sin(f.angleRad) };
    const v = { x: -u.y, y: u.x };
    s = f.lengthU >= f.lengthV ? u : v;
    const cu = f.lengthU / 2 / mpu;
    const cv = f.lengthV / 2 / mpu;
    anchor = { x: (f.origin.x + cu * u.x + cv * v.x) * mpu, y: (f.origin.y + cu * u.y + cv * v.y) * mpu };
  } else {
    const n = recs.length;
    const cx = recs.reduce((a, r) => a + r.node.x, 0) / n;
    const cy = recs.reduce((a, r) => a + r.node.y, 0) / n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const r of recs) {
      const dx = r.node.x - cx;
      const dy = r.node.y - cy;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    const ang = Math.abs(sxy) < 1e-9 * Math.max(sxx, syy, 1) ? (sxx >= syy ? 0 : Math.PI / 2) : 0.5 * Math.atan2(2 * sxy, sxx - syy);
    s = { x: Math.cos(ang), y: Math.sin(ang) };
    anchor = { x: cx, y: cy };
  }
  if (s.x < -1e-12 || (Math.abs(s.x) <= 1e-12 && s.y < 0)) s = { x: -s.x, y: -s.y };
  const db: V2 = { x: -s.y, y: s.x };

  // ── 6 (first half). FV and F ──
  const fvPos: V2 = { x: riser.x * mpu, y: riser.y * mpu };
  const tF = dot(sub(fvPos, anchor), s);
  const fPos: V2 = { x: anchor.x + s.x * tF, y: anchor.y + s.y * tF };
  const fvOnSpine = dist(fvPos, fPos) <= TOL;
  const fv = addFv(fvPos, spineElev);
  const coordOf = (pt: V2) => dot(sub(pt, fPos), s);

  /** Spine junctions: node + coordinate along the spine measured from F. */
  const spineJ: { node: PipeNode; t: number }[] = [];
  let fNode: PipeNode;
  if (fvOnSpine) fNode = fv;
  else fNode = addNode({ kind: 'junction', ...fPos, elevM: spineElev }, 'J');
  spineJ.push({ node: fNode, t: 0 });

  const adopt = (jn: PipeNode) => {
    jn.elevM = spineElev;
    const r = headRecByJunction.get(jn.id);
    if (r) r.drop.lengthM = Math.abs(r.node.elevM - spineElev);
  };
  /** Create or reuse the junction at spine point `pt` (within 1 mm of an existing spine / head junction). */
  const teeAt = (pt: V2): PipeNode => {
    for (const e of spineJ) if (dist(e.node, pt) <= TOL) return e.node;
    for (const r of recs) {
      if (dist(r.junction, pt) <= TOL) {
        adopt(r.junction);
        spineJ.push({ node: r.junction, t: coordOf(r.junction) });
        return r.junction;
      }
    }
    const node = addNode({ kind: 'junction', ...pt, elevM: spineElev }, 'J');
    spineJ.push({ node, t: coordOf(pt) });
    return node;
  };
  const horiz = (a: V2, b: V2) => dist(a, b);

  // ── 4/5. Rows per room, connection to the spine ──
  for (const room of rooms) {
    const rr = recs.filter((r) => r.room.id === room.id);
    const f = roomFrame(room.polygon, mpu);
    const u: V2 = { x: Math.cos(f.angleRad), y: Math.sin(f.angleRad) };
    const v: V2 = { x: -u.y, y: u.x };
    const angU = Math.acos(Math.min(1, Math.abs(dot(u, db))));
    const angV = Math.acos(Math.min(1, Math.abs(dot(v, db))));
    const a = angU <= angV ? u : v;
    const o = angU <= angV ? v : u;
    const ang = Math.min(angU, angV);

    const sorted = [...rr].sort((p1, p2) => dot(p1.node, o) - dot(p2.node, o));
    const groups: HeadRec[][] = [];
    for (const r of sorted) {
      const g = groups[groups.length - 1];
      if (g && dot(r.node, o) - dot(g[g.length - 1].node, o) <= ROW_GAP) g.push(r);
      else groups.push([r]);
    }

    for (const g of groups) {
      g.sort((p1, p2) => dot(p1.node, a) - dot(p2.node, a));
      if (ang <= PARALLEL_RAD) {
        const h0 = g[0].node;
        const k = -dot(sub(h0, anchor), db) / dot(a, db);
        const tPt: V2 = { x: h0.x + a.x * k, y: h0.y + a.y * k };
        const tee = teeAt(tPt);
        const low: HeadRec[] = [];
        const high: HeadRec[] = [];
        for (const r of g) {
          const ta = dot(sub(r.junction, tee), a);
          // A head exactly on the tee joins the lower-coordinate side as that line's last head.
          if (ta <= TOL) low.push(r);
          else high.push(r);
        }
        // low: ascending along a (far end first, coincident head last); high: descending.
        high.reverse();
        for (const side of [low, high]) {
          if (side.length === 0) continue;
          const line = side.map((r) => r.junction);
          for (let i = 0; i + 1 < line.length; i++) {
            if (line[i] === tee) continue;
            const last = line[i + 1] === tee;
            addSeg(line[i], line[i + 1], 'branch', horiz(line[i], line[i + 1]) + (last ? Math.abs(line[i].elevM - tee.elevM) : 0), last ? { 'tee-branch': 1 } : {});
          }
          if (line[line.length - 1] !== tee) {
            const e = line[line.length - 1];
            addSeg(e, tee, 'branch', horiz(e, tee) + Math.abs(e.elevM - spineElev), { 'tee-branch': 1 });
          }
          branchLines.push({
            id: `BL${++nBL}`,
            roomId: room.id,
            hazard: room.hazard,
            teeNodeId: tee.id,
            headNodeIds: side.map((r) => r.node.id),
            spineCoordM: coordOf(tee)
          });
        }
      } else {
        const dFirst = Math.abs(dot(sub(g[0].node, anchor), db));
        const dLast = Math.abs(dot(sub(g[g.length - 1].node, anchor), db));
        const ordered = dFirst < dLast ? [...g].reverse() : g; // far end first
        const line = ordered.map((r) => r.junction);
        for (let i = 0; i + 1 < line.length; i++) addSeg(line[i], line[i + 1], 'branch', horiz(line[i], line[i + 1]), {});
        const e = line[line.length - 1];
        const dd = dot(sub(e, anchor), db);
        const foot: V2 = { x: e.x - db.x * dd, y: e.y - db.y * dd };
        const tee = teeAt(foot);
        if (tee !== e) addSeg(e, tee, 'arm', Math.abs(dd) + Math.abs(e.elevM - spineElev), { 'elbow-90': 1, 'tee-branch': 1 });
        branchLines.push({
          id: `BL${++nBL}`,
          roomId: room.id,
          hazard: room.hazard,
          teeNodeId: tee.id,
          headNodeIds: ordered.map((r) => r.node.id),
          spineCoordM: coordOf(tee)
        });
      }
    }
  }

  // ── 6/7. Spine extent, feed and cross main ──
  const ts = spineJ.map((e) => e.t);
  const tMin = Math.min(...ts) - SPINE_OVERRUN;
  const tMax = Math.max(...ts) + SPINE_OVERRUN;
  const spineEnds = {
    a: { x: fPos.x + s.x * tMin, y: fPos.y + s.y * tMin },
    b: { x: fPos.x + s.x * tMax, y: fPos.y + s.y * tMax }
  };
  if (!fvOnSpine) addSeg(fNode, fv, 'feed', dist(fPos, fvPos), { 'elbow-90': 1 });
  const pos = spineJ.filter((e) => e.t > 0).sort((x, y) => x.t - y.t);
  const neg = spineJ.filter((e) => e.t < 0).sort((x, y) => y.t - x.t);
  for (const side of [pos, neg]) {
    // connect each outer junction toward its inner neighbour (flow toward F)
    const chain = [fNode, ...side.map((e) => e.node)];
    for (let i = chain.length - 1; i >= 1; i--) addSeg(chain[i], chain[i - 1], 'cross-main', dist(chain[i], chain[i - 1]), {});
  }

  return finish({ a: spineEnds.a, b: spineEnds.b });

  // ── 8. Sizes + output ──
  function finish(ends: { a: V2; b: V2 }): FloorNetwork {
    const out = new Map(segments.map((sg) => [sg.from, sg]));
    const children = new Map<Id, PipeSegment[]>();
    for (const sg of segments) {
      const l = children.get(sg.to) ?? [];
      l.push(sg);
      children.set(sg.to, l);
    }
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const headCount = new Map<Id, number>();
    const stricter = new Map<Id, HazardClass | null>();
    const walk = (id: Id): void => {
      const n = nodeById.get(id)!;
      let cnt = n.kind === 'head' ? 1 : 0;
      let haz: HazardClass | null = n.kind === 'head' && n.hazard !== 'light' ? n.hazard! : null;
      for (const ch of children.get(id) ?? []) {
        walk(ch.from);
        cnt += headCount.get(ch.from)!;
        haz = haz ?? stricter.get(ch.from)!;
      }
      headCount.set(id, cnt);
      stricter.set(id, haz);
    };
    const fvNode = nodes.find((n) => n.kind === 'fcva')!;
    walk(fvNode.id);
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
    mono(fvNode.id);

    const toU = (n: number) => n / mpu;
    return {
      systemId,
      spine: { x1: toU(ends.a.x), y1: toU(ends.a.y), x2: toU(ends.b.x), y2: toU(ends.b.y) },
      nodes: nodes.map((n) => ({ ...n, x: toU(n.x), y: toU(n.y) })),
      segments,
      branchLines,
      metresPerUnit: mpu
    };
  }
}
