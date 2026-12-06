/**
 * Level-canvas overlay of the sprinkler layout and the generated floor piping (sub-project 3), in drawing units.
 * Heads of every sprinkler room are always drawn; the pipes, floor valve, remote area and size tags only while
 * the owner level holds fresh piping. NFPA 13-2019 §10.2 (heads), §28.2 (hydraulic calculation).
 */
import { formatPipeSize } from '../standards/pipeData';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive, SprinklerSystemKind } from '../project/fireProjectTypes';
import type { FloorSystemPiping, HeadOrientation, PipeNode } from './floorTypes';
import { checkRoomHeads, headRulesFor } from './sprinklerLayout';
import { symbolDef } from '../drawing/symbolLibrary';

const VIOLATION_R_M = 0.3;
const TAG_H_M = 0.15;
const MIN_TAG_RUN_M = 0.6;

/** Metres per symbol unit on plans: a 5-unit in-line valve is 0.5 m long, i.e. 5 mm plotted at 1:100. Shared by every plan overlay. */
export const PLAN_UNIT_M = 0.1;

/** First item of the zone control valve assembly sits this far (m) from the floor valve; neighbours are this far apart. */
const TRIM_START_M = 0.9;
const TRIM_GAP_M = 1.1;
const STUB_M = 0.22;
const BRANCH_M = 0.35;
const DRAIN_RUN_M = 0.45;

type P2 = { x: number; y: number };

const HEAD_BLOCK: Record<HeadOrientation, string> = {
  pendent: 'FP-SPK-PENDENT',
  upright: 'FP-SPK-UPRIGHT',
  'dry-pendent': 'FP-SPK-DRYPENDENT',
  'open-upright': 'FP-SPK-OPEN'
};

/** `1½"` from formatPipeSize's `DN40 (1½")`. */
export function sizeTag(nominalIn: number): string {
  const m = /\((.*)\)/.exec(formatPipeSize(nominalIn));
  return m ? m[1] : `${nominalIn}"`;
}


// ─────────────────────────── feed walk and zone control valve assembly ───────────────────────────

interface WalkLeg {
  segId: Id;
  /** Start (FV side) and end (remote side) of the leg, drawing units. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Walk coordinate (m) of the leg's start and end. */
  s0: number;
  s1: number;
}

/** The feed path from the floor valve toward the heads: the feed leg, then the cross main(s) it continues into. */
function feedWalk(sys: FloorSystemPiping, mpu: number): WalkLeg[] {
  const byId = new Map<Id, PipeNode>(sys.nodes.map((n) => [n.id, n]));
  const fv = sys.nodes.find((n) => n.kind === 'fcva');
  const legs: WalkLeg[] = [];
  if (!fv) return legs;
  let cur: PipeNode = fv;
  let s = 0;
  const used = new Set<Id>();
  for (let guard = 0; guard < 8; guard++) {
    const inc = sys.segments.filter((g) => g.to === cur.id && !used.has(g.id) && (g.role === 'feed' || g.role === 'cross-main'));
    if (inc.length === 0) break;
    const len = (g: (typeof inc)[number]): number => {
      const a = byId.get(g.from);
      return a ? Math.hypot(a.x - cur.x, a.y - cur.y) : 0;
    };
    const pick = inc.filter((g) => g.role === 'feed').sort((a, b) => len(b) - len(a))[0] ?? inc.sort((a, b) => len(b) - len(a))[0];
    const a = byId.get(pick.from);
    if (!a || len(pick) < 1e-9) break;
    used.add(pick.id);
    const lm = len(pick) * mpu;
    legs.push({ segId: pick.id, ax: cur.x, ay: cur.y, bx: a.x, by: a.y, s0: s, s1: s + lm });
    s += lm;
    cur = a;
    if (guard === 0 && lm > 6) break; // a long feed leg is enough
  }
  return legs;
}

const rad = (d: number): number => (d * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;
/** Angle folded into (-90, 90] so handwheels and tags stay on the upper side of the pipe. */
const fold180 = (a: number): number => {
  let r = ((a % 180) + 180) % 180;
  if (r > 90) r -= 180;
  return r;
};

interface TrimLayout {
  /** Drawn by floorPipingOverlay: ZCV, FS, PG, ITD and the test and drain line to the drain riser marker. */
  trim: OverlayPrimitive[];
  /** Drawn by riserPlanOverlay (PRV floors only): gauge, PRV, gauge, relief valve on a side branch. */
  prv: OverlayPrimitive[];
  /** Pipe pieces of in-line items to leave out: walk interval (m) per segment. */
  cuts: { segId: Id; s0: number; s1: number }[];
  legs: WalkLeg[];
  /** End of the ITD drain run (the FP-RISER-DN marker); null without trim. */
  drainAt: P2 | null;
}

export function floorPrvOf(p: FireProject, levelId: Id, systemName: string): { setPsi: number } | null {
  const sr = p.generated.riser;
  if (!sr || p.generated.stale) return null;
  return sr.floorValves.find((f) => f.levelId === levelId && f.systemName === systemName)?.prv ?? null;
}

/**
 * Zone control valve assembly along the feed path from the floor valve: ZCV (OS&Y + tamper switch), waterflow switch,
 * gauge on a side stub and the inspector's test and drain on a side branch; on PRV floors (strategy step 3 only) the
 * assembly starts with gauge, PRV, gauge and a relief valve to drain before the ZCV. NFPA 13-2019 §16.9-§16.11.
 */
export function layoutTrim(levelId: Id, sys: FloorSystemPiping, mpu: number, prv: { setPsi: number } | null): TrimLayout {
  const out: TrimLayout = { trim: [], prv: [], cuts: [], legs: feedWalk(sys, mpu), drainAt: null };
  const legs = out.legs;
  const zcvT = sys.trim.find((t) => t.kind === 'control-valve');
  const fsT = sys.trim.find((t) => t.kind === 'flow-switch');
  const pgT = sys.trim.find((t) => t.kind === 'pressure-gauge');
  const tdT = sys.trim.find((t) => t.kind === 'test-drain');
  if (legs.length === 0 || !zcvT || !fsT || !pgT || !tdT) return out;
  const suffix = zcvT.tag.replace(/^ZCV-/, '');
  const u = (m: number): number => m / mpu;
  const sym = (layer: OverlayPrimitive['layer'], block: string, at: P2, rotationDeg: number, attrs: Record<string, string>): OverlayPrimitive => ({
    kind: 'symbol',
    levelId,
    layer,
    block,
    center: { x: at.x, y: at.y },
    rotationDeg,
    attrs,
    sizeM: PLAN_UNIT_M
  });
  const line = (layer: OverlayPrimitive['layer'], a: P2, b: P2): OverlayPrimitive => ({ kind: 'line', levelId, layer, points: [a.x, a.y, b.x, b.y] });
  const total = legs[legs.length - 1].s1;
  out.cuts.push({ segId: legs[0].segId, s0: 0, s1: 0.22 }); // the pipe ends at the floor valve riser symbol

  type Slot = { key: string; half: number };
  const slots: Slot[] = [
    ...(prv ? [{ key: 'PG-IN', half: 0.15 }, { key: 'PRV', half: 0.25 }, { key: 'PG-OUT', half: 0.15 }] : []),
    { key: 'ZCV', half: 0.25 },
    { key: 'FS', half: 0.2 },
    { key: 'PG', half: 0.15 },
    { key: 'ITD', half: 0.25 }
  ];
  // stations along the walk: never straddling a joint, shrinking the gap only when the path is short
  const place = (gap: number, start: number): number[] | null => {
    const res: number[] = [];
    let sM = start;
    for (const sl of slots) {
      for (;;) {
        const leg = legs.find((l) => sM >= l.s0 - 1e-9 && sM <= l.s1 + 1e-9) ?? legs[legs.length - 1];
        if (sM - sl.half < leg.s0 - 1e-9 && leg.s0 > 0) sM = leg.s0 + sl.half + 0.05;
        else if (sM + sl.half > leg.s1 + 1e-9) {
          const next = legs.find((l) => l.s0 >= leg.s1 - 1e-9);
          if (!next) return null;
          sM = next.s0 + sl.half + 0.05;
        } else break;
      }
      res.push(sM);
      sM += gap;
    }
    return res[res.length - 1] + slots[slots.length - 1].half <= total + 1e-9 ? res : null;
  };
  let stations: number[] | null = null;
  for (const [gap, start] of [[TRIM_GAP_M, TRIM_START_M], [0.9, 0.7], [0.8, 0.6]] as const) {
    stations = place(gap, start);
    if (stations) break;
  }
  if (!stations) return out;

  const frame = (sM: number): { pt: P2; dirDeg: number; r: number; up: P2; leg: WalkLeg } => {
    const leg = legs.find((l) => sM <= l.s1 + 1e-9) ?? legs[legs.length - 1];
    const t = leg.s1 > leg.s0 ? (sM - leg.s0) / (leg.s1 - leg.s0) : 0;
    const dirDeg = deg(Math.atan2(leg.by - leg.ay, leg.bx - leg.ax));
    const r = fold180(dirDeg);
    return { pt: { x: leg.ax + (leg.bx - leg.ax) * t, y: leg.ay + (leg.by - leg.ay) * t }, dirDeg, r, up: { x: -Math.sin(rad(r)), y: Math.cos(rad(r)) }, leg };
  };
  const lenOf = (block: string): number => {
    const xs = symbolDef(block).ports.map((q) => q.x);
    return ((Math.max(...xs) - Math.min(...xs)) * PLAN_UNIT_M);
  };
  const inline = (key: string, sM: number, block: string, flowDir: boolean, attrs: Record<string, string>, into: OverlayPrimitive[]): void => {
    const f = frame(sM);
    into.push(sym('FP-VALVE', block, f.pt, flowDir ? f.dirDeg : f.r, attrs));
    const half = lenOf(block) / 2;
    out.cuts.push({ segId: f.leg.segId, s0: sM - half, s1: sM + half });
    void key;
  };
  const add = (key: string): number => stations![slots.findIndex((x) => x.key === key)];
  const feedSize = sizeTag(zcvT.sizeIn);

  const gaugeStub = (sM: number, tag: string, into: OverlayPrimitive[], layer: OverlayPrimitive['layer'] = 'FP-VALVE'): void => {
    const f = frame(sM);
    const tip = { x: f.pt.x + f.up.x * u(STUB_M), y: f.pt.y + f.up.y * u(STUB_M) };
    into.push(line('FP-PIPE-BRANCH', f.pt, tip));
    into.push(sym(layer, 'FP-DEV-PG', tip, f.r, { TAG: tag, SIZE: '1/4"', REMARKS: '0-300 PSI' }));
  };

  if (prv) {
    const sIn = add('PG-IN');
    const sPrv = add('PRV');
    const sOut = add('PG-OUT');
    gaugeStub(sIn, `PG-${suffix}-IN`, out.prv);
    inline('PRV', sPrv, 'FP-VLV-PRV', true, { TAG: `PRV-${suffix}`, SIZE: feedSize, REMARKS: `SET ${prv.setPsi} PSI` }, out.prv);
    gaugeStub(sOut, `PG-${suffix}-OUT`, out.prv);
    // relief valve on a side branch below the pipe at the PRV outlet, discharging to drain
    const f = frame(sOut);
    const down = { x: -f.up.x, y: -f.up.y };
    const b = { x: f.pt.x + down.x * u(BRANCH_M), y: f.pt.y + down.y * u(BRANCH_M) };
    const o = { x: b.x + down.x * u(0.375), y: b.y + down.y * u(0.375) };
    const th = f.r - 90;
    out.prv.push(line('FP-PIPE-BRANCH', f.pt, b));
    out.prv.push(line('FP-PIPE-BRANCH', b, o));
    out.prv.push(sym('FP-VALVE', 'FP-VLV-RLF', o, th, { TAG: `RV-${suffix}`, SIZE: sizeTag(0.5), REMARKS: 'SET 175 PSI' }));
    const dd = { x: Math.cos(rad(th - 90)), y: Math.sin(rad(th - 90)) };
    const d0 = { x: o.x + dd.x * u(0.425), y: o.y + dd.y * u(0.425) };
    const d1 = { x: d0.x + dd.x * u(0.3), y: d0.y + dd.y * u(0.3) };
    out.prv.push(line('FP-PIPE-DRAIN', d0, d1));
    out.prv.push(sym('FP-PIPE-DRAIN', 'FP-RISER-DN', d1, 0, { TAG: '' }));
    out.prv.push({ kind: 'text', levelId, layer: 'FP-PIPE-DRAIN', center: { x: d1.x + dd.x * u(1.0), y: d1.y + dd.y * u(1.0) }, text: 'TO DRAIN', height: u(0.14) });
  }

  inline('ZCV', add('ZCV'), 'FP-VLV-OSY-TS', false, { TAG: zcvT.tag, SIZE: feedSize, REMARKS: 'SUPERVISED OPEN' }, out.trim);
  inline('FS', add('FS'), 'FP-DEV-FS', false, { TAG: fsT.tag, SIZE: sizeTag(fsT.sizeIn) }, out.trim);
  gaugeStub(add('PG'), pgT.tag, out.trim);

  // inspector's test and drain: branch to the left of the flow, drain run forward, then down to the drain riser marker
  {
    const sT = add('ITD');
    const f = frame(sT);
    const left = { x: -Math.sin(rad(f.dirDeg)), y: Math.cos(rad(f.dirDeg)) };
    const b = { x: f.pt.x + left.x * u(BRANCH_M), y: f.pt.y + left.y * u(BRANCH_M) };
    const o = { x: b.x + left.x * u(0.25), y: b.y + left.y * u(0.25) };
    const th = f.dirDeg + 90;
    out.trim.push(line('FP-PIPE-BRANCH', f.pt, b));
    out.trim.push(line('FP-PIPE-BRANCH', b, o));
    out.trim.push(sym('FP-VALVE', 'FP-VLV-ITD', o, th, { TAG: tdT.tag, SIZE: sizeTag(tdT.sizeIn), REMARKS: `ORIFICE K ${tdT.reference.match(/K ([\d.]+)/)?.[1] ?? ''}`.trim() }));
    const dd = { x: Math.cos(rad(th - 90)), y: Math.sin(rad(th - 90)) };
    const d0 = { x: o.x + dd.x * u(0.7), y: o.y + dd.y * u(0.7) };
    const d1 = { x: d0.x + dd.x * u(DRAIN_RUN_M), y: d0.y + dd.y * u(DRAIN_RUN_M) };
    out.trim.push(line('FP-PIPE-DRAIN', d0, d1));
    out.trim.push(sym('FP-PIPE-DRAIN', 'FP-RISER-DN', d1, 0, { TAG: '' }));
    out.trim.push({ kind: 'text', levelId, layer: 'FP-PIPE-DRAIN', center: { x: d1.x + dd.x * u(1.2), y: d1.y + dd.y * u(1.2) }, text: 'TO DRAIN RISER', height: u(0.14) });
    out.drainAt = d1;
  }
  return out;
}

/** Heads of every room of a level with the head symbol of their orientation. Head labels come from the floor piping nodes. */
export function floorPipingOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const out: OverlayPrimitive[] = [];
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const fp = owner.generated.floorPiping && !owner.generated.stale ? owner.generated.floorPiping : null;
  const headNodes = new Map<string, PipeNode>();
  for (const sys of fp?.systems ?? []) for (const n of sys.nodes) if (n.kind === 'head') headNodes.set(`${Math.round(n.x * 1000)},${Math.round(n.y * 1000)}`, n);
  let seq = 0;

  for (const room of rl.rooms) {
    if (room.protection !== 'sprinkler') continue;
    const sys0 = room.systemId ? rl.systems.find((s) => s.id === room.systemId) : undefined;
    const type: SprinklerSystemKind | null = sys0 && sys0.kind === 'sprinkler' ? sys0.systemType : null;
    const rules = headRulesFor(room, type, p.settings);
    for (const h of room.sprinklers) {
      seq++;
      const node = headNodes.get(`${Math.round(h.x * 1000)},${Math.round(h.y * 1000)}`);
      out.push({
        kind: 'symbol',
        levelId,
        layer: 'FP-SPKR',
        block: HEAD_BLOCK[rules.orientation],
        center: { x: h.x, y: h.y },
        rotationDeg: 0,
        sizeM: PLAN_UNIT_M,
        attrs: {
          TAG: node?.label ?? `H${seq}`,
          SIZE: '1/2"',
          K: String(node?.k ?? rules.k),
          TEMP: rules.tempRating === 'intermediate' ? 'INTERMEDIATE 200F' : 'ORDINARY 155F',
          ORIENT: rules.orientation
        }
      });
    }
    const viol = checkRoomHeads(room, room.sprinklers, mpu, headRulesFor(room, type, p.settings));
    const bad = new Set(viol.flatMap((v) => v.headIds));
    for (const h of room.sprinklers) {
      if (bad.has(h.id)) {
        out.push({ kind: 'circle', levelId, layer: 'FP-CHECK', center: { x: h.x, y: h.y }, radius: u(VIOLATION_R_M) });
      }
    }
  }

  if (!fp) return out;
  const own = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;

  for (const sys of fp.systems) {
    const byId = new Map<Id, PipeNode>(sys.nodes.map((n) => [n.id, n]));
    const systemName = own.systems.find((x) => x.id === sys.systemId)?.name ?? sys.systemId;
    const lay = layoutTrim(levelId, sys, mpu, floorPrvOf(p, levelId, systemName));
    const cutsOf = (segId: Id): { s0: number; s1: number }[] => lay.cuts.filter((c) => c.segId === segId);
    for (const seg of sys.segments) {
      if (seg.role === 'drop') continue;
      const a = byId.get(seg.from);
      const b = byId.get(seg.to);
      if (!a || !b) continue;
      const main = seg.role === 'feed' || seg.role === 'cross-main';
      const layer = main ? 'FP-PIPE-MAIN' : 'FP-PIPE-BRANCH';
      const cuts = cutsOf(seg.id);
      const leg = lay.legs.find((l) => l.segId === seg.id);
      // pieces of the pipe in walk order (b = FV side → a), the in-line items' port spans removed
      let pieces: [P2, P2][] = [[{ x: b.x, y: b.y }, { x: a.x, y: a.y }]];
      if (cuts.length > 0 && leg) {
        const L = leg.s1 - leg.s0;
        const at = (s: number): P2 => ({ x: leg.ax + ((leg.bx - leg.ax) * (s - leg.s0)) / L, y: leg.ay + ((leg.by - leg.ay) * (s - leg.s0)) / L });
        pieces = [];
        let cursor = leg.s0;
        for (const c of [...cuts].sort((x, y) => x.s0 - y.s0)) {
          if (c.s0 > cursor + 1e-6) pieces.push([at(cursor), at(c.s0)]);
          cursor = Math.max(cursor, c.s1);
        }
        if (leg.s1 > cursor + 1e-6) pieces.push([at(cursor), at(leg.s1)]);
      }
      let best: [P2, P2] | null = null;
      let bestLen = 0;
      for (const [pa, pb] of pieces) {
        out.push({ kind: 'line', levelId, layer, points: [pa.x, pa.y, pb.x, pb.y] });
        const l = Math.hypot(pb.x - pa.x, pb.y - pa.y);
        if (l > bestLen) {
          bestLen = l;
          best = [pa, pb];
        }
      }
      if (best && bestLen * mpu >= MIN_TAG_RUN_M) {
        out.push({
          kind: 'text',
          levelId,
          layer: 'FP-SIZE',
          center: { x: (best[0].x + best[1].x) / 2, y: (best[0].y + best[1].y) / 2 },
          text: sizeTag(seg.nominalIn),
          height: u(TAG_H_M)
        });
      }
    }
    out.push(...lay.trim);
    for (const n of sys.nodes) {
      if (n.kind !== 'fcva') continue;
      out.push({ kind: 'symbol', levelId, layer: 'FP-VALVE', block: 'FP-RISER-THRU', center: { x: n.x, y: n.y }, rotationDeg: 0, sizeM: PLAN_UNIT_M, attrs: { TAG: '', SIZE: '', REMARKS: 'FLOOR VALVE RISER' } });
      out.push({ kind: 'text', levelId, layer: 'FP-VALVE', center: { x: n.x, y: n.y - u(0.42) }, text: 'FV', height: u(TAG_H_M * 1.2) });
    }
    if (sys.remoteArea.polygon.length >= 6) {
      out.push({ kind: 'polygon', levelId, layer: 'FP-REMOTE', points: sys.remoteArea.polygon, dashed: true });
    }
  }
  return out;
}
