import React, { useMemo } from 'react';
import { Group, Rect } from 'react-konva';
import { COVERAGE_TARGET, coverageOf } from '../engine/coverage';
import type { ProjectMetadata, Zone } from '../store/projectStore';

/** Shades the floor of the selected room that no air device reaches. */
export const CoverageLayer: React.FC<{ zone: Zone; project: ProjectMetadata }> = ({ zone, project }) => {
  const cover = useMemo(() => coverageOf(zone, project), [zone, project]);
  if (!cover || cover.ratio >= COVERAGE_TARGET) return null;
  return (
    <Group listening={false}>
      {cover.open.map((s) => <Rect key={`${s.x}|${s.y}`} x={s.x - cover.step / 2} y={s.y - cover.step / 2} width={cover.step} height={cover.step} fill="rgba(245, 158, 11, 0.35)" />)}
    </Group>
  );
};
