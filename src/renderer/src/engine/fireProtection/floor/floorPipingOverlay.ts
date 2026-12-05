/**
 * Level-canvas overlay of the sprinkler layout and the generated floor piping (sub-project 3), in drawing units.
 * Heads of every sprinkler room are always drawn; the pipes, floor valve, remote area and size tags only while
 * the owner level holds fresh piping. NFPA 13-2019 §10.2 (heads), §28.2 (hydraulic calculation).
 */
import { formatPipeSize } from '../standards/pipeData';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive, SprinklerSystemKind } from '../project/fireProjectTypes';
import type { PipeNode } from './floorTypes';
import { checkRoomHeads, headRulesFor } from './sprinklerLayout';

const HEAD_R_M = 0.15;
const VIOLATION_R_M = 0.3;
const FV_R_M = 0.2;
const TAG_H_M = 0.15;
const TRIM_R_M = 0.07;
const MIN_TAG_RUN_M = 0.6;

/** `1½"` from formatPipeSize's `DN40 (1½")`. */
export function sizeTag(nominalIn: number): string {
  const m = /\((.*)\)/.exec(formatPipeSize(nominalIn));
  return m ? m[1] : `${nominalIn}"`;
}

export function floorPipingOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const out: OverlayPrimitive[] = [];
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;

  for (const room of rl.rooms) {
    if (room.protection !== 'sprinkler') continue;
    for (const h of room.sprinklers) {
      out.push({ kind: 'circle', levelId, layer: 'FP-SPKR', center: { x: h.x, y: h.y }, radius: u(HEAD_R_M) });
    }
    const sys = room.systemId ? rl.systems.find((s) => s.id === room.systemId) : undefined;
    const type: SprinklerSystemKind | null = sys && sys.kind === 'sprinkler' ? sys.systemType : null;
    const viol = checkRoomHeads(room, room.sprinklers, mpu, headRulesFor(room, type, p.settings));
    const bad = new Set(viol.flatMap((v) => v.headIds));
    for (const h of room.sprinklers) {
      if (bad.has(h.id)) {
        out.push({ kind: 'circle', levelId, layer: 'FP-CHECK', center: { x: h.x, y: h.y }, radius: u(VIOLATION_R_M) });
      }
    }
  }

  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const fp = owner.generated.floorPiping;
  if (!fp || owner.generated.stale) return out;

  for (const sys of fp.systems) {
    const byId = new Map<Id, PipeNode>(sys.nodes.map((n) => [n.id, n]));
    for (const seg of sys.segments) {
      if (seg.role === 'drop') continue;
      const a = byId.get(seg.from);
      const b = byId.get(seg.to);
      if (!a || !b) continue;
      const main = seg.role === 'feed' || seg.role === 'cross-main';
      out.push({
        kind: 'line',
        levelId,
        layer: main ? 'FP-PIPE-MAIN' : 'FP-PIPE-BRANCH',
        points: [a.x, a.y, b.x, b.y]
      });
      if (Math.hypot(b.x - a.x, b.y - a.y) * mpu >= MIN_TAG_RUN_M) {
        out.push({
          kind: 'text',
          levelId,
          layer: 'FP-SIZE',
          center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          text: sizeTag(seg.nominalIn),
          height: u(TAG_H_M)
        });
      }
    }
    // zone control valve assembly: a small symbol per component with its tag alongside
    sys.trim.forEach((t, i) => {
      out.push({ kind: 'circle', levelId, layer: 'FP-VALVE', center: { x: t.x, y: t.y }, radius: u(TRIM_R_M) });
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-VALVE',
        center: { x: t.x + u(TRIM_R_M * 2), y: t.y - u(TAG_H_M * (1.4 + 1.2 * (i % 2))) },
        text: t.tag,
        height: u(TAG_H_M * 0.8)
      });
    });
    for (const n of sys.nodes) {
      if (n.kind !== 'fcva') continue;
      out.push({ kind: 'circle', levelId, layer: 'FP-VALVE', center: { x: n.x, y: n.y }, radius: u(FV_R_M) });
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-VALVE',
        center: { x: n.x, y: n.y + u(FV_R_M * 2.2) },
        text: 'FV',
        height: u(TAG_H_M * 1.4)
      });
    }
    if (sys.remoteArea.polygon.length >= 6) {
      out.push({ kind: 'polygon', levelId, layer: 'FP-REMOTE', points: sys.remoteArea.polygon, dashed: true });
    }
  }
  return out;
}
