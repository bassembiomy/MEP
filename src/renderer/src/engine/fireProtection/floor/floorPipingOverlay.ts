import { outsideDiameterMm } from '../standards/pipeData';
/**
 * Level-canvas overlay of the sprinkler layout and the generated floor piping (sub-project 3), in drawing units.
 * Heads of every sprinkler room are always drawn; the pipes, floor valve, remote area and size tags only while
 * the owner level holds fresh piping. NFPA 13-2019 §10.2 (heads), §27.2 (hydraulic calculation).
 */
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive, SprinklerSystemKind } from '../project/fireProjectTypes';
import type { HeadOrientation, PipeNode } from './floorTypes';
import { checkRoomHeads, headRulesFor } from './sprinklerLayout';
import { PLAN_UNIT_M, sizeTag, assemblyOverlay, zoneValveAssembly } from './zoneAssembly';

const VIOLATION_R_M = 0.3;
const TAG_H_M = 0.15;
const MIN_TAG_RUN_M = 0.6;

export { PLAN_UNIT_M, sizeTag } from './zoneAssembly';

const HEAD_BLOCK: Record<HeadOrientation, string> = {
  pendent: 'FP-SPK-PENDENT',
  upright: 'FP-SPK-UPRIGHT',
  'dry-pendent': 'FP-SPK-DRYPENDENT',
  'open-upright': 'FP-SPK-OPEN'
};

/** PRV set pressure of a floor valve (strategy step 3 only); null without a fresh riser. */
export function floorPrvOf(p: FireProject, levelId: Id, systemName: string): { setPsi: number } | null {
  const sr = p.generated.riser;
  if (!sr || p.generated.stale) return null;
  return sr.floorValves.find((f) => f.levelId === levelId && f.systemName === systemName)?.prv ?? null;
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

  for (const sys of fp.systems) {
    const byId = new Map<Id, PipeNode>(sys.nodes.map((n) => [n.id, n]));
    const model = zoneValveAssembly(p, levelId, sys.systemId);
    const asm = assemblyOverlay(model);
    for (const seg of sys.segments) {
      if (seg.role === 'drop') continue;
      // the feed leg's first segment is replaced by the connector from the assembly's downstream end
      if (model.feedSegmentId === seg.id && model.connector && model.connector.length >= 2) continue;
      const a = byId.get(seg.from);
      const b = byId.get(seg.to);
      if (!a || !b) continue;
      const main = seg.role === 'feed' || seg.role === 'cross-main';
      const layer = main ? 'FP-PIPE-MAIN' : 'FP-PIPE-BRANCH';
      out.push({ kind: 'line', levelId, layer, points: [a.x, a.y, b.x, b.y], odMm: outsideDiameterMm(seg.nominalIn) });
      if (Math.hypot(a.x - b.x, a.y - b.y) * mpu >= MIN_TAG_RUN_M) {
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
    out.push(...asm.core);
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
