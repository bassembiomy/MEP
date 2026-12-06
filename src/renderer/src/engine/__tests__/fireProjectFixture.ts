/**
 * Shared fixture for the fire project-tree acceptance tests (not a test itself).
 *
 * Building: B1 parking (−3.5 m), Ground Floor (0.0), Level 1 (4.0) typical for Level 2 (7.5) and Level 3 (11.0),
 * Roof (14.5). Two stairs ST-1 / ST-2 on every floor, ST-1 continues to the roof.
 * Drawings are in millimetres ($INSUNITS = 4).
 */
import type { DxfEntity } from '../../store/projectStore';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import {
  createFireProject,
  addLevel,
  setDrawing,
  addRoom,
  addStairArea,
  addSystem,
  makeTypical,
  setFloorFinished
} from '../fireProtection/project/fireProjectModel';

export function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion Failed: ${message}`);
}

export function assertThrows(fn: () => unknown, pattern: RegExp, message: string): void {
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    const msg = e instanceof Error ? e.message : String(e);
    assert(e instanceof Error && e.name === 'FireProjectError', `${message}: expected FireProjectError, got ${String(e)}`);
    assert(pattern.test(msg), `${message}: message "${msg}" should match ${pattern}`);
  }
  assert(threw, `${message}: expected a throw`);
}

/** Axis-aligned rectangle polygon (x, y = lower-left corner). */
export function rect(x: number, y: number, w: number, h: number): number[] {
  return [x, y, x + w, y, x + w, y + h, x, y + h];
}

export function text(x: number, y: number, t: string): DxfEntity {
  return { type: 'TEXT', x, y, text: t, layer: 'A-ANNO' };
}

export function wall(points: number[]): DxfEntity {
  return { type: 'LWPOLYLINE', points, layer: 'A-WALL' };
}

export function mmDrawing(fileName: string, entities: DxfEntity[]) {
  return {
    fileName,
    sourceFormat: 'dxf' as const,
    entities,
    layers: [
      { name: 'A-WALL', visible: true, count: 1 },
      { name: 'A-ANNO', visible: true, count: entities.length - 1 }
    ],
    insUnits: 4
  };
}

export interface Fixture {
  project: FireProject;
  ids: {
    b1: Id;
    gf: Id;
    l1: Id;
    l2: Id;
    l3: Id;
    roof: Id;
  };
}

/** Builds the reference project with every level drawn but nothing finished. */
export function buildFixture(): Fixture {
  let p = createFireProject({ name: 'Fixture Tower', number: 'FX-01', designer: 'QA' });

  const add = (name: string, elevationM: number, isRoof = false): Id => {
    const r = addLevel(p, { name, elevationM, floorToFloorM: isRoof ? 0 : name === 'B1' ? 3.5 : name === 'Ground Floor' ? 4 : 3.5, isRoof });
    p = r.project;
    return r.id;
  };
  const roof = add('Roof', 14.5, true);
  const b1 = add('B1', -3.5);
  const gf = add('Ground Floor', 0);
  const l1 = add('Level 1', 4.0);
  const l2 = add('Level 2', 7.5);
  const l3 = add('Level 3', 11.0);

  const room = (levelId: Id, polygon: number[], roomTypeId?: string, name?: string): Id => {
    const r = addRoom(p, levelId, { polygon, roomTypeId, name });
    p = r.project;
    return r.id;
  };
  const stair = (levelId: Id, polygon: number[], tag: string, servesRoof = false): void => {
    p = addStairArea(p, levelId, { polygon, tag, servesRoof }).project;
  };
  const sys = (levelId: Id, spec: Parameters<typeof addSystem>[2]): void => {
    p = addSystem(p, levelId, spec).project;
  };
  const stairs = (levelId: Id): void => {
    stair(levelId, rect(40000, 0, 4000, 6000), 'ST-1', true);
    stair(levelId, rect(40000, 14000, 4000, 6000), 'ST-2');
  };

  // B1 — parking 40 × 20 m, label picks the room type
  p = setDrawing(p, b1, mmDrawing('B1.dxf', [wall(rect(0, 0, 44000, 20000)), text(15000, 10000, 'CAR PARK')]));
  room(b1, rect(0, 0, 40000, 20000));
  stairs(b1);
  sys(b1, { kind: 'sprinkler', systemType: 'dry' });
  sys(b1, { kind: 'standpipe' });
  sys(b1, { kind: 'extinguishers' });

  // Ground floor — office 30 × 20, electrical 5 × 10, storage 5 × 10
  p = setDrawing(
    p,
    gf,
    mmDrawing('GF.dxf', [
      wall(rect(0, 0, 44000, 20000)),
      text(10000, 10000, 'OFFICE'),
      text(32000, 5000, 'ELEC. ROOM'),
      text(32000, 15000, 'STORE')
    ])
  );
  room(gf, rect(0, 0, 30000, 20000));
  room(gf, rect(30000, 0, 5000, 10000));
  room(gf, rect(30000, 10000, 5000, 10000), 'storage', 'Storage');
  stairs(gf);
  sys(gf, { kind: 'sprinkler', systemType: 'wet' });
  sys(gf, { kind: 'standpipe' });
  sys(gf, { kind: 'extinguishers' });

  // Level 1 (typical for L2, L3) — office 30 × 20, server room 10 × 20 (FM-200)
  p = setDrawing(
    p,
    l1,
    mmDrawing('L1.dxf', [wall(rect(0, 0, 44000, 20000)), text(10000, 10000, 'Office'), text(35000, 10000, 'SERVER ROOM')])
  );
  room(l1, rect(0, 0, 30000, 20000));
  room(l1, rect(30000, 0, 10000, 20000));
  stairs(l1);
  sys(l1, { kind: 'sprinkler', systemType: 'wet' });
  sys(l1, { kind: 'fm200' });
  sys(l1, { kind: 'standpipe' });
  sys(l1, { kind: 'extinguishers' });
  p = makeTypical(p, l1, [l2, l3]);

  // Roof — roof plant room 10 × 10, ST-1 only
  p = setDrawing(p, roof, mmDrawing('Roof.dxf', [wall(rect(0, 0, 44000, 20000)), text(5000, 5000, 'Mechanical')]));
  room(roof, rect(0, 0, 10000, 10000));
  stair(roof, rect(40000, 0, 4000, 6000), 'ST-1', true);
  sys(roof, { kind: 'sprinkler', systemType: 'wet' });
  sys(roof, { kind: 'standpipe' });

  return { project: p, ids: { b1, gf, l1, l2, l3, roof } };
}

/**
 * n storeys of ftf m (Ground Floor, Level 1 typical for Level 2 … Level n−1), roof at n·ftf; office 20 × 20 m and
 * stair ST-1 (serves the roof) on every level, one wet sprinkler system and a standpipe. Every level finished.
 * Requires the floor-piping Floor finished hook to be registered by the caller.
 */
export function buildTower(n: number, ftf: number): { project: FireProject; levelIds: Id[]; roofId: Id } {
  let p = createFireProject({ name: 'Tower', number: 'T-1', designer: 'QA' });
  const levelIds: Id[] = [];
  for (let i = 0; i < n; i++) {
    const r = addLevel(p, { name: i === 0 ? 'Ground Floor' : `Level ${i}`, elevationM: i * ftf, floorToFloorM: ftf });
    p = r.project;
    levelIds.push(r.id);
  }
  const rf = addLevel(p, { name: 'Roof', elevationM: n * ftf, floorToFloorM: 0, isRoof: true });
  p = rf.project;
  for (const id of [levelIds[0], levelIds[1], rf.id]) {
    p = setDrawing(p, id, mmDrawing('x.dxf', [wall(rect(0, 0, 30000, 24000)), text(1, 1, 'X')]));
    p = addRoom(p, id, { polygon: rect(0, 0, 20000, 20000), roomTypeId: id === rf.id ? 'mechanical' : 'office' }).project;
    p = addStairArea(p, id, { polygon: rect(25000, 0, 4000, 6000), tag: 'ST-1', servesRoof: true }).project;
    p = addSystem(p, id, { kind: 'sprinkler', systemType: 'wet' }).project;
    p = addSystem(p, id, { kind: 'standpipe' }).project;
  }
  if (n > 2) p = makeTypical(p, levelIds[1], levelIds.slice(2));
  for (const id of [levelIds[0], levelIds[1], rf.id]) p = setFloorFinished(p, id, true);
  return { project: p, levelIds: [...levelIds, rf.id], roofId: rf.id };
}
