/** Nothing hangs in the air and every fixture and grille reaches its source: random plumbing projects and all kinds of units. */
import { levelsFromProjects, type BimSources } from '../bim/bimLevels';
import { buildBimModel } from '../bim/buildModel';
import { type Continuity, continuityNotes, continuityOf, jointsOf } from '../bim/continuity';
import { writeBimIfc } from '../bim/ifc';
import { type BimModel, boundsOf } from '../bim/bimTypes';
import { checkRoomHeads, headRulesFor, layoutRoomHeads } from '../fireProtection/floor/sprinklerLayout';
import { addLevel, createFireProject } from '../fireProtection/project/fireProjectModel';
import { mmPerPixel } from '../hvacDrawing/components';
import { FIXTURE_TYPES } from '../plumbing/codes';
import { levelLinks, placeHeaters } from '../plumbing/connect';
import { designPlumbing } from '../plumbing/design';
import { FIXTURE_BLOCKS, newLevel, newProject, placeBlock } from '../plumbing/plumbingFile';
import type { Fixture, PlumbingProject } from '../plumbing/plTypes';
import { useProjectStore as store } from '../../store/projectStore';
import { towerProject } from './plumbingFixture';

let failed = 0;
const check = (name: string, ok: boolean, detail = ''): void => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`); };
type Zones = ReturnType<typeof store.getState>['zones'];
const model = (p: PlumbingProject, zones: Zones = []): BimModel => {
  const src: BimSources = { hvac: { project: store.getState().project, levels: [{ id: 'g', name: 'Ground', elevation: 0, zones, dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] }, fire: createFireProject({ name: 'x' }), plumbing: { project: p, design: designPlumbing(p) } };
  return buildBimModel(src, { levels: levelsFromProjects(src), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} });
};
const text = (c: Continuity): string => [...c.open.slice(0, 3).map((q) => `${q.fixture.id} no ${q.service}`), ...c.floating.slice(0, 3).map((g) => `${g[0].id} floats`)].join('; ');

// the tower: all but the public lavatories of the ground floor, which have no heater
const tower = model(towerProject(6));
const t = continuityOf(tower);
check('tower: every fixture has its water and drain', t.fixtures > 100 && t.open.every((q) => q.service === 'hot' && q.fixture.type === 'LAV' && q.fixture.levelId === tower.levels.find((l) => l.elev === 0)?.id), text(t));
check('tower: nothing hangs in the air', !t.floating.length, text(t));
check('the missing heater is in the notes', continuityNotes(tower, true).some((n) => n.status === 'WARN' && n.text.includes('without hot water')));
// ports for the IFC file: each fixture and pipe has one, and they lie on both parts
const joints = jointsOf(tower);
const joined = new Set(joints.flatMap((j) => [j.a.id, j.b.id]));
check('every pipe and fixture has a port', tower.elements.filter((e) => ['pipe', 'pipe-fitting', 'valve'].includes(e.cat) || e.props?.Needs).every((e) => joined.has(e.id)));
check('the IFC file joins them', (writeBimIfc(tower).match(/=IFCRELCONNECTSPORTS\(/g) ?? []).length === joints.length);
// a cut pipe is found
const riser = tower.elements.filter((e) => e.system === 'COLD-WATER' && e.cat === 'pipe' && e.levelId === tower.levels[2].id);
check('a removed pipe is found', continuityOf({ ...tower, elements: tower.elements.filter((e) => !riser.includes(e)) }).open.some((q) => q.service === 'cold'));

// random buildings
for (let n = 0; n < 24; n++) {
  let sd = n * 7919 + 13;
  const r = (): number => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const pick = <T,>(l: readonly T[]): T => l[Math.floor(r() * l.length)];
  const p = newProject(pick(['residential', 'hotel', 'office'] as const));
  let id = 0;
  const one = (): Fixture => ({ id: `f${n}-${id++}`, type: pick(FIXTURE_TYPES.filter((q) => q !== 'gd' && q !== 'rd' && q !== 'heater')), x: r() * 18, y: r() * 12, rot: pick([0, 90, 180, 270, 37.5]) });
  const set = (): Fixture[] => (r() < 0.5 ? Array.from({ length: 3 + Math.floor(r() * 9) }, one) : Array.from({ length: 1 + Math.floor(r() * 3) }, () => placeBlock(pick(FIXTURE_BLOCKS), 2 + r() * 14, 2 + r() * 9, pick([0, 90, 180, 270]))).flat()).filter((f) => f.type !== 'heater');
  p.levels = [...(r() < 0.4 ? [newLevel('B1', { below: true, floorToFloor: 3.2, fixtures: set() })] : []), newLevel('G', { floorToFloor: 4, people: 5, fixtures: set() }), newLevel('T', { count: 1 + Math.floor(r() * 9), people: 10, fixtures: set() }), newLevel('Roof', { use: 'roof', floorToFloor: 3 })];
  p.shafts = [{ id: 's1', tag: 'SH-1', x: 3 + r() * 5, y: 2 + r() * 8 }, ...(r() < 0.5 ? [{ id: 's2', tag: 'SH-2', x: 11 + r() * 6, y: 2 + r() * 8 }] : [])];
  p.settings = { ...p.settings, hot: pick(['local', 'central', 'none'] as const) };
  // the button of the plan gives every level its heaters
  let k = 0;
  if (p.settings.hot === 'local') p.levels = p.levels.map((l) => ({ ...l, fixtures: [...l.fixtures, ...placeHeaters(p, l, () => `h${n}-${k++}`)] }));
  const c = continuityOf(model(p));
  const d = designPlumbing(p);
  const links = p.levels.map((l) => levelLinks(p, l, d.floorPipes[l.id] ?? []));
  check(`building ${n + 1}, ${p.settings.hot} hot water: ${c.fixtures} fixtures connected`, !c.open.length && !c.floating.length, text(c));
  check(`building ${n + 1}: the plan says the same`, links.every((q) => !q.open.length && !q.noHeater && !q.idle.length), JSON.stringify(links.map((q) => [q.open, q.idle, q.noHeater])));
}

// air side: the terminals, pipes and drains of every kind of unit
const project = store.getState().project;
const px = 1000 / mmPerPixel(project);
const shapes: Record<string, number[]> = { narrow: [0, 0, 5.6, 0, 5.6, 1.6, 0, 1.6], small: [0, 0, 3, 0, 3, 1.5, 0, 1.5], corridor: [0, 0, 10, 0, 10, 1.6, 0, 1.6], square: [0, 0, 5, 0, 5, 4, 0, 4], long: [0, 0, 12, 0, 12, 2, 0, 2], hall: [0, 0, 20, 0, 20, 12, 0, 12], L: [0, 0, 10, 0, 10, 5, 5, 5, 5, 10, 0, 10] };
for (const system of ['concealed', 'packaged', 'fcu', 'ahu', 'cassette', 'high-wall'] as const) for (const [name, pts] of Object.entries(shapes)) {
  const z = { id: 'z1', name, points: pts.map((v) => Math.round(v * px + 100)), spaceTypeId: 'office', ceilingHeight: project.units === 'metric' ? 3 : 10, occupants: 4, diffusers: [], ducts: [], systemType: system } as unknown as Zones[number];
  store.setState({ zones: [z], levels: [], selectedZoneId: 'z1' });
  store.getState().designRooms(['z1']);
  if (['packaged', 'ahu'].includes(system) && ['narrow', 'small', 'corridor'].includes(name)) continue; // no floor space for such a unit, the room status says so
  const built = model(newProject('office'), store.getState().zones);
  const c = continuityOf(built);
  check(`${system}, ${name}: air, water and drain are joined`, !c.open.length && !c.floating.length, text(c));
  const outside = built.elements.filter((e) => e.cat === 'outdoor-unit');
  check(`${system}, ${name}: outdoor units stand on something`, outside.every((u) => built.elements.some((e) => e.cat === 'slab' && e.id !== u.id && Math.abs(boundsOf(e.parts)[5] - boundsOf(u.parts)[2]) < 0.35 && boundsOf(e.parts)[0] < boundsOf(u.parts)[3] && boundsOf(e.parts)[3] > boundsOf(u.parts)[0])), outside.map((u) => u.id).join());
}

// levels of two projects that are nearly one floor are named
const near = createFireProject({ name: 'T', number: '1', designer: 'T' });
const twoLevels = [{ elevationM: 0, name: 'Ground Floor' }, { elevationM: 1.2, name: 'Level X' }].reduce((p, l) => addLevel(p, { ...l, floorToFloorM: 3 }).project, near);
const lv: BimSources = { hvac: { project, levels: [{ id: 'g', name: 'Ground Floor', elevation: 0, zones: [], dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] }, fire: twoLevels, plumbing: { project: newProject('office'), design: designPlumbing(newProject('office')) } };
check('levels too close to be storeys are in the notes', buildBimModel(lv, { levels: levelsFromProjects(lv), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} }).notes.some((n) => n.text.includes('too low for a storey')));

// heads of rooms that are not rectangles meet every spacing rule
const settings = near.settings;
for (const hazard of ['light', 'ordinary-1', 'ordinary-2'] as const) {
  const bad: string[] = [];
  for (let k = 0; k < 48; k++) {
    let sd = k * 7919 + 13;
    const r = (): number => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const [w, h] = [5 + r() * 20, 5 + r() * 20];
    const [a, b] = [1.5 + r() * (w / 2 - 2), 1.5 + r() * (h / 2 - 2)];
    const outline = [[0, 0, w, 0, w, b, a, b, a, h, 0, h], [0, 0, w, 0, w, h, w - a, h, w - a, b, a, b, a, h, 0, h], [0, 0, w, 0, w, b, w - a, b, w - a, h, a, h, a, b, 0, b], [0, 0, w, 0, w - a, h, b / 3, h * 0.9], [0, 0, w, 0, 0, h]][k % 5];
    const room = { id: 'r', name: 'r', polygon: outline.map((v) => Math.round(v * 1000)), hazard, overrides: {} } as unknown as Parameters<typeof headRulesFor>[0];
    const rules = headRulesFor(room, 'wet', settings);
    const faults = checkRoomHeads(room, layoutRoomHeads(room, 0.001, rules), 0.001, rules);
    if (faults.length) bad.push(`${k}: ${faults.map((q) => q.code).join('+')}`);
  }
  check(`sprinklers of 40 odd rooms, ${hazard}`, !bad.length, bad.join('; '));
}

if (failed) { console.log(`${failed} checks failed`); process.exit(1); }
console.log('All connection checks passed');
