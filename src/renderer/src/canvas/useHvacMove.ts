/** Moving parts on the HVAC canvas: drag, arrow keys, alignment, undo. The rules are in engine/hvacEdit/moveParts. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import { useProjectStore, type Zone } from '../store/projectStore';
import { beginDrag } from '../store/calmStore';
import { type HvacPart, type MoveResult, beginMove, lockedReason, partPosition } from '../engine/hvacEdit/moveParts';
import { mmPerPixel } from '../engine/hvacDrawing/components';

const SNAP_PX = 8;
export interface MoveState extends MoveResult {
  zoneId: string;
  part: HvacPart;
}
export interface SelectedPart {
  zoneId: string;
  part: HvacPart;
}
export const samePart = (a: HvacPart, b: HvacPart): boolean => a.kind === b.kind && (a.kind === 'terminal' ? a.id === (b as { id: string }).id : a.index === (b as { index: number }).index);
export const typing = (e: KeyboardEvent): boolean => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));

const patchOf = (z: Zone, part: HvacPart): Partial<Zone> => ({
  diffusers: z.diffusers, ducts: z.ducts, unitPos: z.unitPos, unitPositions: z.unitPositions, outdoorUnitPos: z.outdoorUnitPos, outdoorUnitPositions: z.outdoorUnitPositions,
  ...(part.kind === 'outdoor' ? {} : { manualLayout: z.manualLayout ?? {} })
});
const STEP: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

interface PartHandlers {
  draggable: boolean;
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void;
}

export function useHvacMove(stageScale: number, enabled: boolean): {
  moving: MoveState | null;
  selected: SelectedPart | null;
  notice: string | null;
  handlers: (zoneId: string, part: HvacPart) => PartHandlers;
  clear: () => void;
} {
  const [moving, setMoving] = useState<MoveState | null>(null);
  const [selected, setSelected] = useState<SelectedPart | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = useRef<{ step: ReturnType<typeof beginMove>; before: Zone[]; node: Konva.Node; changed: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nudged = useRef({ at: 0, key: '' });

  const say = useCallback((text: string) => {
    setNotice(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 3500);
  }, []);
  const start = useCallback((zoneId: string, part: HvacPart): ReturnType<typeof beginMove> | null => {
    const { zones, project } = useProjectStore.getState();
    const zone = zones.find((z) => z.id === zoneId);
    const locked = zone && lockedReason(zone, part);
    if (locked) say(locked);
    return !zone || locked ? null : beginMove(zone, project, zones, part);
  }, [say]);

  const handlers = useCallback((zoneId: string, part: HvacPart): PartHandlers => ({
    draggable: enabled,
    onClick: (e) => {
      if (!enabled) return;
      e.cancelBubble = true;
      useProjectStore.getState().selectZone(zoneId);
      setSelected({ zoneId, part });
    },
    onDragStart: (e) => {
      e.cancelBubble = true;
      const step = start(zoneId, part);
      if (!step) {
        e.target.stopDrag();
        const zone = useProjectStore.getState().zones.find((z) => z.id === zoneId);
        const p = zone && partPosition(zone, part);
        if (p) e.target.position(p);
        return;
      }
      beginDrag();
      setNotice(null);
      setSelected({ zoneId, part });
      run.current = { step, before: useProjectStore.getState().zones, node: e.target, changed: false };
    },
    onDragMove: (e) => {
      e.cancelBubble = true;
      const r = run.current;
      if (!r) return;
      const result = r.step({ x: e.target.x(), y: e.target.y() }, SNAP_PX / stageScale);
      e.target.position(result.at);
      r.changed = true;
      useProjectStore.getState().updateZone(zoneId, patchOf(result.zone, part));
      setMoving({ ...result, zoneId, part });
    },
    onDragEnd: (e) => {
      e.cancelBubble = true;
      const r = run.current;
      run.current = null;
      setMoving(null);
      if (r?.changed) useProjectStore.getState().recordUndo(r.before, 'Moved a part');
    }
  }), [enabled, stageScale, start]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (typing(e)) return;
      const store = useProjectStore.getState();
      const key = e.key.toLowerCase();
      if (e.key === 'Escape') {
        const r = run.current;
        if (r) {
          // back to where it was
          run.current = null;
          r.node.stopDrag();
          store.restoreZones(r.before);
          const now = selected && r.before.find((z) => z.id === selected.zoneId);
          const p = now && selected && partPosition(now, selected.part);
          if (p) r.node.position(p);
          setMoving(null);
        } else setSelected(null);
        return;
      }
      if (run.current) return;
      if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
        e.preventDefault();
        if (key === 'y' || e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      const d = STEP[e.key];
      if (!d || !selected || !enabled || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const zone = store.zones.find((z) => z.id === selected.zoneId);
      const from = zone && partPosition(zone, selected.part);
      const step = from && start(selected.zoneId, selected.part);
      if (!from || !step) return;
      const n = Math.max(1, Math.round((e.shiftKey ? 500 : 50) / mmPerPixel(store.project)));
      const result = step({ x: from.x + d[0] * n, y: from.y + d[1] * n });
      // a nudge goes one step or not at all
      if (result.problem) return say(result.problem);
      const run2 = `${selected.zoneId}|${JSON.stringify(selected.part)}`;
      const now = Date.now();
      if (nudged.current.key !== run2 || now - nudged.current.at > 1000) store.recordUndo(store.zones, 'Moved a part');
      nudged.current = { at: now, key: run2 };
      store.updateZone(selected.zoneId, patchOf(result.zone, selected.part));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, enabled, start, say]);

  return { moving, selected, notice, handlers, clear: useCallback(() => setSelected(null), []) };
}
