/**
 * Acceptance tests — sub-project 3: heads in the project model, riser point placement, finish validation.
 * Run: npx tsx <file>
 */
import {
  addRoom,
  updateRoom,
  addHead,
  moveHead,
  removeHead,
  regenerateRoomHeads,
  setRiserPoint,
  removeStairArea,
  setFloorFinished,
  validateLevelForFinish
} from '../fireProtection/project/fireProjectModel';
import { autoRiserPoint, riserInStair } from '../fireProtection/floor/riserPlacement';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import type { FireProject, Id, Level } from '../fireProtection/project/fireProjectTypes';
import { assert, assertThrows, buildFixture, rect } from './fireProjectFixture';

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const lvl = (p: FireProject, id: Id): Level => p.levels.find((l) => l.id === id)!;

const { project, ids } = buildFixture();

// 1. Heads are laid automatically for sprinkler rooms only
{
  const gf = lvl(project, ids.gf);
  const office = gf.rooms[0]; // 30 × 20 m light hazard
  assert(office.protection === 'sprinkler' && office.sprinklers.length > 0, 'office has heads');
  assert(office.sprinklers.every((h) => !h.manual), 'auto heads');
  // 30 × 20 light: nx·ny smallest with S ≤ 4.572 and Sx·Sy ≤ 20.9 → 7 × 5 = 35 (4.29 × 4.0 = 17.1 m²)
  assert(office.sprinklers.length === 35, `office 35 heads, got ${office.sprinklers.length}`);
  const server = lvl(project, ids.l1).rooms[1];
  assert(server.protection === 'clean-agent-fm200' && server.sprinklers.length === 0, 'FM-200 room has no heads');
  console.log('✓ auto heads on addRoom');
}

// 2. Head editing: manual flag, regenerate, polygon change, protection change, finished lock
{
  let p = project;
  const gfId = ids.gf;
  const store = lvl(p, gfId).rooms[2]; // storage 5 × 10 m at (30000, 10000)
  const n0 = store.sprinklers.length;
  const r = addHead(p, gfId, store.id, { x: 32500, y: 12500 });
  p = r.project;
  let s = lvl(p, gfId).rooms[2];
  assert(s.sprinklers.length === n0 + 1 && s.sprinklers.find((h) => h.id === r.id)!.manual, 'added head is manual');
  const first = s.sprinklers[0];
  p = moveHead(p, gfId, store.id, first.id, { x: first.x + 100, y: first.y });
  s = lvl(p, gfId).rooms[2];
  assert(s.sprinklers[0].manual && near(s.sprinklers[0].x, first.x + 100, 1e-9), 'moved head is manual');
  p = removeHead(p, gfId, store.id, r.id);
  assert(lvl(p, gfId).rooms[2].sprinklers.length === n0, 'head removed');

  // polygon change with manual heads → heads kept, headsStale
  p = updateRoom(p, gfId, store.id, { polygon: rect(30000, 10000, 5000, 9000) });
  s = lvl(p, gfId).rooms[2];
  assert(s.headsStale === true && s.sprinklers.some((h) => h.manual), 'manual heads kept, room marked headsStale');
  p = regenerateRoomHeads(p, gfId, store.id);
  s = lvl(p, gfId).rooms[2];
  assert(!s.headsStale && s.sprinklers.length > 0 && s.sprinklers.every((h) => !h.manual), 'regenerate → fresh auto grid');
  // polygon change without manual heads → regenerated in place
  p = updateRoom(p, gfId, store.id, { polygon: rect(30000, 10000, 5000, 10000) });
  s = lvl(p, gfId).rooms[2];
  assert(!s.headsStale && s.sprinklers.every((h) => h.y >= 10000 && h.y <= 20000), 'auto heads follow the new polygon');
  // protection → FM-200 drops the heads
  p = updateRoom(p, gfId, store.id, { protection: 'clean-agent-fm200' });
  assert(lvl(p, gfId).rooms[2].sprinklers.length === 0, 'no heads for FM-200 protection');

  // a new room on a level gets heads immediately
  const added = addRoom(project, ids.gf, { polygon: rect(0, 21000, 6000, 4000), roomTypeId: 'office' });
  assert(lvl(added.project, ids.gf).rooms.find((x) => x.id === added.id)!.sprinklers.length === 2, '6 × 4 m office → 2 heads');

  const fin = setFloorFinished(project, ids.gf, true);
  assertThrows(() => addHead(fin, ids.gf, store.id, { x: 31000, y: 11000 }), /finished/, 'finished level is locked for heads');
  console.log('✓ head editing');
}

// 3. Auto riser point: nearest stair to the area-weighted centroid of the sprinklered rooms
{
  const gf = lvl(project, ids.gf);
  // GF sprinklered rooms: office (15, 10) 600 m², elec (32.5, 5) 50 m², storage (32.5, 15) 50 m² → centroid (17.5, 10).
  // ST-1 and ST-2 are equally near → the first stair in level order (ST-1). Closest boundary point (40, 6),
  // moved 0.3 m toward the stair centroid (42, 3) → (40.166, 5.750).
  const rp = autoRiserPoint(project, ids.gf)!;
  const st1 = gf.stairAreas.find((s) => s.tag === 'ST-1')!;
  assert(rp.stairId === st1.id && !rp.manual, 'ST-1 chosen, auto');
  assert(near(rp.x, 40166.4, 1) && near(rp.y, 5750.4, 1), `riser at (40166, 5750) mm, got (${rp.x.toFixed(1)}, ${rp.y.toFixed(1)})`);
  assert(riserInStair(gf, { x: rp.x, y: rp.y }) === st1.id, 'inside ST-1');
  assert(riserInStair(gf, { x: 20000, y: 10000 }) === null, 'office point is not in a stair');
  console.log('✓ auto riser point');
}

// 4. Manual riser and the same stair tag on the other levels
{
  let p = setRiserPoint(project, ids.gf, { x: 42000, y: 17000 });
  const gf = lvl(p, ids.gf);
  const st2 = gf.stairAreas.find((s) => s.tag === 'ST-2')!;
  assert(gf.riser !== null && gf.riser.manual && gf.riser.stairId === st2.id, 'manual riser in ST-2');
  assert(autoRiserPoint(p, ids.gf)!.manual, 'autoRiserPoint keeps a manual point');
  const l1 = autoRiserPoint(p, ids.l1)!;
  const l1st2 = lvl(p, ids.l1).stairAreas.find((s) => s.tag === 'ST-2')!;
  assert(l1.stairId === l1st2.id, 'Level 1 uses the stair with the same tag (ST-2)');
  assertThrows(() => setRiserPoint(p, ids.gf, { x: 20000, y: 10000 }), /stair/i, 'manual riser must be inside a stair');
  p = setRiserPoint(p, ids.gf, null);
  assert(lvl(p, ids.gf).riser === null, 'cleared back to auto');
  console.log('✓ manual riser / same tag');
}

// 5. Finish validation: no stair, heads with violations, riser no longer in a stair
{
  let p = project;
  for (const s of lvl(p, ids.gf).stairAreas) p = removeStairArea(p, ids.gf, s.id);
  assert(validateLevelForFinish(p, ids.gf).some((i) => i.code === 'no-stair-for-riser'), 'no-stair-for-riser');

  let q = project;
  const office = lvl(q, ids.gf).rooms[0];
  q = moveHead(q, ids.gf, office.id, office.sprinklers[0].id, { x: 50, y: office.sprinklers[0].y });
  const hv = validateLevelForFinish(q, ids.gf).find((i) => i.code === 'head-violations');
  assert(!!hv && hv.refs.includes(office.id) && /WALL_MIN|wall/i.test(hv.message), 'head-violations names the room and the rule');

  let w = setRiserPoint(project, ids.gf, { x: 42000, y: 17000 });
  const st2 = lvl(w, ids.gf).stairAreas.find((s) => s.tag === 'ST-2')!;
  w = removeStairArea(w, ids.gf, st2.id);
  assert(validateLevelForFinish(w, ids.gf).some((i) => i.code === 'riser-not-in-stair'), 'riser-not-in-stair after its stair was removed');
  assert(validateLevelForFinish(project, ids.gf).length === 0, 'fixture GF still valid');
  console.log('✓ finish validation');
}

// 6. Project file: heads and riser survive; old files get defaults
{
  const p = setRiserPoint(project, ids.gf, { x: 42000, y: 17000 });
  const back = parseFireProjectFile(serializeFireProject(p));
  assert(JSON.stringify(lvl(back, ids.gf).rooms[0].sprinklers) === JSON.stringify(lvl(p, ids.gf).rooms[0].sprinklers), 'heads round-trip');
  assert(lvl(back, ids.gf).riser!.manual, 'riser round-trip');
  const old = JSON.parse(serializeFireProject(project));
  for (const l of old.project?.levels ?? old.levels) {
    delete l.riser;
    for (const r of l.rooms) delete r.sprinklers;
  }
  const parsed = parseFireProjectFile(JSON.stringify(old));
  assert(parsed.levels.every((l) => l.riser === null && l.rooms.every((r) => Array.isArray(r.sprinklers))), 'older files get riser null and sprinklers []');
  console.log('✓ project file');
}

console.log('\nAll riser / head model tests passed.');
