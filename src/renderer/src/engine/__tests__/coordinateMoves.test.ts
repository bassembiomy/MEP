/** Sprinklers and rods that step out of the way, and floor standing units without space for a return duct. */
import { useProjectStore as store } from '../../store/projectStore';
import type { Zone } from '../../store/projectStore';
import { levelsFromProjects, type BimSettings, type BimSources } from '../bim/bimLevels';
import type { BimElement } from '../bim/bimTypes';
import { buildBimModel, placer } from '../bim/buildModel';
import { findClashes, type Clash } from '../bim/clash';
import { allowedAbove, blockedBy } from '../bim/spray';
import { standpipesMoved, stepsAside, withStandpipeMoved } from '../bim/moveHeads';
import { continuityOf } from '../bim/continuity';
import { headJob, headsMoved, withHeadsMoved } from '../bim/moveHeads';
import { clearRods } from '../bim/unitHangers';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import * as FM from '../fireProtection/project/fireProjectModel';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { mmPerPixel } from '../hvacDrawing/components';
import { isReturn } from '../hvacDrawing/tags';
import { lacksReturn } from '../hvacEdit/returnPath';
import { designPlumbing } from '../plumbing/design';
import { blockedShafts, inTheWay, withFreeShafts } from '../plumbing/clearStacks';
import { newLevel, newProject } from '../plumbing/plumbingFile';
import { mmDrawing, rect, wall } from './fireProjectFixture';

let failed = 0;
const check = (name: string, ok: boolean, detail = ''): void => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`); };
FM.registerFloorFinishedHook(floorFinishedHook);
FM.registerProjectFinishedHook(riserProjectFinishedHook);
const solid = (id: string, cat: BimElement['cat'], parts: BimElement['parts'], levelId: string): BimElement => ({ id, disc: 'HVAC', system: 'SUPPLY', cat, family: '', type: '', levelId, nets: [id], ref: '', parts });
const block = (x: number, y: number, hx: number, hy: number, z0: number, z1: number): BimElement['parts'][number] => ({ k: 'prism', pts: [[x - hx, y - hy], [x + hx, y - hy], [x + hx, y + hy], [x - hx, y + hy]], z0, z1 });

const project = store.getState().project;
const px = 1000 / mmPerPixel(project);
const plumbing = newProject('office');
const sources = (zones: Zone[], fire = FM.createFireProject({ name: 'T', number: '1', designer: 'T' })): BimSources => ({ hvac: { project, levels: zones.length ? [{ id: 'g', name: 'Ground Floor', elevation: 0, zones, dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] : [] }, fire, plumbing: { project: plumbing, design: designPlumbing(plumbing) } });
const settings = (src: BimSources): BimSettings => ({ levels: levelsFromProjects(src), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} });

// a sprinkler with a duct in its place
{
  let fire = FM.createFireProject({ name: 'T', number: '1', designer: 'T' });
  const level = FM.addLevel(fire, { name: 'Ground Floor', elevationM: 0, floorToFloorM: 3.6 });
  fire = FM.setDrawing(level.project, level.id, mmDrawing('x.dxf', [wall(rect(0, 0, 14000, 8000))]));
  fire = FM.addRoom(fire, level.id, { polygon: rect(0, 0, 10000, 8000), roomTypeId: 'office' }).project;
  fire = FM.addStairArea(fire, level.id, { polygon: rect(10500, 0, 3000, 5000), tag: 'ST-1' }).project;
  fire = FM.addSystem(fire, level.id, { kind: 'sprinkler', systemType: 'wet' }).project;
  fire = FM.setProjectFinished(FM.setFloorFinished(fire, level.id, true), true);
  const src = sources([], fire);
  const set = settings(src);
  const m = buildBimModel(src, set);
  const head = m.elements.find((e) => e.cat === 'sprinkler')!;
  const p = head.parts[0];
  const [x, y, z] = p.k === 'rod' ? p.b : [0, 0, 0];
  const duct = solid('duct', 'duct', [block(x, y, 0.15, 0.15, z - 0.05, z + 0.25)], head.levelId);
  const clash: Clash = { a: head, b: duct, kind: 'hard', depth: 0.05, at: [x, y, z] };
  const job = headJob(fire, clash, [...m.elements, duct], m.levels, (id) => placer(src, set.shift).fire(id).at, false);
  const moved = job && job.tries.map((t) => withHeadsMoved(fire, job.levelId, job.roomId, t.to)).find((q) => q);
  check('a sprinkler under a duct has a place beside it', !!moved);
  const after = moved && buildBimModel({ ...src, fire: moved }, set);
  const near = after ? after.elements.filter((e) => e.cat === 'sprinkler').map((e) => { const q = e.parts[0]; return q.k === 'rod' ? Math.max(Math.abs(q.b[0] - x), Math.abs(q.b[1] - y)) : 0; }) : [0];
  check('no sprinkler is left in the duct, and none is lost', Math.min(...near) > 0.18 && near.length === m.elements.filter((e) => e.cat === 'sprinkler').length, String(Math.min(...near)));
  check('only one branch line or head moved', !!moved && headsMoved(fire, moved) >= 1 && headsMoved(fire, moved) <= 3);
  check('the floor stays finished and still passes the checks of the fire module', !!moved && moved.status === 'finished' && FM.validateLevelForFinish(moved, level.id).length === 0 && moved.levels[0].generated.floorPiping!.systems[0].calc.passes);
  const room = fire.levels[0].rooms[0];
  const h = room.sprinklers[0];
  check('a move that breaks the spacing of NFPA 13 is refused', withHeadsMoved(fire, level.id, room.id, new Map([[h.id, { x: h.x + 2200, y: h.y }]])) === null);
}

// a hanger rod of a unit under a drain
{
  const unit = solid('u', 'unit', [block(0, 0, 0.5, 0.3, 2.7, 3), { k: 'rod', a: [-0.4, 0.33, 2.8], b: [-0.4, 0.33, 3.4], r: 0.005 }, { k: 'rod', a: [0.4, 0.33, 2.8], b: [0.4, 0.33, 3.4], r: 0.005 }], 'g');
  const drain = { ...solid('d', 'pipe', [{ k: 'rod', a: [0.4, -2, 3.2], b: [0.4, 2, 3.2], r: 0.06 }], 'g'), disc: 'PLUMBING' as const, system: 'DRAINAGE' as const };
  const list = [unit, drain];
  clearRods(list);
  const [, a, b] = list[0].parts;
  check('the rod under the drain slides aside, the other one stays', a === unit.parts[1] && b.k === 'rod' && Math.abs(b.a[0] - 0.4) > 0.065 && Math.abs(b.a[0] - 0.4) < 0.45 && b.a[0] === b.b[0], JSON.stringify([a, b]));
}

// floor standing units in a room too narrow for a return duct
for (const system of ['packaged', 'ahu']) {
  const zone = { id: 'z', name: 'R', points: [0, 0, 1.9, 0.4, 1.6, 3, 0.2, 2.6].map((v) => Math.round(v * px)), spaceTypeId: 'office', ceilingHeight: project.units === 'metric' ? 3 : 10, occupants: 1, diffusers: [], ducts: [], systemType: system } as unknown as Zone;
  store.setState({ zones: [zone], levels: [], selectedZoneId: 'z' });
  store.getState().designRooms(['z']);
  const z = store.getState().zones[0];
  const src = sources([z]);
  const set = settings(src);
  const m = buildBimModel(src, set);
  check(`${system}: the room has its return air`, !lacksReturn(z, project) && (z.freeReturn?.length === 1 || z.diffusers.some(isReturn)));
  check(`${system}: every grille is connected in the model`, continuityOf(m).open.length === 0 && m.elements.some((e) => e.system === 'RETURN' && e.cat === 'air-terminal'));
  check(`${system}: no hard clash`, findClashes(m, set).every((c) => c.kind !== 'hard'));
  if (z.freeReturn) {
    // a wide room gets its return duct back
    store.setState({ zones: [{ ...z, points: [0, 0, 9, 0, 9, 7, 0, 7].map((v) => Math.round(v * px)) }] });
    store.getState().designRooms(['z']);
    const w = store.getState().zones[0];
    check(`${system}: a wide room has a return duct again`, !w.freeReturn && w.ducts.some((d) => d.type === 'return'));
  }
}

// a stack through a fixture, and a rain leader behind one
{
  const p = newProject('office');
  p.levels = [newLevel('Ground Floor', { floorToFloor: 3.6, people: 5, fixtures: [{ id: 'w', type: 'wc', x: 5, y: 3, rot: 0 }, { id: 'l', type: 'lav', x: 0, y: 6, rot: 90 }] }), newLevel('Roof', { use: 'roof', areaM2: 100, fixtures: [{ id: 'rd', type: 'rd', x: 1, y: 6, rot: 0 }, { id: 'r2', type: 'rd', x: 9, y: 2, rot: 0 }] })];
  p.shafts = [{ id: 's', tag: 'SH-1', x: 5, y: 3 }];
  const d = designPlumbing(p);
  check('a shaft on a fixture is reported with a way out', d.checks.some((c) => c.title === 'Shaft SH-1' && c.fix === 'shafts'));
  const q = withFreeShafts(p);
  const far = Math.hypot(q.shafts[0].x - 5, q.shafts[0].y - 3);
  check('the shaft moves to the nearest free place', far > 0.1 && far <= 2 && !blockedShafts(q).length && !designPlumbing(q).checks.some((c) => c.title === 'Shaft SH-1'), String(far));
  check('rain leaders pass beside the fixtures', d.leaders.length === 2 && d.leaders.every((l) => !inTheWay(p, [l.at])));
  check('a clear shaft stays', withFreeShafts(q) === q);
}

// a second heater farther away serves nothing
{
  const p = newProject('office');
  p.settings.hot = 'local';
  const at = (n: number): ReturnType<typeof newLevel> => newLevel('Ground Floor', { floorToFloor: 3.6, people: 5, fixtures: [{ id: 'l', type: 'lav', x: 2, y: 2, rot: 0 }, ...[2, 8].slice(0, n).map((x, i) => ({ id: `h${i}`, type: 'heater' as const, x, y: 3, rot: 0 }))] });
  p.shafts = [{ id: 's', tag: 'SH-1', x: 5, y: 5 }];
  const idle = (n: number): boolean => designPlumbing({ ...p, levels: [at(n)] }).checks.some((c) => c.title.startsWith('Water heaters'));
  check('an idle heater is reported', idle(2));
  check('a heater in use is not', !idle(1));
}

// the sprinklers of every floor take their water from a riser, with a standpipe in the stair and without one
for (const standpipe of [true, false]) {
  let fire = FM.createFireProject({ name: 'T', number: '1', designer: 'T' });
  for (let i = 0; i < 3; i++) {
    const level = FM.addLevel(fire, { name: `Level ${i}`, elevationM: 3.6 * i, floorToFloorM: 3.6 });
    fire = FM.setDrawing(level.project, level.id, mmDrawing('x.dxf', [wall(rect(0, 0, 14000, 8000))]));
    fire = FM.addRoom(fire, level.id, { polygon: rect(0, 0, 10000, 8000), roomTypeId: 'office' }).project;
    fire = FM.addStairArea(fire, level.id, { polygon: rect(10500, 0, 3000, 5000), tag: 'ST-1' }).project;
    fire = FM.addSystem(fire, level.id, { kind: 'sprinkler', systemType: 'wet' }).project;
    if (standpipe) fire = FM.addSystem(fire, level.id, { kind: 'standpipe' }).project;
    fire = FM.setFloorFinished(fire, level.id, true);
  }
  const src = sources([], FM.setProjectFinished(fire, true));
  const m = buildBimModel(src, settings(src));
  const c = continuityOf(m);
  check(`sprinklers reach their riser, ${standpipe ? 'combined standpipe' : 'own riser'}`, m.elements.filter((e) => e.cat === 'sprinkler').length > 10 && m.elements.some((e) => e.system === 'STANDPIPE' && e.cat === 'pipe') && !c.dry.length && !c.floating.length, `${c.dry.length} dry, ${c.floating.length} loose`);
}

// a standpipe with a fixture in its way finds another place in its stair, and the floor stays joined to it
{
  let fire = FM.createFireProject({ name: 'T', number: '1', designer: 'T' });
  const level = FM.addLevel(fire, { name: 'Ground Floor', elevationM: 0, floorToFloorM: 3.6 });
  fire = FM.setDrawing(level.project, level.id, mmDrawing('x.dxf', [wall(rect(0, 0, 14000, 8000))]));
  fire = FM.addRoom(fire, level.id, { polygon: rect(0, 0, 10000, 8000), roomTypeId: 'office' }).project;
  fire = FM.addStairArea(fire, level.id, { polygon: rect(10500, 0, 3000, 5000), tag: 'ST-1' }).project;
  fire = FM.addSystem(FM.addSystem(fire, level.id, { kind: 'sprinkler', systemType: 'wet' }).project, level.id, { kind: 'standpipe' }).project;
  fire = FM.setProjectFinished(FM.setFloorFinished(fire, level.id, true), true);
  const moved = withStandpipeMoved(fire, 'ST-1', 0.25, 0.5)!;
  const at = (p: typeof fire): number[] => { const e = buildBimModel(sources([], p), settings(sources([], p))).elements.find((q) => q.id === 'F-sp-ST-1-v0')!.parts[0]; return e.k === 'rod' ? [e.a[0], e.a[1]] : [0, 0]; };
  const [a, b] = [at(fire), at(moved)];
  check('the standpipe moves', Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - Math.hypot(0.25, 0.5)) < 0.01, `${a} ${b}`);
  check('it does not leave the stair', withStandpipeMoved(fire, 'ST-1', 5, 0) === null);
  const src = sources([], moved);
  check('the sprinklers stay joined to it', !continuityOf(buildBimModel(src, settings(src))).dry.length);
  check('one standpipe is counted', standpipesMoved(fire, moved) === 1 && standpipesMoved(fire, fire) === 0);
}

// NFPA 13 distances between a deflector and a duct that hangs lower, and what a sprinkler may push aside
{
  check('beam rule', allowedAbove(0.2) === 0 && allowedAbove(0.3) === 0.065 && allowedAbove(0.95) === 0.24 && allowedAbove(1.25) === 0.35);
  const duct = (z0: number): BimElement => ({ id: 'd', disc: 'HVAC', system: 'SUPPLY', cat: 'duct', family: '', type: '', levelId: 'g', parts: [{ k: 'prism', pts: [[0, 0], [4, 0], [4, 0.4], [0, 0.4]], z0, z1: z0 + 0.25 }], nets: [], ref: '' });
  const blocked = (y: number, z0: number): boolean => blockedBy([2, y], 2.6, 0, [duct(z0)]) !== null;
  check('a duct lower than the deflector blocks it nearby and not farther away', blocked(0.6, 2.36) && blocked(1.2, 2.36) && !blocked(1.35, 2.36));
  check('a duct over the deflector does not', !blocked(0.2, 2.65));
  const pipe = (system: BimElement['system']): BimElement => ({ ...duct(2), cat: 'pipe', system });
  check('water pipes step aside for a sprinkler, drains do not', stepsAside(pipe('COLD-WATER')) && !stepsAside(pipe('DRAINAGE')) && !stepsAside(duct(2)));
}

if (failed) { console.log(`${failed} checks failed`); process.exit(1); }
console.log('All moves passed');
