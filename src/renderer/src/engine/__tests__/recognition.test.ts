import { parseDxfText } from '../dxfParser';
import { kindOf, nameIn } from '../recognition/kinds';
import { findRooms } from '../recognition/rooms';
import { blockGroups, placeFixtures, shaftPoints } from '../recognition/fixtures';
import { architectPlan, PLAN_ROOMS, type PlanOptions } from './architectPlan';
import { assert } from './fireProjectFixture';

const names: [string, string][] = [['MASTER BEDROOM', 'bedroom'], ['MASTER BATH', 'bathroom'], ['W.C.', 'toilet'], ['LIVING', 'living'], ['غرفة نوم', 'bedroom'], ['دورة مياه', 'toilet'], ['صاله', 'living'], ['المطبخ', 'kitchen'], ['STAIR 1', 'stair'], ['ELEC. ROOM', 'electrical'], ['PUMP ROOM', 'mechanical'], ['PARKING', 'garage'], ['OFFICE 12', 'office'], ['Laboratory X', 'other']];
for (const [t, k] of names) assert(kindOf(t) === k, `${t} is ${kindOf(t)}, not ${k}`);
for (const t of ['D1', '3.50 x 4.00', 'FFL +0.15', 'W-02', '+3.20', 'AREA 20 m2']) assert(nameIn(t) === null, `${t} is no room name`);

const cases: [string, PlanOptions, number][] = [
  ['layers', {}, 0.01], ['one layer', { layered: false }, 0.03], ['turned', { angle: 27 }, 0.02], ['metres', { metres: true }, 0.01], ['arabic', { arabic: true }, 0.01],
  ['no door blocks', { doors: false }, 0.01], ['single lines', { single: true }, 0.08], ['turned, one layer', { layered: false, angle: -15 }, 0.04]
];
for (const [title, o, tol] of cases) {
  const dxf = parseDxfText(architectPlan(o));
  const mPerUnit = o.metres ? 1 : 0.001;
  const t0 = Date.now();
  const f = findRooms({ entities: dxf.entities, blocks: dxf.blocks, metresPerUnit: mPerUnit });
  const got = f.rooms.map((r) => `${r.name} ${r.areaM2.toFixed(2)} (${r.polygon.length / 2})`).join(', ');
  console.log(title, `${Date.now() - t0} ms`, got, f.open.map((q) => q.name).join());
  assert(f.rooms.length === PLAN_ROOMS.length && f.open.length === 0, `${title}: ${f.rooms.length} rooms: ${got}`);
  for (const want of PLAN_ROOMS) {
    const r = f.rooms.find((q) => q.name === (o.arabic ? want.ar : want.en));
    assert(!!r && Math.abs(r.areaM2 - want.areaM2) <= tol * want.areaM2 + 0.02 + (tol > 0.05 ? 0.3 : 0), `${title}: ${want.en} ${r?.areaM2} m2, not ${want.areaM2}`);
  }

  const groups = blockGroups(dxf.blocks, mPerUnit, f.rooms);
  const guess = Object.fromEntries(groups.map((g) => [g.name, g.guess]));
  assert(guess['WC-01'] === 'wc' && guess['BASIN_50'] === 'lav' && guess['KITCHEN SINK'] === 'sink' && guess['A$C5F2'] === null && !('BED-160' in guess) && !('DOOR-1' in guess), `${title}: ${JSON.stringify(guess)}`);
  const fx = placeFixtures(dxf.blocks, mPerUnit, { ...guess, A$C5F2: 'bath' }, f.rooms);
  assert(fx.length === 4 && shaftPoints(f.rooms, mPerUnit).length === 1, `${title}: fixtures`);
  if (!o.angle) {
    // the test plan has y up, so 0 = back towards smaller y
    const rot = Object.fromEntries(fx.map((q) => [q.type, q.rot]));
    assert(rot.wc === 90 && rot.lav === 0 && rot.bath === 0 && rot.sink === 0, `${title}: ${JSON.stringify(rot)}`);
    const wc = fx.find((q) => q.type === 'wc')!;
    assert(Math.abs(wc.x - 8.65) < 0.06 && Math.abs(wc.y - 4) < 0.01, `${title}: closet at ${wc.x}, ${wc.y}`);
  }
}

// two names in one open space, and a room whose wall is missing
const wall = (x1: number, y1: number, x2: number, y2: number): { type: 'LINE'; layer: string; x: number; y: number; points: number[] } => ({ type: 'LINE', layer: 'WALLS', x: x1, y: y1, points: [x2, y2] });
const text = (x: number, y: number, t: string): { type: 'TEXT'; layer: string; x: number; y: number; text: string } => ({ type: 'TEXT', layer: 'T', x, y, text: t });
const f = findRooms({ metresPerUnit: 1, entities: [wall(0, 0, 8, 0), wall(8, 0, 8, 5), wall(8, 5, 0, 5), wall(0, 5, 0, 0), wall(8, 0, 14, 0), wall(14, 0, 14, 5), text(1, 1, 'RECEPTION'), text(5, 1, 'DINING'), text(10, 1, 'OFFICE')] });
assert(f.rooms.length === 1 && f.rooms[0].check === 'several names' && f.rooms[0].name === 'RECEPTION / DINING' && f.open[0].name === 'OFFICE', 'open space');
assert(findRooms({ metresPerUnit: 1, entities: [] }).rooms.length === 0, 'empty plan');
console.log('recognition: OK');
