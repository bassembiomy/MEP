/** Tank rooms that follow the user's outline and material, rain water, condensate: in the design, on the sheets and in the model. */
import { strict as assert } from 'node:assert';
import { levelsFromProjects, type BimSettings, type BimSources } from '../bim/bimLevels';
import { buildBimModel } from '../bim/buildModel';
import { DEFAULT_FIRE_INPUT } from '../fireProtection/defaults';
import { findClashes } from '../bim/clash';
import { coordinate } from '../bim/resolve';
import { mmPerPixel } from '../hvacDrawing/components';
import { estimateSystem } from '../pricing/estimate';
import { takeOff } from '../pricing/takeoff';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { createFireProject } from '../fireProtection/project/fireProjectModel';
import { condensateSize, designCondensate } from '../hvacCondensate';
import { generateHvacDrawings } from '../hvacDrawing/hvacSheets';
import { designPlumbing } from '../plumbing/design';
import { generatePlumbingDrawings } from '../plumbing/drawing/plSheets';
import { crossed, movePlumbing, plantIds } from '../plumbing/moveParts';
import { insideRoom, TANK_FAMILIES, TANK_MATERIALS } from '../plumbing/plantRoom';
import { newProject, parsePlumbing, serializePlumbing } from '../plumbing/plumbingFile';
import type { PlantChoice, PlantLayout, PlumbingProject, Point } from '../plumbing/plTypes';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { type ProjectMetadata, useProjectStore, type Zone } from '../../store/projectStore';
import { towerProject } from './plumbingFixture';
import { textCollisions } from './textCollisions';

const ground = (v: Partial<PlantChoice>, n = 6): PlumbingProject => { const p = towerProject(n); return { ...p, site: { ...p.site, plant: { ground: v } } }; };
const quad = (b: { x: number; y: number; rot: number; w: number; d: number }): Point[] => {
  const a = (b.rot * Math.PI) / 180;
  const [w, d] = [b.w / 2 - 0.01, b.d / 2 - 0.01];
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]) => ({ x: b.x + u * Math.cos(a) - v * Math.sin(a), y: b.y + u * Math.sin(a) + v * Math.cos(a) }));
};
const apart = (a: Point[], b: Point[]): boolean => [a, b].some((s) => [0, 1].some((i) => {
  const [nx, ny] = [s[i + 1].y - s[i].y, s[i].x - s[i + 1].x];
  const r = (q: Point[]): number[] => q.map((v) => v.x * nx + v.y * ny);
  return Math.max(...r(a)) <= Math.min(...r(b)) || Math.max(...r(b)) <= Math.min(...r(a));
}));
const sound = (r: PlantLayout, name: string): void => {
  const solid = [quad(r.body), ...r.blocks.filter((b) => b.placed).map(quad)];
  for (const s of solid) for (const q of s) assert(insideRoom(q, r.room), `${name}: a part stands outside the room`);
  solid.forEach((s, i) => solid.slice(i + 1).forEach((t) => assert(apart(s, t), `${name}: parts stand on each other`)));
  assert(r.blocks.every((b) => b.placed), `${name}: a set has no place`);
};

// ── the room follows every outline with every material ──
const turned = (pts: number[], deg: number): number[] => { const a = (deg * Math.PI) / 180; return pts.flatMap((v, i) => (i % 2 ? [] : [v * Math.cos(a) - pts[i + 1] * Math.sin(a) + 14, v * Math.sin(a) + pts[i + 1] * Math.cos(a) + 6])); };
const rooms: [string, number[]][] = [['wide', [2, 8, 14, 8, 14, 16, 2, 16]], ['L shape', [2, 4, 14, 4, 14, 10, 9, 10, 9, 17, 2, 17]], ['turned', turned([0, 0, 13, 0, 13, 9, 0, 9], 25)]];
for (const [name, outline] of rooms) for (const material of TANK_MATERIALS) {
  const p = ground({ outline, material });
  const d = designPlumbing(p);
  const r = d.plant.ground!;
  const id = `${name}, ${material}`;
  assert(r.drawn && r.tank.material === material, id);
  assert.deepEqual(r.problems.filter((q) => !q.includes('polyethylene')), [], id);
  sound(r, id);
  const area = r.tank.round ? (r.tank.round * Math.PI * r.tank.length ** 2) / 4 : r.tank.length * r.tank.width;
  assert(area * r.tank.depth >= r.tank.volumeM3 * 0.93, `${id}: ${(area * r.tank.depth).toFixed(1)} m3 for ${r.tank.volumeM3} m3`);
}
// a room that is too small is said, not hidden
assert(designPlumbing(ground({ outline: [2, 8, 6, 8, 6, 11, 2, 11] })).plant.ground!.problems.length > 0);
// a tall building gets a handy automatic room
const tall = towerProject(45);
const auto = designPlumbing({ ...tall, settings: { ...tall.settings, hot: 'central' } }).plant.ground!;
sound(auto, 'tall');
assert(Math.max(...auto.room.map((q) => q.x)) - Math.min(...auto.room.map((q) => q.x)) < 20, 'the automatic room is not a long corridor');

// ── moved by hand ──
const p0 = ground({ outline: [2, 8, 15, 8, 15, 17, 2, 17] });
const d0 = designPlumbing(p0);
const low = p0.levels[0].id;
const help = { walls: [], pull: 0, design: d0 };
const b0 = d0.plant.ground!.body;
const nudge = movePlumbing(p0, low, [plantIds.tank('ground')], { x: 0.4, y: 0 }, help);
assert(!nudge.problem && Math.abs(designPlumbing(nudge.project).plant.ground!.body.x - b0.x - 0.4) < 0.01, 'the tank stands where it was put');
assert(movePlumbing(p0, low, [plantIds.tank('ground')], { x: 30, y: 0 }, help).problem, 'never outside its room');
const r1 = designPlumbing(movePlumbing(p0, low, [plantIds.room('ground')], { x: 1, y: 2 }, help).project).plant.ground!;
r1.room.forEach((q, i) => assert(Math.abs(q.x - d0.plant.ground!.room[i].x - 1) < 1e-6 && Math.abs(q.y - d0.plant.ground!.room[i].y - 2) < 1e-6));
assert(Math.abs(r1.body.x - b0.x - 1) < 0.01, 'the tank goes with its room');
assert(movePlumbing(p0, low, [plantIds.corner('ground', 0)], { x: 20, y: 5 }, help).problem, 'sides must not cross');
assert(crossed([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 0 }, { x: 0, y: 2 }]) && !crossed([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }]));
const rl = d0.leaders[0];
const l1 = designPlumbing(movePlumbing(p0, low, [plantIds.leader(rl.id)], { x: 0, y: 1 }, help).project).leaders[0];
assert(Math.abs(l1.at.y - rl.at.y - 1) < 1e-6 && l1.drain.y === rl.drain.y, 'a leader moves alone');

// ── project file ──
const back = parsePlumbing(serializePlumbing(nudge.project));
assert.deepEqual(designPlumbing(back).plant.ground, designPlumbing(nudge.project).plant.ground);
const bad = JSON.parse(serializePlumbing(p0));
bad.project.site.plant.ground = { outline: [1, 'x', 3], material: 'gold', depth: -2, tank: { x: 'a' } };
bad.project.site.leaders = { a: { x: null, y: 2 } };
const read = parsePlumbing(JSON.stringify(bad)).site;
assert.deepEqual(read.plant!.ground, { outline: null, levelId: null, tank: null, rot: null, material: 'reinforced-concrete', depth: null, buried: false });
assert.deepEqual(read.leaders, {});

const sources = (z: Zone[], plumbing: PlumbingProject): BimSources => ({
  hvac: { project: useProjectStore.getState().project, levels: [{ id: 'x', name: 'Ground', elevation: 0, zones: z, dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] },
  fire: createFireProject({ name: 'x' } as never), plumbing: { project: plumbing, design: designPlumbing(plumbing) }
});
const settings = (s: BimSources): BimSettings => ({ levels: levelsFromProjects(s), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} });

// ── sheets and model hold the same parts ──
for (const material of ['reinforced-concrete', 'grp-sectional', 'polyethylene'] as const) {
  const q = ground({ outline: rooms[0][1], material });
  const p = { ...q, settings: { ...q.settings, hot: 'central' as const } };
  const d = designPlumbing(p);
  const g = generatePlumbingDrawings(p, d, '2026-12-25');
  assert.equal(textCollisions(g).length, 0, material);
  const words = g.entities.flatMap((e) => (e.kind === 'text' ? [e.text.toUpperCase()] : []));
  for (const w of [TANK_FAMILIES[material].name.toUpperCase(), 'RL-1', 'INTERCEPTOR', 'GWT-1']) assert(words.some((t) => t.includes(w)), `${material}: ${w} is on the sheets`);
  const src = sources([], p);
  const m = buildBimModel(src, settings(src));
  const some = (f: (e: (typeof m.elements)[number]) => boolean, what: string): void => assert(m.elements.some(f), `${material}: ${what} in the model`);
  some((e) => e.system === 'STORM', 'rain water pipes');
  some((e) => /interceptor/i.test(`${e.family} ${e.type}`), 'interceptor');
  some((e) => /heater/i.test(`${e.family} ${e.type}`), 'heaters');
  some((e) => /tank/i.test(e.family) && e.id.includes('GWT-1'), 'ground tank');
}

// ── condensate ──
assert.deepEqual([5, 20, 20.1, 60, 100, 200].map((t) => condensateSize(t).sizeIn), [0.75, 0.75, 1, 1.25, 1.5, 2]);
const project: ProjectMetadata = useProjectStore.getState().project;
const k = project.scale;
const room = (id: string, name: string, x: number, y: number, w: number, h: number, systemType: Zone['systemType']): Zone => {
  const z = { id, name, points: [x, y, x + w, y, x + w, y + h, x, y + h].map((v) => Math.round(v * k)), spaceTypeId: 'office', ceilingHeight: 2.8, occupants: 8, systemType, diffusers: [], ducts: [] } as Zone;
  return { ...z, ...designAirDistributionForZone(z, project).payload, systemType };
};
const zones = [room('a', 'Office', 0, 0, 9, 7, 'concealed'), room('b', 'Meeting', 9.2, 0, 7, 7, 'cassette'), room('c', 'Manager', 0, 7.2, 5, 5, 'high-wall')];
const c = designCondensate([{ id: 'x', zones }, { id: 'y', zones }], project)!;
assert(c.levels.length === 2 && c.levels[0].drops.length >= 3 && Math.abs(c.tons - 2 * c.levels[0].tons) < 1e-9);
assert.equal(c.source, 'outside');
assert.deepEqual(new Set(c.levels[0].drops.map((q) => q.lift)), new Set(['gravity', 'built-in pump', 'drain pump']));
for (const q of c.levels[0].pipes) assert(q.toB > q.toA, 'every pipe falls to the riser');
assert(Math.abs(Math.max(...c.levels[0].pipes.map((q) => q.tons)) - c.levels[0].tons) < 1e-9, 'the pipe at the riser carries the whole level');
const at = { x: Math.round(3 * k), y: Math.round(6 * k) };
assert.deepEqual(designCondensate([{ id: 'x', zones }], { ...project, condensateRiser: at })!.riser, at);
assert.equal(designCondensate([{ id: 'x', zones: [...zones, room('t', 'Toilet', 9.2, 7.2, 3, 3, 'concealed')] }], project)!.source, 'wet-room');
const hv = generateHvacDrawings({ project, zones });
assert.equal(textCollisions(hv).length, 0);
const hw = hv.entities.flatMap((e) => (e.kind === 'text' ? [e.text] : []));
assert(hw.some((t) => t.startsWith('CDR-1')) && hv.entities.some((e) => e.layer === 'M-CNDS-PIPE'), 'condensate on the equipment plan');
const hs = sources(zones, newProject());
const hm = buildBimModel(hs, settings(hs));
const cds = hm.elements.filter((e) => e.system === 'CONDENSATE');
assert(cds.some((e) => e.props?.Slope === '1 %') && cds.some((e) => e.cat === 'drain'), 'condensate in the model');

// ── nothing of the services runs through another part ──
const clashesOf = (q: BimSources): string[] => { const r = coordinate(q, settings(q)); return findClashes(buildBimModel(q, r.settings), { clearance: 0.025 }).map((v) => `${v.kind} ${v.a.id} x ${v.b.id}`); };
for (const n of [6, 23]) assert.deepEqual(clashesOf(sources([], towerProject(n))), [], `tower of ${n} floors`);
const hotTower = towerProject(20);
assert.deepEqual(clashesOf(sources([], { ...hotTower, settings: { ...hotTower.settings, hot: 'central' } })), [], 'tower with central hot water');
// a tank that the user puts on a drain is reported
const gd = towerProject(6).levels[0].fixtures.find((f) => f.type === 'gd')!;
const on = towerProject(6);
assert(designPlumbing({ ...on, site: { ...on.site, groundTank: { x: gd.x, y: gd.y - 4 } } }).plant.ground!.problems.some((q) => q.includes('garage drain')), 'a tank on a drain is said');

// ── the drain is priced by its drawn length ──
const one = { id: 'x', zones, elevation: 0 };
const drawn = designCondensate([one], project)!.levels[0].pipes.reduce((a, q) => a + Math.hypot(q.a.x - q.b.x, q.a.y - q.b.y), 0) * (mmPerPixel(project) / 1000);
const height = zones[0].ceilingHeight;
assert(Math.abs(takeOff(zones, project, [one]).items.drain - drawn - height) < 0.01, 'pipes of the plan and the riser');
assert(Math.abs(takeOff([...zones, ...zones], project, [one, { ...one, id: 'y', elevation: 3.5 }]).items.drain - 2 * drawn - height - 3.5) < 0.01, 'two floors');
const farther = takeOff(zones, { ...project, condensateRiser: { x: Math.round(-20 * k), y: 0 } }, [one]).items.drain;
assert(farther > drawn + height + 5, 'the length follows the riser');

// ── drain pumps: wall units always, ducted units as the model says, cassettes never ──
const wall = designCondensate([one], project)!.levels[0].drops.filter((q) => q.lift === 'drain pump').length;
const id = hs.hvac.levels[0].id;
const priced = hs.hvac.levels.map((l) => ({ id: l.id, zones: l.zones, elevation: l.elevation }));
assert(wall > 0 && takeOff(zones, project, [one]).items.drainPump === wall, 'wall units have a pump');
assert(hm.drainPumps[id] >= wall, 'the model counts the wall units too');
const far = { ...hs, hvac: { ...hs.hvac, project: { ...hs.hvac.project, condensateRiser: { x: Math.round(-60 * k), y: 0 } } } };
const fm = buildBimModel(far, settings(far));
const ducted = designCondensate([one], project)!.levels[0].drops.filter((q) => q.lift === 'gravity').length;
assert.equal(fm.drainPumps[id], wall + ducted, 'no unit drains by fall to a riser 60 m away');
const withPumps = estimateSystem(zones, far.hvac.project, '2026-12-01', priced, fm.drainPumps);
assert.equal(withPumps.lines.find((l) => l.key === 'drainPump')!.qty, wall + ducted);
assert(!withPumps.warnings.some((w) => w.includes('Drain pumps')));
assert(estimateSystem(zones, project, '2026-12-01', priced).warnings.some((w) => w.includes('Drain pumps')), 'a level outside the model is said');

// ── fire tank by material ──
for (const material of ['reinforced-concrete', 'grp-sectional', 'steel-bolted'] as const) {
  const r = designFireProtectionSystem({ ...DEFAULT_FIRE_INPUT, tankMaterial: material });
  const words = generateFireDrawings(r).entities.flatMap((e) => (e.kind === 'text' ? [e.text.toUpperCase()] : []));
  assert.equal(r.tank.material, material);
  assert.equal(words.some((t) => t.includes('NOZZLE')), material !== 'reinforced-concrete', `${material}: nozzle`);
}
console.log('Tank rooms, rain water and condensate: all checks passed');
