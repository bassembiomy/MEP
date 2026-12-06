/**
 * Level-canvas overlay of the FM-200 / CO2 designs (sub-project 5), layer FP-AGENT, drawing units.
 * Live design of every FM-200 / CO2 room (no Finish gate; covered levels show their owner's designs).
 * NFPA 2001-2018 / NFPA 12-2018.
 */
import { PLAN_UNIT_M, sizeTag } from '../floor/floorPipingOverlay';
import { roomFrame } from '../floor/sprinklerLayout';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive, Room } from '../project/fireProjectTypes';
import { freshOwnerAgents } from './agentDesign';
import type { AgentRoomDesign } from './agentTypes';

const CYL_PITCH_M = 0.6;
const TAG_H_M = 0.15;
const LABEL_H_M = 0.25;

/** `FM-200 326.4 kg · 2 × 180 L · 7.02 %` / `CO2 151.8 kg · 4 × 45.4 kg`. */
export function agentLabel(d: AgentRoomDesign): string {
  return d.agent === 'fm200'
    ? `FM-200 ${d.agentMassKg.toFixed(1)} kg · ${d.cylinders.count} × ${d.cylinders.sizeL} L · ${d.designConcentrationPct.toFixed(2)} %`
    : `CO2 ${d.agentMassKg.toFixed(1)} kg · ${d.cylinders.count} × ${d.cylinders.fillKgEach} kg`;
}

/** Origin and unit axes (drawing units) of the cylinder row of a design: along the room frame's u axis, towards the room centre. */
export function cylinderRow(
  room: Room | undefined,
  d: AgentRoomDesign,
  mpu: number
): { cx: number; cy: number; ux: number; uy: number; vx: number; vy: number } {
  let ux = 1;
  let uy = 0;
  let vx = 0;
  let vy = 1;
  const cx = d.cylinderAt.x;
  const cy = d.cylinderAt.y;
  if (room && room.polygon.length >= 6) {
    const f = roomFrame(room.polygon, mpu);
    ux = Math.cos(f.angleRad);
    uy = Math.sin(f.angleRad);
    vx = -uy;
    vy = ux;
    const n = room.polygon.length / 2;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) {
      mx += room.polygon[2 * i];
      my += room.polygon[2 * i + 1];
    }
    const dir = ((mx / n - cx) * ux + (my / n - cy) * uy) >= 0 ? 1 : -1;
    ux *= dir;
    uy *= dir;
    const side = ((mx / n - cx) * vx + (my / n - cy) * vy) >= 0 ? 1 : -1;
    vx *= side;
    vy *= side;
  }
  return { cx, cy, ux, uy, vx, vy };
}

export function agentOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const designs = freshOwnerAgents(p, levelId);
  if (!designs || designs.length === 0) return [];
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;
  const out: OverlayPrimitive[] = [];
  const layer = 'FP-AGENT' as const;
  for (const d of designs) {
    const room = rl.rooms.find((r) => r.id === d.roomId);
    // nozzles: one symbol per plan position (tiers share the drop)
    const byPos = new Map<string, { x: number; y: number; tiers: number[]; elevs: number[] }>();
    for (const n of d.nozzles) {
      const key = `${n.x.toFixed(3)},${n.y.toFixed(3)}`;
      const g = byPos.get(key) ?? { x: n.x, y: n.y, tiers: [], elevs: [] };
      g.tiers.push(n.tier);
      g.elevs.push(n.elevM);
      byPos.set(key, g);
    }
    let nozNo = 0;
    for (const g of byPos.values()) {
      nozNo++;
      out.push({
        kind: 'symbol',
        levelId,
        layer,
        block: 'FP-EQ-AGENT-NOZ',
        center: { x: g.x, y: g.y },
        rotationDeg: 0,
        sizeM: PLAN_UNIT_M,
        attrs: {
          TAG: `N${nozNo}`,
          SIZE: sizeTag(0.5),
          REMARKS: d.agent === 'fm200' ? 'FM-200 NOZZLE' : 'CO2 NOZZLE',
          TIER: g.tiers.join(','),
          ELEV: g.elevs.map((e) => e.toFixed(2)).join(' / ')
        }
      });
    }
    for (const s of d.pipes) {
      out.push({ kind: 'line', levelId, layer, points: [s.x1, s.y1, s.x2, s.y2] });
      out.push({ kind: 'text', levelId, layer, center: { x: (s.x1 + s.x2) / 2, y: (s.y1 + s.y2) / 2 }, text: sizeTag(s.sizeIn), height: u(TAG_H_M) });
    }
    // cylinder bank: one cylinder symbol per cylinder along the room frame's u axis, towards the room centre, valves to the back
    const { cx, cy, ux, uy, vx, vy } = cylinderRow(room, d, mpu);
    const len = u(CYL_PITCH_M * d.cylinders.count);
    const wid = u(CYL_PITCH_M);
    const rot = (Math.atan2(vy, vx) * 180) / Math.PI - 90;
    for (let i = 0; i < d.cylinders.count; i++) {
      const k = u(CYL_PITCH_M * (i + 0.5));
      out.push({
        kind: 'symbol',
        levelId,
        layer,
        block: 'FP-EQ-AGENT-CYL',
        center: { x: cx + ux * k + vx * wid / 2, y: cy + uy * k + vy * wid / 2 },
        rotationDeg: rot + 180,
        sizeM: PLAN_UNIT_M,
        attrs: { TAG: d.cylinders.count > 1 ? `AC-${d.roomName}-${i + 1}` : `AC-${d.roomName}`, AGENT: d.agent === 'fm200' ? 'FM-200' : 'CO2', SIZE: d.agent === 'fm200' ? `${d.cylinders.sizeL} L` : `${d.cylinders.fillKgEach} KG`, REMARKS: d.agent === 'fm200' ? 'FM-200' : 'CO2' }
      });
    }
    out.push({
      kind: 'text',
      levelId,
      layer,
      center: { x: cx + ux * len / 2 + vx * (wid + u(0.35)), y: cy + uy * len / 2 + vy * (wid + u(0.35)) },
      text: agentLabel(d),
      height: u(LABEL_H_M)
    });
  }
  return out;
}
