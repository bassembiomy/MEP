/** Chilled water pipes, riser and plant, and the fans of garages and stairs on the HVAC canvas. Handles can be dragged; a double click sets the automatic place. */
import React, { useMemo, useState } from 'react';
import { Circle, Group, Line, Rect, Text } from 'react-konva';
import { useCalmProject } from '../store/calmStore';
import { type ProjectMetadata, useProjectStore, allLevels } from '../store/projectStore';
import { designChilledWater } from '../engine/chilledWater/chwDesign';
import { plantLayout } from '../engine/chilledWater/plantLayout';
import { mmPerPixel } from '../engine/hvacDrawing/components';
import { fanPlaces } from '../engine/smoke/smokeControl';

interface XY { x: number; y: number }
type Move = { key: string; at: XY | undefined };
/** The project with one handle at a new place. */
function moved(p: ProjectMetadata, { key, at }: Move): ProjectMetadata {
  if (key === 'riser' || key === 'plant') return { ...p, chilledWater: { ...p.chilledWater, [key]: at } };
  const smoke = p.smoke ?? { garages: [], stairs: [] };
  return { ...p, smoke: { garages: smoke.garages.map((g) => (g.id === key ? { ...g, at } : g)), stairs: smoke.stairs.map((g) => (g.id === key ? { ...g, at } : g)) } };
}

export function PlantLayer({ stageScale, canMove }: { stageScale: number; canMove: boolean }): React.JSX.Element | null {
  const { zones, levels, activeLevelId, project: saved } = useCalmProject();
  const [drag, setDrag] = useState<Move | null>(null);
  const { project, design, places } = useMemo(() => {
    const p = drag ? moved(saved, drag) : saved;
    const all = allLevels({ ...useProjectStore.getState(), zones, levels, activeLevelId });
    return { project: p, design: designChilledWater(all, p), places: fanPlaces(p, all) };
  }, [zones, levels, activeLevelId, saved, drag]);
  const px = 1 / stageScale;
  const save = (m: Move): void => useProjectStore.setState((s) => ({ project: moved(s.project, m), dirty: true }));
  const handle = (key: string, at: XY, color: string, text: string): React.JSX.Element => (
    <Group
      key={key}
      name={`plant-${key}`}
      x={at.x}
      y={at.y}
      draggable={canMove}
      onDragStart={(e) => { e.cancelBubble = true; }}
      onDragMove={(e) => { e.cancelBubble = true; setDrag({ key, at: { x: Math.round(e.target.x()), y: Math.round(e.target.y()) } }); }}
      onDragEnd={(e) => { e.cancelBubble = true; save({ key, at: { x: Math.round(e.target.x()), y: Math.round(e.target.y()) } }); setDrag(null); }}
      onDblClick={(e) => { e.cancelBubble = true; save({ key, at: undefined }); }}
    >
      <Rect x={-7 * px} y={-7 * px} width={14 * px} height={14 * px} cornerRadius={3 * px} fill="#0b1220" stroke={color} strokeWidth={1.6 * px} />
      <Circle radius={3 * px} fill={color} />
      <Text x={11 * px} y={-5 * px} text={text} fontSize={10 * px} fill={color} listening={false} />
    </Group>
  );
  const garages = project.smoke?.garages ?? [];
  const stairs = project.smoke?.stairs ?? [];
  if (!design && !garages.length && !stairs.length) return null;
  const level = design?.levels.find((q) => q.levelId === activeLevelId);
  const k = mmPerPixel(project) / 1000;
  const lay = design && plantLayout(design);
  return (
    <Group>
      {level?.pipes.map((q, i) => <Line key={i} points={[q.a.x, q.a.y, q.b.x, q.b.y]} stroke="#06b6d4" strokeWidth={Math.max(1.4, q.dn / 40) * px} listening={false} />)}
      {design && lay && (
        <Group listening={false} opacity={0.7}>
          <Line points={[design.riser.x, design.riser.y, design.riser.x, design.plant.y, design.plant.x + lay.entry / k, design.plant.y]} stroke="#06b6d4" dash={[8 * px, 4 * px]} strokeWidth={2 * px} />
          {[...lay.chillers, ...lay.pumps].map((b) => <Rect key={b.tag} x={design.plant.x + (b.x - b.w / 2) / k} y={design.plant.y + (b.y - b.d / 2) / k} width={b.w / k} height={b.d / k} stroke="#93c5fd" strokeWidth={1.2 * px} />)}
        </Group>
      )}
      {design && handle('riser', design.riser, '#06b6d4', 'Chilled water riser')}
      {design && handle('plant', design.plant, '#93c5fd', `Chiller plant, ${design.settings.place}`)}
      {garages.filter((g) => !g.levelId || g.levelId === activeLevelId).map((g) => handle(g.id, places.garages[garages.indexOf(g)], '#f97316', `Fans of ${g.name}`))}
      {stairs.map((g, i) => handle(g.id, places.stairs[i], '#f97316', `Fan of ${g.name}, roof`))}
    </Group>
  );
}
