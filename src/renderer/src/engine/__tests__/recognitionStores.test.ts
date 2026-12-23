import { parseDxfText } from '../dxfParser';
import { ASHRAE_SPACE_TYPES } from '../knowledgeBase';
import { FT_PER_M, pixelsPerFoot } from '../units';
import { ROOM_TYPES } from '../fireProtection/project/roomTypes';
import { toFire, toHvac } from '../recognition/apply';
import { blockGroups, placeFixtures, shaftPoints } from '../recognition/fixtures';
import { KIND_LIST, ROOM_KINDS } from '../recognition/kinds';
import { findRooms, type FoundRoom } from '../recognition/rooms';
import { useProjectStore } from '../../store/projectStore';
import { usePlumbingStore } from '../../store/plumbingStore';
import * as M from '../fireProtection/project/fireProjectModel';
import { calculateZoneLoad } from '../loadCalc';
import { architectPlan } from './architectPlan';
import { assert } from './fireProjectFixture';

for (const k of KIND_LIST) {
  const { hvac, fire } = ROOM_KINDS[k];
  assert(hvac === null || ASHRAE_SPACE_TYPES.some((t) => t.id === hvac), `space type ${hvac}`);
  assert(fire === null || ROOM_TYPES.some((t) => t.id === fire), `room type ${fire}`);
}
const dxf = parseDxfText(architectPlan());

// HVAC: canvas pixels, y down
const H = useProjectStore.getState;
useProjectStore.setState({ zones: [] });
H().importUnderlay(dxf, 'plan.dxf');
const mpu = 1 / (pixelsPerFoot(H().project) * FT_PER_M);
const rooms = findRooms({ entities: H().dxfEntities, blocks: H().underlay!.blocks, metresPerUnit: mpu }).rooms;
H().addFoundRooms(toHvac(rooms.filter((r) => ROOM_KINDS[r.kind].hvac !== null)));
assert(H().zones.length === 4 && H().zones.filter((z) => z.spaceTypeId === 'dwelling').length === 3, 'four cooled rooms');
const living = H().zones.find((z) => z.name === 'LIVING ROOM')!;
const load = calculateZoneLoad(living, H().project);
assert(Math.abs(load.area - 30) < 0.1 && load.totalLoad > 1500 && living.diffusers.length + (living.unitPos ? 1 : 0) > 0, `living room ${load.area} m2, ${load.totalLoad} W`);
const across = (): number => Math.hypot(H().underlay!.blocks![0].points![2] - H().underlay!.blocks![0].points![0], H().underlay!.blocks![0].points![3] - H().underlay!.blocks![0].points![1]);
const before = across();
H().setUnderlayUnit('cm');
assert(before > 0 && Math.abs(across() / before - 10) < 1e-6, 'the blocks follow the unit of the plan');

// plumbing: metres, y down
const P = usePlumbingStore.getState;
P().newProject();
P().importUnderlay(dxf, 'plan.dxf');
const plan = (): { entities: typeof dxf.entities; blocks: typeof dxf.blocks } => {
  const u = P().project.levels.find((l) => l.id === P().activeLevelId)!.underlay!;
  return { entities: u.entities, blocks: u.blocks! };
};
const find = (): { fx: ReturnType<typeof placeFixtures>; sh: ReturnType<typeof shaftPoints> } => {
  const { entities, blocks } = plan();
  const r = findRooms({ entities, blocks, metresPerUnit: 1 }).rooms;
  const types = Object.fromEntries(blockGroups(blocks, 1, r).map((g) => [g.name, g.guess]));
  return { fx: placeFixtures(blocks, 1, types, r), sh: shaftPoints(r, 1) };
};
const f = find();
// on the plan the basin stands on the south wall, so its back points down on the screen
assert(f.fx.find((q) => q.type === 'lav')!.rot === 180 && f.fx.find((q) => q.type === 'wc')!.rot === 90, JSON.stringify(f.fx));
P().addFound(f.fx, f.sh);
const items = (): number => P().project.levels.find((l) => l.id === P().activeLevelId)!.fixtures.length;
assert(items() === 3 && P().project.shafts.length >= 1 && P().design.drainage.stacks.length >= 1, 'fixtures and shaft designed');
P().moveUnderlay(2, 1);
P().moveUnderlay(-2, -1);
const n = P().past.length;
P().addFound(find().fx, find().sh);
assert(items() === 3 && P().past.length === n, 'nothing twice');

// fire: drawing units, y up
const room = (kind: FoundRoom['kind'], name: string, x: number): FoundRoom => ({ kind, name, areaM2: 16, polygon: [x, 0, x + 4000, 0, x + 4000, 4000, x, 4000] });
assert(toFire([room('kitchen', 'KITCHEN', 0)]).rooms[0].roomTypeId === 'kitchen' && toFire([room('kitchen', 'KITCHEN', 0), room('bedroom', 'BED', 5000)]).rooms[0].roomTypeId === 'residential', 'kitchens');
const added = M.addLevel(M.createFireProject(), { name: 'Ground', elevationM: 0 });
const withPlan = M.setDrawing(added.project, added.id, { fileName: 'plan.dxf', sourceFormat: 'dxf', entities: dxf.entities, blocks: dxf.blocks, layers: [], insUnits: 4 });
const all = [...findRooms({ entities: dxf.entities, blocks: dxf.blocks, metresPerUnit: 0.001 }).rooms, room('stair', 'STAIR', 20000)];
const conv = toFire(all);
const level = M.addFoundRooms(withPlan, added.id, conv.rooms, conv.stairs).levels.find((l) => l.id === added.id)!;
assert(level.rooms.length === 7 && level.stairAreas.length === 1, `${level.rooms.length} fire rooms`);
assert(level.rooms.find((r) => r.name === 'BEDROOM 1')!.sprinklers.length > 0 && level.rooms.find((r) => r.name === 'SHAFT')!.roomTypeId === 'shaft', 'heads and types');

// a floor of thirty flats
const big = [0, 1, 2, 3, 4, 5].flatMap((i) => [0, 1, 2, 3, 4].flatMap((j) => dxf.entities.map((e) => ({ ...e, x: e.x === undefined ? undefined : e.x + i * 10000, y: e.y === undefined ? undefined : e.y + j * 11000, points: e.points?.map((v, k) => v + (k % 2 ? j * 11000 : i * 10000)) }))));
const t0 = Date.now();
const many = findRooms({ entities: big, metresPerUnit: 0.001 }).rooms;
console.log(`${many.length} rooms in ${Date.now() - t0} ms`);
assert(many.length >= 210 && many.filter((r) => r.name === 'BEDROOM 2' && Math.abs(r.areaM2 - 14.95) < 0.15).length === 30, 'thirty flats');
console.log('recognitionStores: OK');
