/**
 * Acceptance tests — fire project tree model: levels, typical ranges, drawings, rooms & room types,
 * stair areas, systems of every kind. Run: npx tsx <file>
 */
import {
  createFireProject,
  addLevel,
  updateLevel,
  removeLevel,
  makeTypical,
  removeFromTypical,
  resolveLevel,
  setDrawing,
  calibrateLevel,
  confirmScale,
  addRoom,
  updateRoom,
  removeRoom,
  addStairArea,
  updateStairArea,
  removeStairArea,
  addSystem,
  removeSystem
} from '../fireProtection/project/fireProjectModel';
import {
  ROOM_TYPES,
  CUSTOM_ROOM_TYPE_ID,
  findRoomType,
  matchRoomTypeByLabel,
  mostDemandingHazard
} from '../fireProtection/project/roomTypes';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import { SIMPLE_FIRE_INPUT } from '../fireProtection/defaults';
import { assert, assertThrows, rect, text, mmDrawing, buildFixture } from './fireProjectFixture';

// 1. New project
{
  const p = createFireProject({ name: 'P' });
  assert(p.schemaVersion === 1, 'schemaVersion 1');
  assert(p.info.name === 'P' && p.info.units === 'SI', 'info defaults');
  assert(p.levels.length === 0 && p.status === 'open', 'empty, open');
  assert(p.pumpRoom.levelId === null && p.pumpRoom.systems.length === 0, 'empty pump room');
  assert(JSON.stringify(p.settings) === JSON.stringify(SIMPLE_FIRE_INPUT), 'settings start from SIMPLE_FIRE_INPUT');
  assert(p.building.sprinklered === true && p.building.roofSlopeLessThan4in12 === true, 'building defaults');
  assert(p.generated.riser === null && p.generated.stale === false, 'generated empty');
  console.log('✓ new project');
}

// 2. Levels — ordering, roof rules, removal
{
  let p = createFireProject();
  const ids: Id[] = [];
  for (const [name, el] of [
    ['Level 1', 4],
    ['Ground Floor', 0],
    ['B1', -3.5]
  ] as const) {
    const r = addLevel(p, { name, elevationM: el });
    p = r.project;
    ids.push(r.id);
  }
  assert(p.levels.map((l) => l.name).join(',') === 'B1,Ground Floor,Level 1', 'levels sorted by elevation');
  assert(new Set(ids).size === 3, 'unique ids');
  assert(p.levels.every((l) => l.status === 'draft' && l.typicalOf === null && l.drawing === null), 'new levels are empty drafts');
  assert(p.levels.find((l) => l.name === 'B1')!.floorToFloorM === 3.5, 'default floor-to-floor 3.5 m');

  p = updateLevel(p, ids[0], { elevationM: -7 }); // Level 1 → lowest
  assert(p.levels[0].id === ids[0], 'update re-sorts');
  p = updateLevel(p, ids[0], { elevationM: 4, name: 'L1' });
  assert(p.levels[2].name === 'L1', 'rename + re-sort back');

  const roof = addLevel(p, { name: 'Roof', elevationM: 8, isRoof: true });
  p = roof.project;
  assertThrows(() => addLevel(p, { name: 'Roof 2', elevationM: 12, isRoof: true }), /roof/i, 'second roof refused');
  assertThrows(() => addLevel(p, { name: 'Above', elevationM: 12 }), /roof/i, 'level above the roof refused');
  assertThrows(() => updateLevel(p, ids[1], { elevationM: 20 }), /roof/i, 'moving a level above the roof refused');

  p = removeLevel(p, roof.id);
  assert(p.levels.length === 3, 'remove level');
  assertThrows(() => removeLevel(p, 'nope'), /level/i, 'unknown level');
  console.log('✓ levels');
}

// 3. Drawing & scale
{
  let p = createFireProject();
  const r = addLevel(p, { name: 'GF', elevationM: 0 });
  p = r.project;
  p = setDrawing(p, r.id, { ...mmDrawing('a.dxf', [text(1, 1, 'X')]), insUnits: 4 });
  let d = p.levels[0].drawing!;
  assert(d.metresPerUnit === 0.001 && d.scaleSource === 'insunits', 'mm drawing from INSUNITS');
  p = setDrawing(p, r.id, { ...mmDrawing('b.dxf', [text(1, 1, 'X')]), insUnits: null });
  d = p.levels[0].drawing!;
  assert(d.fileName === 'b.dxf' && d.scaleSource === 'assumed' && d.metresPerUnit === 0.001, 'missing INSUNITS → assumed mm');
  p = confirmScale(p, r.id);
  assert(p.levels[0].drawing!.scaleSource === 'confirmed', 'confirmScale');
  p = calibrateLevel(p, r.id, { x: 0, y: 0 }, { x: 600, y: 0 }, 6);
  d = p.levels[0].drawing!;
  assert(Math.abs(d.metresPerUnit - 0.01) < 1e-12 && d.scaleSource === 'calibrated', 'calibration sets cm scale');
  console.log('✓ drawing & scale');
}

// 4. Room types table
{
  const ids = ROOM_TYPES.map((t) => t.id);
  for (const id of [
    'office', 'residential', 'hotel-room', 'classroom', 'corridor', 'hospital-ward', 'restaurant', 'toilet',
    'parking', 'mechanical', 'laundry', 'kitchen', 'electrical', 'bakery', 'retail', 'storage',
    'data-center', 'telecom', 'control-room', 'generator', 'transformer', 'archive', 'shaft', 'custom'
  ]) {
    assert(ids.includes(id), `room type ${id} present`);
  }
  assert(new Set(ids).size === ids.length, 'room type ids unique');
  assert(CUSTOM_ROOM_TYPE_ID === 'custom', 'custom id');
  const t = (id: string) => findRoomType(id)!;
  assert(t('office').hazard === 'light' && t('office').protection === 'sprinkler', 'office LH sprinkler');
  assert(t('parking').hazard === 'ordinary-1', 'parking OH1');
  assert(t('mechanical').hazard === 'ordinary-1' && t('laundry').hazard === 'ordinary-1' && t('bakery').hazard === 'ordinary-1', 'OH1 group');
  assert(t('retail').hazard === 'ordinary-2' && t('kitchen').hazard === 'ordinary-2' && t('storage').hazard === 'ordinary-2', 'OH2 group');
  assert(t('electrical').classC && t('electrical').protection === 'sprinkler', 'electrical room: class C, sprinklered');
  assert(t('data-center').protection === 'clean-agent-fm200' && t('data-center').sensitiveElectronics, 'data center FM-200');
  assert(t('telecom').protection === 'clean-agent-fm200' && t('control-room').protection === 'clean-agent-fm200', 'telecom/control FM-200');
  assert(t('generator').protection === 'co2' && t('transformer').protection === 'co2', 'generator/transformer CO2');
  assert(t('archive').protection === 'clean-agent-fm200', 'archive FM-200');
  assert(t('shaft').protection === 'none', 'shaft unprotected');
  assert(findRoomType('nope') === undefined, 'unknown type → undefined');

  const m = (s: string) => matchRoomTypeByLabel(s)?.id ?? null;
  assert(m('CAR PARK') === 'parking' && m('Parking B1') === 'parking' && m('GARAGE') === 'parking', 'parking labels');
  assert(m('SERVER ROOM') === 'data-center', 'server room');
  assert(m('ELEC. ROOM') === 'electrical' && m('Electrical Room') === 'electrical', 'electrical labels');
  assert(m('Kitchen') === 'kitchen' && m('Office 101') === 'office' && m('LOBBY') === 'corridor', 'kitchen/office/lobby');
  assert(m('Generator Room') === 'generator' && m('STORE') === 'storage', 'generator/store');
  assert(m('XYZ') === null && m('') === null, 'no match → null');

  assert(mostDemandingHazard(['light', 'ordinary-2', 'ordinary-1']) === 'ordinary-2', 'most demanding hazard');
  assert(mostDemandingHazard(['extra-1', 'extra-2']) === 'extra-2', 'EH2 > EH1');
  assert(mostDemandingHazard([]) === null, 'none → null');
  console.log('✓ room types');
}

// 5. Rooms — auto type from label, overrides, systems
{
  let p = createFireProject();
  const lv = addLevel(p, { name: 'GF', elevationM: 0 });
  p = lv.project;
  p = setDrawing(p, lv.id, mmDrawing('gf.dxf', [text(500, 500, 'CAR PARK')]));

  const r1 = addRoom(p, lv.id, { polygon: rect(0, 0, 1000, 1000) });
  p = r1.project;
  let room = p.levels[0].rooms[0];
  assert(room.roomTypeId === 'parking' && room.name === 'CAR PARK', 'type + name from DXF label');
  assert(room.hazard === 'ordinary-1' && !room.hazardOverridden, 'hazard from type');
  assert(room.ceilingHeightM === findRoomType('parking')!.ceilingHeightM, 'ceiling from type');
  assert(room.systemId === null, 'no sprinkler system yet → unassigned');

  const r2 = addRoom(p, lv.id, { polygon: rect(2000, 0, 1000, 1000) });
  p = r2.project;
  assert(p.levels[0].rooms[1].roomTypeId === CUSTOM_ROOM_TYPE_ID && p.levels[0].rooms[1].name === 'Room 2', 'no label → Custom "Room 2"');

  const sp = addSystem(p, lv.id, { kind: 'sprinkler', systemType: 'wet' });
  p = sp.project;
  assert(p.levels[0].rooms.every((r) => r.systemId === sp.id), 'adding a sprinkler system assigns the unassigned sprinkler rooms');

  p = updateRoom(p, lv.id, r1.id, { hazard: 'extra-1' });
  room = p.levels[0].rooms[0];
  assert(room.hazard === 'extra-1' && room.hazardOverridden, 'hazard override');
  p = updateRoom(p, lv.id, r1.id, { roomTypeId: 'data-center' });
  room = p.levels[0].rooms[0];
  assert(room.hazard === 'extra-1', 'overridden hazard survives a type change');
  assert(room.protection === 'clean-agent-fm200' && room.systemId === null, 'protection follows type; no FM-200 system → unassigned');
  const fm = addSystem(p, lv.id, { kind: 'fm200' });
  p = fm.project;
  assert(p.levels[0].rooms[0].systemId === fm.id, 'FM-200 system picks up the server room');
  p = updateRoom(p, lv.id, r1.id, { resetOverrides: ['hazard'] });
  assert(p.levels[0].rooms[0].hazard === 'light' && !p.levels[0].rooms[0].hazardOverridden, 'reset override → type hazard');
  p = updateRoom(p, lv.id, r1.id, { protection: 'sprinkler' });
  room = p.levels[0].rooms[0];
  assert(room.protectionOverridden && room.systemId === sp.id, 'protection override re-assigns to the sprinkler system');
  assertThrows(() => updateRoom(p, lv.id, r1.id, { systemId: fm.id }), /system/i, 'system kind must match protection');
  assertThrows(() => updateRoom(p, lv.id, r1.id, { roomTypeId: 'bogus' }), /room type/i, 'unknown room type refused');
  p = updateRoom(p, lv.id, r1.id, { ceilingHeightM: 5.2, name: 'Server' });
  room = p.levels[0].rooms[0];
  assert(room.ceilingHeightM === 5.2 && room.ceilingOverridden && room.name === 'Server', 'ceiling override & rename');

  p = removeSystem(p, lv.id, sp.id);
  assert(p.levels[0].rooms.every((r) => r.systemId === null), 'removing a system unassigns its rooms');
  p = removeRoom(p, lv.id, r2.id);
  assert(p.levels[0].rooms.length === 1, 'remove room');
  console.log('✓ rooms');
}

// 6. Systems of every kind (+ pump room)
{
  let p = createFireProject();
  const lv = addLevel(p, { name: 'GF', elevationM: 0 });
  p = lv.project;
  for (const st of ['wet', 'dry', 'preaction', 'deluge'] as const) p = addSystem(p, lv.id, { kind: 'sprinkler', systemType: st }).project;
  p = addSystem(p, lv.id, { kind: 'standpipe' }).project;
  p = addSystem(p, lv.id, { kind: 'extinguishers' }).project;
  p = addSystem(p, lv.id, { kind: 'fm200' }).project;
  p = addSystem(p, lv.id, { kind: 'co2' }).project;
  const s = p.levels[0].systems;
  assert(s.length === 8, '8 systems');
  assert(new Set(s.map((x) => x.id)).size === 8, 'system ids unique');
  const kinds = s.map((x) => (x.kind === 'sprinkler' ? `sprinkler-${x.systemType}` : x.kind)).join(',');
  assert(kinds === 'sprinkler-wet,sprinkler-dry,sprinkler-preaction,sprinkler-deluge,standpipe,extinguishers,fm200,co2', kinds);
  const stp = s.find((x) => x.kind === 'standpipe');
  assert(stp?.kind === 'standpipe' && stp.standpipeClass === 'I' && stp.systemType === 'automatic-wet', 'standpipe defaults');
  assert(s.every((x) => x.name.length > 0), 'default names');
  const pr = addSystem(p, 'pumpRoom', { kind: 'sprinkler', systemType: 'deluge', name: 'Pump room deluge' });
  p = pr.project;
  assert(p.pumpRoom.systems.length === 1 && p.pumpRoom.systems[0].name === 'Pump room deluge', 'pump room system');
  p = removeSystem(p, 'pumpRoom', pr.id);
  assert(p.pumpRoom.systems.length === 0, 'remove pump room system');
  console.log('✓ systems');
}

// 7. Stair areas
{
  let p = createFireProject();
  const lv = addLevel(p, { name: 'GF', elevationM: 0 });
  p = lv.project;
  const a = addStairArea(p, lv.id, { polygon: rect(0, 0, 10, 10) });
  p = a.project;
  const b = addStairArea(p, lv.id, { polygon: rect(20, 0, 10, 10) });
  p = b.project;
  assert(p.levels[0].stairAreas.map((x) => x.tag).join(',') === 'ST-1,ST-2', 'default tags');
  p = removeStairArea(p, lv.id, a.id);
  p = addStairArea(p, lv.id, { polygon: rect(40, 0, 10, 10) }).project;
  assert(p.levels[0].stairAreas.map((x) => x.tag).sort().join(',') === 'ST-1,ST-2', 'freed tag reused');
  p = updateStairArea(p, lv.id, b.id, { servesRoof: true, tag: 'ST-9' });
  const st = p.levels[0].stairAreas.find((x) => x.id === b.id)!;
  assert(st.servesRoof && st.tag === 'ST-9', 'update stair');
  console.log('✓ stair areas');
}

// 8. Typical floors
{
  const { project, ids } = buildFixture();
  let p: FireProject = project;
  const l2 = resolveLevel(p, ids.l2);
  const l1 = resolveLevel(p, ids.l1);
  assert(l2.readOnly && !l1.readOnly, 'covered level read-only');
  assert(l2.ownerId === ids.l1 && l2.level.name === 'Level 2' && l2.level.elevationM === 7.5, 'own identity');
  assert(l2.rooms.length === 2 && l2.rooms === l1.rooms && l2.drawing === l1.drawing, 'shares owner content');
  const raw = p.levels.find((l) => l.id === ids.l2)!;
  assert(raw.rooms.length === 0 && raw.drawing === null && raw.typicalOf === ids.l1, 'covered level stores nothing');
  assertThrows(() => addRoom(p, ids.l2, { polygon: rect(0, 0, 1, 1) }), /typical/i, 'cannot edit a covered level');
  assertThrows(() => makeTypical(p, ids.gf, [ids.b1]), /empty/i, 'cannot cover a level that has content');
  assertThrows(() => makeTypical(p, ids.l2, [ids.gf]), /typical/i, 'a covered level cannot own a range');

  p = removeFromTypical(p, ids.l3);
  const l3 = resolveLevel(p, ids.l3);
  assert(!l3.readOnly && l3.rooms.length === 0 && l3.status === 'draft', 'removed from range → empty draft');

  p = removeLevel(p, ids.l1);
  const l2b = resolveLevel(p, ids.l2);
  assert(!l2b.readOnly && l2b.level.typicalOf === null && l2b.rooms.length === 0, 'owner removed → covered levels become empty drafts');
  console.log('✓ typical floors');
}

console.log('\nAll fire project model tests passed.');
