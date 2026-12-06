/**
 * Sub-project 5 — FM-200 (HFC-227ea, NFPA 2001-2018) and CO2 (NFPA 12-2018) total-flooding design per room.
 * Spec: docs/superpowers/specs/2026-12-05-fire-gaseous-agents-design.md
 * Pure functions; coordinates in drawing units of the owner level, everything else in SI.
 */
import type { DesignCheck } from '../fpTypes';
import { roomFrame } from '../floor/sprinklerLayout';
import type { RoomFrame } from '../floor/floorTypes';
import { FireProjectError, resolveLevel } from '../project/fireProjectModel';
import type { FireProject, FloorFinishedHook, Id, Room } from '../project/fireProjectTypes';
import { pointInPolygon, polygonAreaM2, polygonBounds } from '../project/levelGeometry';
import { findRoomType } from '../project/roomTypes';
import type { AgentCylinders, AgentFireClass, AgentKind, AgentNozzle, AgentPipe, AgentRoomDesign, Co2Hazard } from './agentTypes';

// ─────────────────────────────── Constants (editable) ───────────────────────────────

const FT_M = 0.3048;
const EPS = 1e-9;

/** NFPA 2001-2018 §5.5.3.3 altitude correction: [altitude m, factor]. */
const ALTITUDE_TABLE: [number, number][] = [
  [-920, 1.11], [-610, 1.07], [-305, 1.04], [0, 1.0], [305, 0.96], [610, 0.93], [915, 0.89],
  [1220, 0.86], [1525, 0.82], [1830, 0.78], [2135, 0.75], [2440, 0.72], [2745, 0.69], [3050, 0.66]
];

const FM_EC = { A: 5.2, B: 6.7 } as const;
const FM_FACTOR = { A: 1.2, B: 1.3, C: 1.35 } as const;
const FM_NOAEL = 9;
const FM_LOAEL = 10.5;
const FM_DISCHARGE_S = 10;
const FM_CYLINDER_SIZES_L = [10, 20, 40, 80, 120, 180];
const FM_FILL_MIN = 0.5;
const FM_FILL_MAX = 1.15;
const FM_CELL_M = 9.75;
const FM_TIER_M = 4.88;
const NOZZLE_BELOW_CEILING_M = 0.3;

const CO2_CYLINDER_KG = 45.4;
const CO2_CYLINDER_L = 68;
const CO2_CELL_M = 7.5;
const CO2_TIER_M = 5.0;
const CO2_SURFACE_S = 60;
const CO2_DEEP_S = 420;
const CO2_LOW_PRESSURE_KG = 2000;

const BANK_INSET_M = 0.6;
/** Estimate limit for the pipe run from the cylinder bank to the farthest nozzle (the listed flow calculation governs). */
const MAX_PIPE_RUN_M = 30;

/** Estimating tables: nominal size (in) → capacity. FM-200 kg/s, CO2 kg/min. */
const FM_PIPE_TABLE: [number, number][] = [[0.5, 1.2], [0.75, 2.3], [1, 3.6], [1.25, 6.4], [1.5, 8.6], [2, 14.1], [2.5, 20.4], [3, 31.8], [4, 54.5]];
const CO2_PIPE_TABLE: [number, number][] = [[0.5, 65], [0.75, 115], [1, 205], [1.25, 410], [1.5, 590], [2, 1100], [2.5, 1700], [3, 2700], [4, 4800]];

/** NFPA 12-2018 Table 5.3.3(b): [max volume m³, factor kg/m³, minimum kg | null]. */
const CO2_SURFACE_TABLE: [number, number, number | null][] = [
  [3.96, 1.15, null], [14.15, 1.07, 4.5], [45.3, 1.01, 15.1], [127.4, 0.9, 45.4], [1415, 0.8, 113.5], [Infinity, 0.77, 1135]
];

const up1 = (v: number): number => Math.ceil(v * 10 - 1e-9) / 10;
const r3 = (v: number): number => Math.round(v * 1e3) / 1e3;

// ─────────────────────────────── Tables ───────────────────────────────

/** NFPA 2001-2018 §5.5.3.3 / NFPA 12-2018 §5.3.5 altitude correction factor, linear interpolation, clamped. */
export function altitudeFactor(altitudeM: number): number {
  const first = ALTITUDE_TABLE[0];
  const last = ALTITUDE_TABLE[ALTITUDE_TABLE.length - 1];
  if (altitudeM <= first[0]) return first[1];
  if (altitudeM >= last[0]) return last[1];
  for (let i = 0; i < ALTITUDE_TABLE.length; i++) {
    const [m, f] = ALTITUDE_TABLE[i];
    if (altitudeM === m) return f;
    if (altitudeM < m) {
      const [m0, f0] = ALTITUDE_TABLE[i - 1];
      return f0 + ((f - f0) * (altitudeM - m0)) / (m - m0);
    }
  }
  return last[1];
}

/** NFPA 2001-2018 §5.5.1: S = 0.1269 + 0.000513 T, m³/kg, T in °C. */
export function hfc227eaSpecificVolume(tempC: number): number {
  return 0.1269 + 0.000513 * tempC;
}

// ─────────────────────────────── Room frame helpers ───────────────────────────────

function fromFrame(f: RoomFrame, u: number, v: number): { x: number; y: number } {
  const c = Math.cos(f.angleRad);
  const s = Math.sin(f.angleRad);
  const uu = u / f.metresPerUnit;
  const vv = v / f.metresPerUnit;
  return { x: f.origin.x + uu * c - vv * s, y: f.origin.y + uu * s + vv * c };
}

function toFrame(f: RoomFrame, x: number, y: number): [number, number] {
  const c = Math.cos(f.angleRad);
  const s = Math.sin(f.angleRad);
  const dx = x - f.origin.x;
  const dy = y - f.origin.y;
  return [(dx * c + dy * s) * f.metresPerUnit, (-dx * s + dy * c) * f.metresPerUnit];
}

function areaCentroid(poly: number[]): { x: number; y: number } {
  const n = poly.length / 2;
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const cr = poly[2 * i] * poly[2 * j + 1] - poly[2 * j] * poly[2 * i + 1];
    a += cr;
    cx += (poly[2 * i] + poly[2 * j]) * cr;
    cy += (poly[2 * i + 1] + poly[2 * j + 1]) * cr;
  }
  if (Math.abs(a) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += poly[2 * i];
      sy += poly[2 * i + 1];
    }
    return { x: sx / n, y: sy / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

interface PlanPoint {
  u: number;
  v: number;
}

/** Nozzle plan grid in the room frame: smallest nx·ny with cells ≤ cellM (ties → squarer cells), centred like sprinklers. */
function nozzleGrid(room: Room, frame: RoomFrame, cellM: number): PlanPoint[] {
  let bestNx = 1;
  let bestNy = 1;
  let bestN = Infinity;
  let bestDiff = Infinity;
  for (let nx = 1; nx <= 200; nx++) {
    const sx = frame.lengthU / nx;
    if (sx > cellM + EPS) continue;
    for (let ny = 1; ny <= 200; ny++) {
      const sy = frame.lengthV / ny;
      if (sy > cellM + EPS) continue;
      const total = nx * ny;
      const diff = Math.abs(sx - sy);
      if (total < bestN || (total === bestN && diff < bestDiff - 1e-12)) {
        bestN = total;
        bestDiff = diff;
        bestNx = nx;
        bestNy = ny;
      }
    }
  }
  if (bestN === Infinity) {
    bestNx = Math.max(1, Math.min(200, Math.ceil(frame.lengthU / cellM)));
    bestNy = Math.max(1, Math.min(200, Math.ceil(frame.lengthV / cellM)));
  }
  const sx = frame.lengthU / bestNx;
  const sy = frame.lengthV / bestNy;
  const pts: PlanPoint[] = [];
  for (let j = 0; j < bestNy; j++) {
    for (let i = 0; i < bestNx; i++) {
      const u = (i + 0.5) * sx;
      const v = (j + 0.5) * sy;
      const d = fromFrame(frame, u, v);
      if (pointInPolygon(d.x, d.y, room.polygon)) pts.push({ u, v });
    }
  }
  if (pts.length === 0) {
    // L-shaped room whose grid cells all fall outside: the in-room point nearest the frame centre
    let best: PlanPoint | null = null;
    let bd = Infinity;
    const step = 0.25;
    for (let v = step / 2; v < frame.lengthV; v += step) {
      for (let u = step / 2; u < frame.lengthU; u += step) {
        const d = fromFrame(frame, u, v);
        if (!pointInPolygon(d.x, d.y, room.polygon)) continue;
        const dist = Math.hypot(u - frame.lengthU / 2, v - frame.lengthV / 2);
        if (dist < bd) {
          bd = dist;
          best = { u, v };
        }
      }
    }
    if (best) pts.push(best);
    else {
      const c = areaCentroid(room.polygon);
      const [u, v] = toFrame(frame, c.x, c.y);
      pts.push({ u, v });
    }
  }
  return pts;
}

// ─────────────────────────────── Pipe estimate ───────────────────────────────

function pipeSize(flow: number, table: [number, number][]): number {
  for (const [size, cap] of table) if (flow <= cap + 1e-9) return size;
  return table[table.length - 1][0];
}

interface Routed {
  pipes: AgentPipe[];
  oversize: boolean;
}

/**
 * Connector from the cylinders to the centreline of the nozzle grid, trunk along u, branches along v. Segment flow =
 * the sum of the downstream nozzle flows (every tier of a plan position hangs on the same drop).
 */
function routePipes(
  frame: RoomFrame,
  cyl: { u: number; v: number },
  pts: PlanPoint[],
  flowPerPoint: number,
  table: [number, number][]
): Routed {
  const pipes: AgentPipe[] = [];
  let oversize = false;
  const maxCap = table[table.length - 1][1];
  const P = (u: number, v: number): { x: number; y: number } => {
    const d = fromFrame(frame, u, v);
    return { x: r3(d.x), y: r3(d.y) };
  };
  const seg = (a: PlanPoint, b: PlanPoint, flow: number, first?: { x: number; y: number }): void => {
    if (Math.hypot(a.u - b.u, a.v - b.v) < 1e-6) return;
    const p1 = first ?? P(a.u, a.v);
    const p2 = P(b.u, b.v);
    if (flow > maxCap + 1e-9) oversize = true;
    pipes.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, sizeIn: pipeSize(flow, table), flow });
  };
  const vs = pts.map((q) => q.v);
  const vc = (Math.min(...vs) + Math.max(...vs)) / 2;
  const cylPt = P(cyl.u, cyl.v);
  const total = flowPerPoint * pts.length;

  const tap: PlanPoint = { u: cyl.u, v: vc };
  seg({ u: cyl.u, v: cyl.v }, tap, total, cylPt);

  // columns by u
  const cols = new Map<string, { u: number; pts: PlanPoint[] }>();
  for (const q of pts) {
    const k = q.u.toFixed(6);
    const c = cols.get(k) ?? { u: q.u, pts: [] };
    c.pts.push(q);
    cols.set(k, c);
  }
  const all = [...cols.values()].sort((a, b) => a.u - b.u);
  const right = all.filter((c) => c.u > cyl.u + 1e-6);
  const left = all.filter((c) => c.u < cyl.u - 1e-6).reverse();
  const atTap = all.filter((c) => Math.abs(c.u - cyl.u) <= 1e-6);

  const branches = (col: { u: number; pts: PlanPoint[] }): void => {
    const up = col.pts.filter((q) => q.v > vc + 1e-6).sort((a, b) => a.v - b.v);
    const dn = col.pts.filter((q) => q.v < vc - 1e-6).sort((a, b) => b.v - a.v);
    for (const chain of [up, dn]) {
      let prev: PlanPoint = { u: col.u, v: vc };
      chain.forEach((q, i) => {
        seg(prev, q, flowPerPoint * (chain.length - i));
        prev = q;
      });
    }
  };
  const run = (chain: { u: number; pts: PlanPoint[] }[]): void => {
    let prev: PlanPoint = tap;
    chain.forEach((col, i) => {
      const down = chain.slice(i).reduce((a, c) => a + c.pts.length, 0) * flowPerPoint;
      const here: PlanPoint = { u: col.u, v: vc };
      seg(prev, here, down);
      branches(col);
      prev = here;
    });
  };
  for (const c of atTap) branches(c);
  run(right);
  run(left);
  return { pipes, oversize };
}

// ─────────────────────────────── Cylinders ───────────────────────────────

function chooseFm200Cylinders(w: number): { cyl: AgentCylinders; inRange: boolean } {
  for (let n = 1; n <= 200; n++) {
    const fill = up1(w / n);
    for (const size of FM_CYLINDER_SIZES_L) {
      const dens = fill / size;
      if (dens >= FM_FILL_MIN - EPS && dens <= FM_FILL_MAX + EPS) {
        return { cyl: { count: n, sizeL: size, fillKgEach: fill, fillDensityKgL: dens, label: `${n} × ${size} L FM-200, ${fill.toFixed(1)} kg each, 25 bar N₂` }, inRange: true };
      }
    }
  }
  // quantity below the smallest cylinder's minimum fill: one smallest cylinder
  const fill = up1(w);
  const size = FM_CYLINDER_SIZES_L[0];
  return { cyl: { count: 1, sizeL: size, fillKgEach: fill, fillDensityKgL: fill / size, label: `1 × ${size} L FM-200, ${fill.toFixed(1)} kg each, 25 bar N₂` }, inRange: false };
}

// ─────────────────────────────── Design ───────────────────────────────

function co2HazardFor(roomTypeId: string): { hazard: Co2Hazard; text: string; basePct: number } {
  switch (roomTypeId) {
    case 'generator':
      return { hazard: 'surface', text: 'Surface fire — diesel', basePct: 34 };
    case 'transformer':
      return { hazard: 'surface', text: 'Surface fire — transformer oil', basePct: 34 };
    case 'electrical':
    case 'data-center':
    case 'telecom':
    case 'control-room':
      return { hazard: 'dry-electrical', text: 'Deep-seated fire — dry electrical', basePct: 50 };
    case 'archive':
      return { hazard: 'record-storage', text: 'Deep-seated fire — record storage', basePct: 65 };
    default:
      return { hazard: 'surface', text: 'Surface fire', basePct: 34 };
  }
}

const f1 = (v: number): string => v.toFixed(1);

export function designAgentRoom(p: FireProject, levelId: Id, roomId: Id): AgentRoomDesign {
  const rl = resolveLevel(p, levelId);
  const room = rl.rooms.find((r) => r.id === roomId);
  if (!room) throw new FireProjectError(`Unknown room "${roomId}" on level "${rl.level.name}".`);
  if (room.protection !== 'clean-agent-fm200' && room.protection !== 'co2') {
    throw new FireProjectError(`Room "${room.name}" is not protected by FM-200 or CO2.`);
  }
  const agent: AgentKind = room.protection === 'co2' ? 'co2' : 'fm200';
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const o = room.agentOverrides ?? {};
  const rt = findRoomType(room.roomTypeId);
  const normallyOccupied = o.normallyOccupied ?? rt?.normallyOccupied ?? true;
  const altM = p.settings.siteElevationFt * FT_M;
  const CF = altitudeFactor(altM);
  const areaM2 = polygonAreaM2(room.polygon, mpu);
  const heightM = room.ceilingHeightM;
  const V = areaM2 * heightM;
  const minT = o.minTempC ?? 20;
  const maxT = o.maxTempC ?? 30;

  // ───────── quantity ─────────
  let fireClass: AgentFireClass | null = null;
  let co2Hazard: Co2Hazard | null = null;
  let hazardText: string;
  let designPct: number;
  let S: number | null = null;
  let volumeFactor: number | null = null;
  let minQty: number | null = null;
  let mcf: number | null = null;
  let W: number;
  let quantityDetail: string;

  if (agent === 'fm200') {
    fireClass = o.fireClass ?? (rt?.classC ? 'C' : 'A');
    const minPct = fireClass === 'C' ? FM_EC.A * FM_FACTOR.C : fireClass === 'B' ? FM_EC.B * FM_FACTOR.B : FM_EC.A * FM_FACTOR.A;
    designPct = Math.max(minPct, o.designConcentrationPct ?? 0);
    hazardText = fireClass === 'C' ? 'Class C — energized electrical' : fireClass === 'B' ? 'Class B — flammable liquids' : 'Class A — ordinary combustibles';
    S = hfc227eaSpecificVolume(minT);
    W = up1(((CF * V) / S) * (designPct / (100 - designPct)));
    quantityDetail = `W = CF × V/S × C/(100 − C) = ${CF.toFixed(3)} × ${f1(V)} m³ / ${S.toFixed(5)} m³/kg × ${designPct.toFixed(2)}/${(100 - designPct).toFixed(2)} = ${f1(W)} kg (S at ${minT} °C, Class ${fireClass} minimum ${minPct.toFixed(2)} %).`;
  } else {
    const h = co2HazardFor(room.roomTypeId);
    co2Hazard = h.hazard;
    hazardText = h.text;
    designPct = Math.max(h.basePct, o.designConcentrationPct ?? 0);
    mcf = designPct > h.basePct + EPS ? Math.log(1 / (1 - designPct / 100)) / Math.log(1 / (1 - h.basePct / 100)) : 1;
    if (h.hazard === 'surface') {
      const row = CO2_SURFACE_TABLE.find((r) => V <= r[0])!;
      volumeFactor = row[1];
      minQty = row[2];
    } else if (h.hazard === 'dry-electrical') {
      if (V <= 56.6) {
        volumeFactor = 1.6;
        minQty = null;
      } else {
        volumeFactor = 1.33;
        minQty = 91;
      }
    } else {
      volumeFactor = 2.0;
      minQty = null;
    }
    const base = Math.max(V * volumeFactor, minQty ?? 0);
    W = up1(CF * base * mcf);
    const tbl = h.hazard === 'surface' ? 'Table 5.3.3(b)' : 'Table 5.4.2.1';
    quantityDetail = `W = CF × max(V × factor, min) × MCF = ${CF.toFixed(3)} × max(${f1(V)} m³ × ${volumeFactor} kg/m³, ${minQty ?? 0} kg) × ${mcf.toFixed(3)} = ${f1(W)} kg (${tbl}, design concentration ${designPct.toFixed(0)} %).`;
  }

  // ───────── cylinders ─────────
  let cylinders: AgentCylinders;
  let inRange = true;
  let supplied: number;
  let reserve: number | null = null;
  if (agent === 'fm200') {
    const c = chooseFm200Cylinders(W);
    cylinders = c.cyl;
    inRange = c.inRange;
    supplied = cylinders.count * cylinders.fillKgEach;
  } else {
    const count = Math.max(1, Math.ceil(W / CO2_CYLINDER_KG - 1e-9));
    cylinders = {
      count,
      sizeL: CO2_CYLINDER_L,
      fillKgEach: CO2_CYLINDER_KG,
      fillDensityKgL: CO2_CYLINDER_KG / CO2_CYLINDER_L,
      label: `${count} × ${CO2_CYLINDER_KG} kg CO2 high-pressure`
    };
    supplied = count * CO2_CYLINDER_KG;
    reserve = count;
  }

  // ───────── concentrations ─────────
  let maxPct = designPct;
  if (agent === 'fm200') {
    const x = (supplied / CF) * hfc227eaSpecificVolume(maxT) / V;
    maxPct = (100 * x) / (1 + x);
  }

  // ───────── nozzles ─────────
  const frame = roomFrame(room.polygon, mpu);
  const cellM = agent === 'fm200' ? FM_CELL_M : CO2_CELL_M;
  const autoPts = nozzleGrid(room, frame, cellM);
  // user-moved nozzles replace grid point i on every tier (drawing units → room frame)
  const moves = o.nozzleMoves ?? {};
  const pts: PlanPoint[] = autoPts.map((q, i) => {
    const m = moves[String(i)];
    if (!m) return q;
    const [mu, mv] = toFrame(frame, m.x, m.y);
    return { u: mu, v: mv };
  });
  const tiers = Math.max(1, Math.ceil(heightM / (agent === 'fm200' ? FM_TIER_M : CO2_TIER_M) - 1e-9));
  const nozzles: AgentNozzle[] = [];
  let k = 0;
  for (let t = 1; t <= tiers; t++) {
    const elevM = Math.max(0, heightM - ((t - 1) * heightM) / tiers - NOZZLE_BELOW_CEILING_M);
    for (const q of pts) {
      const d = fromFrame(frame, q.u, q.v);
      k++;
      nozzles.push({ id: `${room.id}-n${k}`, x: r3(d.x), y: r3(d.y), tier: t, elevM: Math.round(elevM * 1e6) / 1e6 });
    }
  }
  const N = nozzles.length;

  // ───────── discharge ─────────
  let dischargeS: number;
  let flowUnit: 'kg/s' | 'kg/min';
  let nozzleFlow: number;
  if (agent === 'fm200') {
    dischargeS = FM_DISCHARGE_S;
    flowUnit = 'kg/s';
    nozzleFlow = supplied / FM_DISCHARGE_S / N;
  } else if (co2Hazard === 'surface') {
    dischargeS = CO2_SURFACE_S;
    flowUnit = 'kg/min';
    nozzleFlow = supplied / 1 / N;
  } else {
    dischargeS = CO2_DEEP_S;
    flowUnit = 'kg/min';
    nozzleFlow = (supplied * Math.log(1 / 0.7)) / Math.log(100 / (100 - designPct)) / 2 / N;
  }

  // ───────── cylinder bank and pipes ─────────
  const cent = areaCentroid(room.polygon);
  const ins = Math.min(BANK_INSET_M, frame.lengthU / 2, frame.lengthV / 2);
  const corners: [number, number][] = [[ins, ins], [frame.lengthU - ins, ins], [frame.lengthU - ins, frame.lengthV - ins], [ins, frame.lengthV - ins]];
  let target = corners[0];
  if (rl.stairAreas.length > 0) {
    let bestStair = rl.stairAreas[0];
    let bd = Infinity;
    for (const s of rl.stairAreas) {
      const c = areaCentroid(s.polygon);
      const d = Math.hypot(c.x - cent.x, c.y - cent.y);
      if (d < bd) {
        bd = d;
        bestStair = s;
      }
    }
    const sc = areaCentroid(bestStair.polygon);
    let bc = Infinity;
    for (const c of corners) {
      const d0 = fromFrame(frame, c[0], c[1]);
      const d = Math.hypot(d0.x - sc.x, d0.y - sc.y);
      if (d < bc) {
        bc = d;
        target = c;
      }
    }
  }
  let cyl = { u: target[0], v: target[1] };
  const cd = fromFrame(frame, cyl.u, cyl.v);
  if (o.cylinderAt) {
    const [cu, cv] = toFrame(frame, o.cylinderAt.x, o.cylinderAt.y);
    cyl = { u: cu, v: cv };
  } else if (!pointInPolygon(cd.x, cd.y, room.polygon)) {
    const [cu, cv] = toFrame(frame, cent.x, cent.y);
    cyl = { u: cu, v: cv };
  }
  const cylinderAt = (() => {
    const d = fromFrame(frame, cyl.u, cyl.v);
    return { x: r3(d.x), y: r3(d.y) };
  })();
  const tbl = agent === 'fm200' ? FM_PIPE_TABLE : CO2_PIPE_TABLE;
  const routed = routePipes(frame, cyl, pts, nozzleFlow * tiers, tbl);

  // ───────── checks ─────────
  const checks: DesignCheck[] = [];
  const push = (id: string, title: string, reference: string, status: DesignCheck['status'], detail: string): void => {
    checks.push({ id, title, reference, status, detail });
  };
  if (agent === 'co2') {
    if (normallyOccupied) {
      push('co2-occupancy', 'CO2 total flooding in an occupied space', 'NFPA 12-2018 §4.3 (personnel safety)', 'fail',
        'The enclosure is normally occupied: total-flooding CO2 must not be used. Use a clean agent (FM-200, NFPA 2001) instead.');
    } else {
      push('co2-occupancy', 'CO2 total flooding in an unoccupied space', 'NFPA 12-2018 §4.3 (personnel safety)', 'pass',
        'Normally unoccupied enclosure. Required safety features: lockout valve, pneumatic pre-discharge time delay of at least 20 s, pre-discharge alarms, odorizer and warning signs.');
    }
  }
  const stdRef = agent === 'fm200' ? 'NFPA 2001-2018 Ch. 4' : 'NFPA 12-2018 Ch. 4';
  // nozzles inside the enclosure
  const outsideN = pts.map((q) => fromFrame(frame, q.u, q.v)).filter((q) => !pointInPolygon(q.x, q.y, room.polygon));
  checks.push({
    id: 'agent-nozzle-inside',
    title: 'Nozzles inside the enclosure',
    reference: `${stdRef} (nozzles installed per their listing)`,
    status: outsideN.length === 0 ? 'pass' : 'fail',
    detail: outsideN.length === 0
      ? `All ${pts.length} nozzle position${pts.length === 1 ? '' : 's'} lie inside the enclosure.`
      : `${outsideN.length} of ${pts.length} nozzle position${pts.length === 1 ? '' : 's'} lie outside the enclosure polygon: a nozzle must discharge into the protected volume.`,
    ...(outsideN.length > 0 ? { location: { x: r3(outsideN[0].x), y: r3(outsideN[0].y) } } : {})
  });
  // plan coverage: every enclosure point within the listed coverage radius (half the diagonal of the listing cell) of a nozzle
  {
    const radiusM = (cellM * Math.SQRT2) / 2;
    const bb = polygonBounds(room.polygon);
    const stepM = Math.max(0.25, Math.sqrt(areaM2 / 150000));
    const step = stepM / mpu;
    const np = pts.map((q) => fromFrame(frame, q.u, q.v));
    let worst = -1;
    let worstPt: { x: number; y: number } | null = null;
    let samples = 0;
    for (let y = bb.minY + step / 2; y < bb.maxY; y += step) {
      for (let x = bb.minX + step / 2; x < bb.maxX; x += step) {
        if (!pointInPolygon(x, y, room.polygon)) continue;
        samples++;
        let dmin = Infinity;
        for (const q of np) {
          const dd = Math.hypot(q.x - x, q.y - y);
          if (dd < dmin) dmin = dd;
        }
        if (dmin > worst) {
          worst = dmin;
          worstPt = { x, y };
        }
      }
    }
    const worstM = worst * mpu;
    const ok = samples === 0 || worstM <= radiusM + 1e-6;
    checks.push({
      id: 'agent-nozzle-coverage',
      title: 'Nozzle coverage of the enclosure',
      reference: `${stdRef} (nozzles installed per their listing)`,
      status: ok ? 'pass' : 'fail',
      detail: ok
        ? `Every point of the enclosure (${stepM.toFixed(2)} m sample grid) is within ${radiusM.toFixed(2)} m of a nozzle; farthest point ${Math.max(0, worstM).toFixed(2)} m. The listed nozzle coverage of the chosen manufacturer governs.`
        : `The farthest point of the enclosure is ${worstM.toFixed(2)} m from the nearest nozzle, beyond the ${radiusM.toFixed(2)} m coverage radius (half the diagonal of the ${cellM} m listing cell). Move nozzles or restore the automatic layout. The listed nozzle coverage of the chosen manufacturer governs.`,
      ...(ok || !worstPt ? {} : { location: { x: r3(worstPt.x), y: r3(worstPt.y) } })
    });
  }
  // cylinder bank location
  {
    const inRoom = rl.rooms.some((r) => pointInPolygon(cylinderAt.x, cylinderAt.y, r.polygon));
    const vsAll = pts.map((q) => q.v);
    const vcMid = vsAll.length > 0 ? (Math.min(...vsAll) + Math.max(...vsAll)) / 2 : cyl.v;
    let runM = 0;
    for (const q of pts) runM = Math.max(runM, Math.abs(cyl.v - vcMid) + Math.abs(q.u - cyl.u) + Math.abs(q.v - vcMid));
    const ref = `${stdRef} (storage containers: located near the hazard, not exposed to fire)`;
    const loc = { x: cylinderAt.x, y: cylinderAt.y };
    if (!inRoom) {
      checks.push({
        id: 'agent-cylinder-location',
        title: 'Cylinder bank location',
        reference: ref,
        status: 'fail',
        detail: 'The cylinder bank lies outside every room of the level. Agent storage containers go as near the hazard as practical, in a room, and must not be exposed to the fire in a way likely to impair performance.',
        location: loc
      });
    } else if (runM > MAX_PIPE_RUN_M) {
      checks.push({
        id: 'agent-cylinder-location',
        title: 'Cylinder bank location',
        reference: ref,
        status: 'warn',
        detail: `Estimated pipe run from the bank to the farthest nozzle is ${runM.toFixed(1)} m (over ${MAX_PIPE_RUN_M} m). This is an estimate limit only: the manufacturer's listed flow calculation governs.`,
        location: loc
      });
    } else {
      checks.push({
        id: 'agent-cylinder-location',
        title: 'Cylinder bank location',
        reference: ref,
        status: 'pass',
        detail: `The cylinder bank is inside a room of the level; estimated pipe run to the farthest nozzle ${runM.toFixed(1)} m.`
      });
    }
  }
  push('agent-quantity', `${agent === 'fm200' ? 'FM-200' : 'CO2'} agent quantity`,
    agent === 'fm200' ? 'NFPA 2001-2018 §5.4.2 (design concentration), §5.5.1 (flooding quantity), §5.5.3.3 (altitude)' : `NFPA 12-2018 §5.3 (Table 5.3.3(b), surface) / §5.4 (Table 5.4.2.1, deep-seated), §5.3.5 (altitude)`,
    'pass', quantityDetail);
  if (agent === 'fm200') {
    const C = Math.round(maxPct * 100) / 100;
    if (maxPct <= FM_NOAEL + EPS) {
      push('agent-concentration-safety', 'Maximum concentration at maximum temperature', 'NFPA 2001-2018 §1.5.1.2 (occupied spaces)', 'pass',
        `${C.toFixed(2)} % at ${maxT} °C with ${f1(supplied)} kg supplied is within the NOAEL of ${FM_NOAEL} % (unrestricted occupancy).`);
    } else if (maxPct <= FM_LOAEL + EPS) {
      push('agent-concentration-safety', 'Maximum concentration at maximum temperature', 'NFPA 2001-2018 §1.5.1.2 (occupied spaces)', 'warn',
        `${C.toFixed(2)} % at ${maxT} °C exceeds the NOAEL of ${FM_NOAEL} % but not the LOAEL of ${FM_LOAEL} %: occupants must be able to leave within 5 minutes.`);
    } else {
      push('agent-concentration-safety', 'Maximum concentration at maximum temperature', 'NFPA 2001-2018 §1.5.1.2 (occupied spaces)', normallyOccupied ? 'fail' : 'warn',
        `${C.toFixed(2)} % at ${maxT} °C exceeds the LOAEL of ${FM_LOAEL} %. ${normallyOccupied ? 'Not permitted in a normally occupied space: reduce the design concentration or the supplied quantity.' : 'The space is normally unoccupied: keep it locked out of occupancy while the system is armed.'}`);
    }
  }
  push('agent-cylinders', 'Agent cylinders', agent === 'fm200' ? 'NFPA 2001-2018 §4.2 (agent supply and storage containers), fill density ≤ 1.15 kg/L' : 'NFPA 12-2018 §4.6 (supply), §4.4 (storage containers)',
    inRange ? 'pass' : 'warn',
    agent === 'fm200'
      ? `${cylinders.label}; fill density ${cylinders.fillDensityKgL.toFixed(3)} kg/L (limits ${FM_FILL_MIN}–${FM_FILL_MAX}); ${f1(supplied)} kg supplied for ${f1(W)} kg required.${inRange ? '' : ' The quantity is below the minimum fill of the smallest cylinder.'}`
      : `${cylinders.label}; ${f1(supplied)} kg supplied for ${f1(W)} kg required. A connected reserve of ${reserve} cylinders is noted where required by the AHJ (§4.6).${W > CO2_LOW_PRESSURE_KG ? ' Quantity above 2000 kg: consider a low-pressure storage tank.' : ''}`);
  push('agent-nozzles', 'Nozzle layout', agent === 'fm200' ? 'NFPA 2001-2018 §5.7 (distribution, nozzle placement)' : 'NFPA 12-2018 §5.3 (total flooding distribution), §4.5',
    'pass',
    `${N} nozzle${N === 1 ? '' : 's'} (${pts.length} per tier × ${tiers} tier${tiers === 1 ? '' : 's'}), cells ≤ ${agent === 'fm200' ? FM_CELL_M : CO2_CELL_M} m, top tier ${NOZZLE_BELOW_CEILING_M} m below the ceiling. Add separate nozzles for voids > 0.3 m (raised floor, ceiling void).`);
  push('agent-discharge', 'Discharge time and nozzle flow', agent === 'fm200' ? 'NFPA 2001-2018 §5.7.1.2 (discharge time)' : 'NFPA 12-2018 §5.3 / §5.4 (discharge time)',
    'pass',
    agent === 'fm200'
      ? `95 % of the agent discharged within ${FM_DISCHARGE_S} s: ${nozzleFlow.toFixed(2)} kg/s per nozzle, ${(nozzleFlow * N).toFixed(2)} kg/s total.`
      : co2Hazard === 'surface'
        ? `Surface fire: discharge within 1 minute, ${nozzleFlow.toFixed(1)} kg/min per nozzle, ${(nozzleFlow * N).toFixed(1)} kg/min total.`
        : `Deep-seated fire: 30 % concentration within 2 minutes and the design concentration within 7 minutes, ${nozzleFlow.toFixed(1)} kg/min per nozzle, ${(nozzleFlow * N).toFixed(1)} kg/min total.`);
  push('agent-enclosure', 'Enclosure integrity', agent === 'fm200' ? 'NFPA 2001-2018 §5.6, Annex C (enclosure integrity)' : 'NFPA 12-2018 §5.3.5.1 (openings)',
    'pass',
    agent === 'fm200'
      ? 'Enclosure integrity test per Annex C with a 10-minute hold time; pressure relief venting by the manufacturer; HVAC shutdown and dampers; detection with cross-zoned release, abort and manual release.'
      : 'Openings must be closed or compensated (§5.3.5.1); ventilation shut down and dampers closed before discharge; detection with cross-zoned release, abort and manual release.');
  push('agent-flow-calc', 'Listed flow calculation', agent === 'fm200' ? 'NFPA 2001-2018 §4.1 (listed equipment), Ch. 5 (flow calculation by the listed method)' : 'NFPA 12-2018 §4.4 (listed equipment), Ch. 5',
    'warn',
    `Final pipe sizes, nozzle orifices and discharge time must be verified with the manufacturer's listed flow calculation. Estimated sizes from a ${flowUnit} sizing table${routed.oversize ? ' (a segment exceeds the largest table size)' : ''}.`);

  return {
    roomId: room.id,
    roomName: room.name,
    levelId: owner.id,
    levelName: owner.name,
    polygon: [...room.polygon],
    metresPerUnit: mpu,
    systemId: room.systemId,
    agent,
    hazardText,
    fireClass,
    co2Hazard,
    normallyOccupied,
    areaM2,
    heightM,
    volumeM3: V,
    designConcentrationPct: designPct,
    altitudeFactor: CF,
    specificVolumeM3Kg: S,
    volumeFactorKgM3: volumeFactor,
    minQuantityKg: minQty,
    materialConversionFactor: mcf,
    agentMassKg: W,
    suppliedMassKg: supplied,
    maxConcentrationPct: maxPct,
    noaelPct: agent === 'fm200' ? FM_NOAEL : null,
    loaelPct: agent === 'fm200' ? FM_LOAEL : null,
    cylinders,
    reserveCylinders: reserve,
    nozzles,
    nozzleFlow,
    flowUnit,
    dischargeTimeS: dischargeS,
    cylinderAt,
    pipes: routed.pipes,
    checks
  };
}

/** Designs for every FM-200 / CO2 room of the owner level. */
export function generateLevelAgents(p: FireProject, levelId: Id): AgentRoomDesign[] {
  const rl = resolveLevel(p, levelId);
  return rl.rooms.filter((r) => r.protection === 'clean-agent-fm200' || r.protection === 'co2').map((r) => designAgentRoom(p, levelId, r.id));
}

export const agentFloorFinishedHook: FloorFinishedHook = (p, levelId) => {
  const agents = generateLevelAgents(p, levelId);
  return {
    ...p,
    levels: p.levels.map((l) => (l.id === levelId ? { ...l, generated: { ...l.generated, agents, stale: false } } : l))
  };
};

/**
 * Live designs of every FM-200 / CO2 room of a level's owner, whatever the level status (no Finish gate). Covered
 * levels share their owner's rooms. `generated.agents` is still written on Finish but is not read.
 */
export function liveAgentDesigns(p: FireProject, levelId: Id): AgentRoomDesign[] {
  const rl = resolveLevel(p, levelId);
  return rl.rooms.filter((r) => r.protection === 'clean-agent-fm200' || r.protection === 'co2').map((r) => designAgentRoom(p, rl.ownerId, r.id));
}

/** Live agent designs of a level's owner (alias of liveAgentDesigns, kept for the overlay / IFC / sheets callers). */
export function freshOwnerAgents(p: FireProject, levelId: Id): AgentRoomDesign[] | null {
  return liveAgentDesigns(p, levelId);
}

/** Every level's designs (covered levels share their owner's), ordered by level elevation. */
export function projectAgentDesigns(p: FireProject): AgentRoomDesign[] {
  const out: AgentRoomDesign[] = [];
  const levels = [...p.levels].sort((a, b) => a.elevationM - b.elevationM);
  for (const l of levels) {
    for (const d of liveAgentDesigns(p, l.id)) out.push({ ...d, levelId: l.id, levelName: l.name });
  }
  return out;
}
