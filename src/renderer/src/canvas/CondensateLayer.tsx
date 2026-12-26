/** Condensate drains on the HVAC canvas, with the riser as a handle to drag. */
import React, { useMemo, useState } from 'react';
import { Circle, Group, Line, Text } from 'react-konva';
import { useCalmProject } from '../store/calmStore';
import { useProjectStore, allLevels } from '../store/projectStore';
import { designCondensate } from '../engine/hvacCondensate';

const COLOR = '#22c55e';
export function CondensateLayer({ stageScale, canMove }: { stageScale: number; canMove: boolean }): React.JSX.Element | null {
  const { zones, levels, activeLevelId, project } = useCalmProject();
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const design = useMemo(
    () => designCondensate(allLevels({ ...useProjectStore.getState(), zones, levels, activeLevelId }), drag ? { ...project, condensateRiser: drag } : project),
    [zones, levels, activeLevelId, project, drag]
  );
  if (!design) return null;
  const level = design.levels.find((q) => q.levelId === activeLevelId);
  const px = 1 / stageScale;
  const save = (at: { x: number; y: number } | undefined): void => useProjectStore.setState((s) => ({ project: { ...s.project, condensateRiser: at }, dirty: true }));
  return (
    <Group>
      {level?.pipes.map((q, i) => <Line key={i} points={[q.a.x, q.a.y, q.b.x, q.b.y]} stroke={COLOR} strokeWidth={1.4 * px} dash={[6 * px, 4 * px]} listening={false} />)}
      <Group
        name="condensate-riser"
        x={design.riser.x}
        y={design.riser.y}
        draggable={canMove}
        onDragStart={(e) => { e.cancelBubble = true; }}
        onDragMove={(e) => { e.cancelBubble = true; setDrag({ x: Math.round(e.target.x()), y: Math.round(e.target.y()) }); }}
        onDragEnd={(e) => { e.cancelBubble = true; save({ x: Math.round(e.target.x()), y: Math.round(e.target.y()) }); setDrag(null); }}
        onDblClick={(e) => { e.cancelBubble = true; save(undefined); }}
      >
        <Circle radius={8 * px} fill="#052e16" stroke={COLOR} strokeWidth={1.6 * px} />
        <Circle radius={3 * px} fill={COLOR} />
        <Text x={11 * px} y={-5 * px} text={`Condensate riser Ø${design.mm}${canMove ? ' - drag to move' : ''}`} fontSize={10 * px} fill={COLOR} listening={false} />
      </Group>
    </Group>
  );
}
