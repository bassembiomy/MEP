import React, { useMemo } from 'react';
import { Group, Line, Rect, Text } from 'react-konva';
import { useProjectStore, type AnnotationVisibility, type ProjectMetadata, type Zone } from '../store/projectStore';
import { LINE_HEIGHT, placeLabels } from './labelLayout';
import { zoneLabels } from './zoneLabels';

interface Props {
  zones: Zone[];
  project: ProjectMetadata;
  stageScale: number;
  visibility: AnnotationVisibility;
  selectedZoneId: string | null;
}

export const CanvasLabels = React.memo(function CanvasLabels({ zones, project, stageScale, visibility, selectedZoneId }: Props): React.JSX.Element {
  const levels = useProjectStore((s) => s.levels);
  const activeLevelId = useProjectStore((s) => s.activeLevelId);
  const placed = useMemo(() => {
    // tags are numbered through the building
    const building = levels.flatMap((l) => (l.id === activeLevelId ? zones : l.zones));
    const { labels, obstacles } = zoneLabels(zones, project, stageScale, visibility, selectedZoneId, building);
    return placeLabels(labels, obstacles);
  }, [zones, project, stageScale, visibility, selectedZoneId, levels, activeLevelId]);

  return (
    <Group listening={false}>
      {placed.map(({ x, y, w, h, request: r }) => (
        <Group key={r.id}>
          {r.leaderTo && <Line points={[x + w / 2, r.leaderTo.y > y ? y + h : y, r.leaderTo.x, r.leaderTo.y]} stroke={r.color} strokeWidth={1 / stageScale} />}
          <Rect x={x} y={y} width={w} height={h} fill="rgba(10, 10, 10, 0.82)" cornerRadius={2 / stageScale} />
          <Text x={x} y={y + 0.25 * r.fontSize} width={w} align="center" text={r.lines.join('\n')} fontSize={r.fontSize} lineHeight={LINE_HEIGHT} fill={r.color} wrap="none" />
        </Group>
      ))}
    </Group>
  );
});
