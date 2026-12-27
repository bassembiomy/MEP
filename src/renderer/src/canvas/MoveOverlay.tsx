/** What the canvas shows about the part being moved: its frame, the lines it is aligned with and its distance to the walls. */
import React from 'react';
import { Group, Label, Line, Rect, Tag, Text } from 'react-konva';
import type { ProjectMetadata, Zone } from '../store/projectStore';
import { CONDENSER, mmPerPixel, terminalWidthMm, unitHalf, unitPart, unitShape, wallTurn } from '../engine/hvacDrawing/components';
import { unitTerminals } from '../engine/hvacDrawing/tags';
import { getPolygonScanlineSpan, getPolygonVerticalSpan } from '../engine/geometry';
import { type HvacPart, partPosition } from '../engine/hvacEdit/moveParts';
import type { MoveState, SelectedPart } from './useHvacMove';

function halfOf(z: Zone, part: HvacPart, mm: number): [number, number] {
  const p = partPosition(z, part) ?? { x: 0, y: 0 };
  const px = ([a, b]: readonly number[]): [number, number] => [a / mm, b / mm];
  if (part.kind === 'outdoor') return px(unitHalf(CONDENSER, wallTurn(z, p)));
  const d = part.kind === 'terminal' ? z.diffusers.find((q) => q.id === part.id) : undefined;
  if (d && !unitTerminals(z).includes(d)) return px([terminalWidthMm(d.size) / 2, terminalWidthMm(d.size) / 2]);
  return px(unitHalf(unitShape(z), unitPart(z, p).turn));
}
const lengthText = (mm: number, metric: boolean): string => {
  if (metric) return String(Math.round(mm));
  const inches = Math.round(mm / 25.4);
  return `${Math.floor(inches / 12)}'-${inches % 12}"`;
};

interface Props {
  move: MoveState | null;
  selected: SelectedPart | null;
  zones: Zone[];
  project: ProjectMetadata;
  stageScale: number;
}
export function MoveOverlay({ move, selected, zones, project, stageScale }: Props): React.JSX.Element | null {
  const zone = selected && zones.find((z) => z.id === selected.zoneId);
  const at = zone && partPosition(zone, selected.part);
  if (!zone || !at) return null;
  const px = 1 / stageScale;
  const mm = mmPerPixel(project);
  const [hx, hy] = halfOf(zone, selected.part, mm);
  const dims: [number, number, number, number][] = [];
  if (move && selected.part.kind !== 'outdoor') {
    const across = getPolygonScanlineSpan(at.y, zone.points);
    const down = getPolygonVerticalSpan(at.x, zone.points);
    if (across) dims.push(at.x - across.minX < across.maxX - at.x ? [across.minX, at.y, at.x, at.y] : [at.x, at.y, across.maxX, at.y]);
    if (down) dims.push(at.y - down.minY < down.maxY - at.y ? [at.x, down.minY, at.x, at.y] : [at.x, at.y, at.x, down.maxY]);
  }
  const far = 4000;
  return (
    <Group listening={false}>
      {move?.guides.x !== undefined && <Line points={[move.guides.x, at.y - far, move.guides.x, at.y + far]} stroke="#22c55e" strokeWidth={px} dash={[6 * px, 4 * px]} />}
      {move?.guides.y !== undefined && <Line points={[at.x - far, move.guides.y, at.x + far, move.guides.y]} stroke="#22c55e" strokeWidth={px} dash={[6 * px, 4 * px]} />}
      <Rect x={at.x - hx - 4 * px} y={at.y - hy - 4 * px} width={2 * hx + 8 * px} height={2 * hy + 8 * px} stroke={move?.problem ? '#f59e0b' : '#60a5fa'} strokeWidth={1.5 * px} dash={[4 * px, 3 * px]} />
      {dims.map(([x0, y0, x1, y1], i) => (
        <Group key={i}>
          <Line points={[x0, y0, x1, y1]} stroke="#fde047" strokeWidth={px} />
          <Label x={(x0 + x1) / 2 + (i ? 5 : -14) * px} y={(y0 + y1) / 2 + (i ? -6 : -18) * px}><Tag fill="#0c0c0c" cornerRadius={2 * px} /><Text padding={2 * px} text={lengthText(Math.hypot(x1 - x0, y1 - y0) * mm, project.units === 'metric')} fontSize={12 * px} fill="#fde047" fontStyle="bold" /></Label>
        </Group>
      ))}
    </Group>
  );
}
