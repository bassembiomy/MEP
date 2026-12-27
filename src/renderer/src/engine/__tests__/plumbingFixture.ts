/** Twenty storey block of flats with two garages, on the plan. */
import { FIXTURE_BLOCKS, newLevel, newProject, placeBlock } from '../plumbing/plumbingFile';
import type { DxfEntity } from '../../store/projectStore';
import type { Fixture, PlUnderlay, PlumbingProject } from '../plumbing/plTypes';

const block = (id: string): (typeof FIXTURE_BLOCKS)[number] => FIXTURE_BLOCKS.find((b) => b.id === id)!;
const wall = (x1: number, y1: number, x2: number, y2: number): DxfEntity => ({ type: 'LINE', layer: 'A-WALL', x: x1, y: y1, points: [x2, y2] });

export function towerProject(floors = 20): PlumbingProject {
  const p = newProject('residential');
  const flats = (): Fixture[] => [
    ...placeBlock(block('bathroom'), 6, 6, 0), ...placeBlock(block('master'), 11, 6, 0), ...placeBlock(block('kitchen'), 7, 1, 0),
    ...placeBlock(block('bathroom'), 26, 6, 0), ...placeBlock(block('master'), 21, 6, 0), ...placeBlock(block('kitchen'), 24, 1, 0)
  ];
  const plan = (): PlUnderlay => ({
    fileName: 'plan.dxf', unit: 'm' as const, sure: true, bbox: { minX: 0, minY: 0, maxX: 32, maxY: 18 }, layers: { 'A-WALL': { name: 'A-WALL', visible: true, count: 7 } },
    entities: [wall(0, 0, 32, 0), wall(32, 0, 32, 18), wall(32, 18, 0, 18), wall(0, 18, 0, 0), wall(0, 6, 32, 6), wall(16, 0, 16, 18), wall(0, 10, 32, 10)]
  });
  const drains = (type: 'gd' | 'rd', n: number): Fixture[] => Array.from({ length: n }, (_, i) => ({ id: `${type}${i}`, type, x: 4 + (i % 3) * 12, y: 4 + Math.floor(i / 3) * 10, rot: 0 }));
  return {
    ...p, name: 'Tower Sample', number: 'P-25', designer: 'Eng.', code: 'IPC',
    levels: [
      newLevel('Basement 2', { below: true, use: 'garage', areaM2: 570, floorToFloor: 3.2, fixtures: drains('gd', 5), underlay: plan() }),
      newLevel('Basement 1', { below: true, use: 'garage', areaM2: 570, floorToFloor: 3.2, fixtures: drains('gd', 5), underlay: plan() }),
      newLevel('Ground Floor', { floorToFloor: 4, people: 10, fixtures: placeBlock(block('toilets'), 9, 6, 0), publicUse: true, underlay: plan() }),
      newLevel('Typical Floor', { count: floors - 1, people: 10, fixtures: flats(), underlay: plan() }),
      newLevel('Roof', { use: 'roof', areaM2: 570, fixtures: drains('rd', 4), underlay: plan() })
    ],
    shafts: [{ id: 's1', tag: 'SH-1', x: 8.2, y: 5.6 }, { id: 's2', tag: 'SH-2', x: 23.6, y: 5.6 }]
  };
}
