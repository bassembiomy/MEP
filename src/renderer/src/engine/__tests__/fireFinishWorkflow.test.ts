/**
 * Acceptance tests — Floor finished / Project finished checkpoints: validation, locking, reopen → stale,
 * project cascade, hooks. Run: npx tsx <file>
 */
import {
  createFireProject,
  addLevel,
  updateLevel,
  setDrawing,
  confirmScale,
  addRoom,
  addStairArea,
  addSystem,
  removeLevel,
  resolveLevel,
  validateLevelForFinish,
  setFloorFinished,
  validateProjectForFinish,
  setProjectFinished,
  registerFloorFinishedHook,
  registerProjectFinishedHook
} from '../fireProtection/project/fireProjectModel';
import type { FireProject, Id } from '../fireProtection/project/fireProjectTypes';
import { assert, assertThrows, rect, text, mmDrawing, buildFixture } from './fireProjectFixture';
import type { FloorPiping } from '../fireProtection/floor/floorTypes';
import type { SystemRiser } from '../fireProtection/riser/riserTypes';

const codes = (p: FireProject, id: Id): string => validateLevelForFinish(p, id).map((i) => i.code).sort().join(',');

// 1. Level validation, step by step
{
  let p = createFireProject();
  const lv = addLevel(p, { name: 'GF', elevationM: 0 });
  p = lv.project;
  assert(codes(p, lv.id) === 'no-drawing', `no drawing → ${codes(p, lv.id)}`);
  assertThrows(() => setFloorFinished(p, lv.id, true), /drawing/i, 'finish refused without a drawing');

  p = setDrawing(p, lv.id, { ...mmDrawing('gf.dxf', [text(500, 500, 'OFFICE')]), insUnits: null });
  assert(codes(p, lv.id) === 'no-rooms,scale-unconfirmed', `assumed scale + no rooms → ${codes(p, lv.id)}`);
  p = confirmScale(p, lv.id);

  const a = addRoom(p, lv.id, { polygon: rect(0, 0, 1000, 1000) });
  p = a.project;
  const b = addRoom(p, lv.id, { polygon: rect(500, 500, 1000, 1000), roomTypeId: 'office' });
  p = b.project;
  const issues = validateLevelForFinish(p, lv.id);
  const ov = issues.find((i) => i.code === 'rooms-overlap');
  assert(!!ov && ov.refs.includes(a.id) && ov.refs.includes(b.id), 'overlap names both rooms');
  const un = issues.find((i) => i.code === 'room-unprotected');
  assert(!!un && un.refs.length === 2, 'both sprinkler rooms lack a sprinkler system');
  assert(issues.every((i) => i.message.length > 10), 'readable messages');

  // fix: move room b, add a system
  p = { ...p, levels: p.levels.map((l) => ({ ...l, rooms: l.rooms.filter((r) => r.id !== b.id) })) };
  p = addRoom(p, lv.id, { polygon: rect(1000, 0, 1000, 1000), roomTypeId: 'office' }).project; // shares an edge
  p = addSystem(p, lv.id, { kind: 'sprinkler', systemType: 'wet' }).project;
  p = addStairArea(p, lv.id, { polygon: rect(3000, 0, 1000, 1000) }).project; // sub-project 3: riser stair
  assert(codes(p, lv.id) === '', `valid level → ${codes(p, lv.id)}`);

  // unknown room type (only possible from a hand-edited file)
  const broken: FireProject = {
    ...p,
    levels: p.levels.map((l) => ({ ...l, rooms: l.rooms.map((r, i) => (i === 0 ? { ...r, roomTypeId: 'bogus' } : r)) }))
  };
  assert(codes(broken, lv.id) === 'room-unknown-type', 'unknown room type flagged');
  console.log('✓ level validation');
}

// 2. Finish → lock → reopen → stale, hooks once per finish
{
  const { project, ids } = buildFixture();
  let p = project;
  const calls: Id[] = [];
  const unreg = registerFloorFinishedHook((proj, levelId) => {
    calls.push(levelId);
    return {
      ...proj,
      levels: proj.levels.map((l) => (l.id === levelId ? { ...l, generated: { floorPiping: { marker: levelId } as unknown as FloorPiping, agents: null, stale: false } } : l))
    };
  });

  assert(codes(p, ids.gf) === '', `fixture GF valid → ${codes(p, ids.gf)}`);
  p = setFloorFinished(p, ids.gf, true);
  let gf = p.levels.find((l) => l.id === ids.gf)!;
  assert(gf.status === 'finished', 'GF finished');
  assert(calls.length === 1 && calls[0] === ids.gf, 'hook called once with the level id');
  assert((gf.generated.floorPiping as unknown as { marker: Id }).marker === ids.gf, 'hook result applied');

  p = setFloorFinished(p, ids.gf, true);
  assert(calls.length === 1, 'finishing a finished level is a no-op');

  assertThrows(() => addRoom(p, ids.gf, { polygon: rect(0, 30000, 10, 10) }), /finished/i, 'finished level is locked (rooms)');
  assertThrows(() => addStairArea(p, ids.gf, { polygon: rect(0, 30000, 10, 10) }), /finished/i, 'locked (stairs)');
  assertThrows(() => addSystem(p, ids.gf, { kind: 'co2' }), /finished/i, 'locked (systems)');
  assertThrows(() => updateLevel(p, ids.gf, { elevationM: 0.5 }), /finished/i, 'locked (elevation)');
  assertThrows(() => removeLevel(p, ids.gf), /finished/i, 'locked (remove)');
  p = updateLevel(p, ids.gf, { name: 'Ground' });
  assert(p.levels.find((l) => l.id === ids.gf)!.name === 'Ground', 'rename allowed while finished');

  p = setFloorFinished(p, ids.gf, false);
  gf = p.levels.find((l) => l.id === ids.gf)!;
  assert(gf.status === 'stale' && gf.generated.stale, 'reopened → stale, generated piping stale');
  p = addRoom(p, ids.gf, { polygon: rect(0, 30000, 1000, 1000), roomTypeId: 'office' }).project;
  assert(p.levels.find((l) => l.id === ids.gf)!.rooms.length === 4, 'editable again');
  p = setFloorFinished(p, ids.gf, true);
  gf = p.levels.find((l) => l.id === ids.gf)!;
  assert(gf.status === 'finished' && !gf.generated.stale && calls.length === 2, 're-finish regenerates (hook again)');

  // typical: covered levels follow the owner and cannot be finished themselves
  assert(validateLevelForFinish(p, ids.l2).some((i) => i.code === 'level-covered'), 'covered level flagged');
  assertThrows(() => setFloorFinished(p, ids.l2, true), /typical/i, 'covered level cannot be finished directly');
  p = setFloorFinished(p, ids.l1, true);
  assert(resolveLevel(p, ids.l2).status === 'finished' && resolveLevel(p, ids.l3).status === 'finished', 'covered levels follow owner');
  assert(calls.length === 3, 'one hook call for the typical owner');
  unreg();
  p = setFloorFinished(p, ids.b1, true);
  assert(p.levels.find((l) => l.id === ids.b1)!.status === 'finished', 'B1 finished');
  assert(calls.length === 3, 'unregistered hook not called');
  console.log('✓ floor finish, lock, reopen, hooks');
}

// 3. Project finished
{
  assert(validateProjectForFinish(createFireProject()).map((i) => i.code).join(',') === 'no-levels', 'no levels');

  const { project, ids } = buildFixture();
  let p = project;
  let issues = validateProjectForFinish(p);
  const nf = issues.find((i) => i.code === 'level-not-finished');
  assert(!!nf && [ids.b1, ids.gf, ids.l1, ids.roof].every((id) => nf.refs.includes(id)) && !nf.refs.includes(ids.l2), 'owner levels listed, covered not');
  assertThrows(() => setProjectFinished(p, true), /finish/i, 'project finish refused');

  for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
  issues = validateProjectForFinish(p);
  assert(issues.length === 0, `all finished → no issues, got ${issues.map((i) => i.code).join(',')}`);

  let projectCalls = 0;
  const unreg = registerProjectFinishedHook((proj) => {
    projectCalls++;
    return { ...proj, generated: { riser: { ok: true } as unknown as SystemRiser, stale: false } };
  });
  p = setProjectFinished(p, true);
  assert(p.status === 'finished' && projectCalls === 1 && (p.generated.riser as unknown as { ok: boolean }).ok, 'project finished + hook');
  p = setProjectFinished(p, true);
  assert(projectCalls === 1, 'no-op when already finished');

  p = setFloorFinished(p, ids.b1, false);
  assert(p.status === 'stale' && p.generated.stale, 'reopening a level makes the project stale');
  assert(validateProjectForFinish(p).some((i) => i.code === 'level-not-finished'), 'needs the level again');
  p = setProjectFinished(setFloorFinished(p, ids.b1, true), true);
  assert(p.status === 'finished' && !p.generated.stale && projectCalls === 2, 'project re-finished');
  p = setProjectFinished(p, false);
  assert(p.status === 'stale' && p.generated.stale, 'unticking project → stale');
  unreg();

  // a project without any stair area cannot be finished
  let q = createFireProject();
  const lv = addLevel(q, { name: 'GF', elevationM: 0 });
  q = lv.project;
  q = setDrawing(q, lv.id, mmDrawing('x.dxf', [text(1, 1, 'OFFICE')]));
  q = addRoom(q, lv.id, { polygon: rect(0, 0, 100, 100), roomTypeId: 'shaft' }).project; // unprotected: floor finish needs no riser stair
  q = addSystem(q, lv.id, { kind: 'sprinkler', systemType: 'wet' }).project;
  q = setFloorFinished(q, lv.id, true);
  assert(validateProjectForFinish(q).map((i) => i.code).join(',') === 'no-stairs', 'no stairs');
  console.log('✓ project finish');
}

console.log('\nAll fire finish workflow tests passed.');
