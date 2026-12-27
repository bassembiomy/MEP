/** Air conditioning, fire and plumbing on the same small floors: coordination leaves no hard clash and nothing loose. */
import { useProjectStore as store } from '../../store/projectStore';
import type { Zone } from '../../store/projectStore';
import { levelsFromProjects, type BimSettings, type BimSources } from '../bim/bimLevels';
import { type BimElement, type V2 } from '../bim/bimTypes';
import { buildBimModel } from '../bim/buildModel';
import { findClashes } from '../bim/clash';
import { continuityOf } from '../bim/continuity';
import { withPlaces } from '../bim/places';
import { coordinate } from '../bim/resolve';
import { RouteMap, treePipes } from '../bim/routeTree';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import * as FM from '../fireProtection/project/fireProjectModel';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { mmPerPixel } from '../hvacDrawing/components';
import { designPlumbing } from '../plumbing/design';
import { FIXTURE_BLOCKS, newLevel, newProject, placeBlock } from '../plumbing/plumbingFile';
import { mmDrawing, rect, wall } from './fireProjectFixture';

let failed = 0;
const check = (name: string, ok: boolean, detail = ''): void => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`); };
FM.registerFloorFinishedHook(floorFinishedHook);
FM.registerProjectFinishedHook(riserProjectFinishedHook);

// a tree of pipes round columns with one gap
const block = (x: number, y0: number, y1: number): BimElement => ({ id: `w${x}${y0}`, disc: 'BUILDING', system: 'COLUMN', cat: 'column', family: '', type: '', levelId: 'g', nets: [], ref: '', parts: [{ k: 'prism', pts: [[x, y0], [x + 0.2, y0], [x + 0.2, y1], [x, y1]], z0: 0, z1: 3 }] });
const map = new RouteMap([block(2, -5, 1), block(2, 2, 5)], [0, 0], { x0: -1, y0: -4, x1: 6, y1: 4 }, 0.1);
const tree = map.tree(2.5, 0.01, [[{ at: [5, 0], cost: 0 }], [{ at: [5, 3], cost: 0 }]], () => true);
const pipes = tree ? treePipes(tree) : [];
check('two units are reached through the gap', !!tree && pipes.every((p) => [p.a, p.b].every((q) => q[0] < 1.9 || q[0] > 2.3 || (q[1] > 1.09 && q[1] < 1.91))));
check('the shared pipe carries both units, and every pipe rises from the riser', pipes.some((p) => p.units.length === 2) && pipes.every((p) => p.b[2] > p.a[2]));
check('no way through a closed gap', map.tree(2.5, 0, [[{ at: [5, 0], cost: 0 }]], () => false) === null);

const project = store.getState().project;
const px = 1000 / mmPerPixel(project);
const run = (name: string, system: string, rooms: number[][], blockAt: [number, number], shaft: V2): void => {
  const W = Math.max(...rooms.flatMap((r) => r.filter((_, i) => !(i % 2))));
  const H = Math.max(...rooms.flatMap((r) => r.filter((_, i) => i % 2)));
  store.setState({ zones: rooms.map((r, i) => ({ id: `z${i}`, name: `R${i}`, points: r.map((v) => Math.round(v * px)), spaceTypeId: 'office', ceilingHeight: project.units === 'metric' ? 3 : 10, occupants: 4, diffusers: [], ducts: [], systemType: system }) as unknown as Zone), levels: [], selectedZoneId: 'z0' });
  store.getState().designRooms(rooms.map((_, i) => `z${i}`));
  let fire = FM.createFireProject({ name: 'T', number: '1', designer: 'T' });
  const level = FM.addLevel(fire, { name: 'Ground Floor', elevationM: 0, floorToFloorM: 3.6 });
  fire = FM.setDrawing(level.project, level.id, mmDrawing('x.dxf', [wall(rect(0, 0, (W + 4) * 1000, H * 1000))]));
  for (const r of rooms) fire = FM.addRoom(fire, level.id, { polygon: r.map((v) => Math.round(v * 1000)), roomTypeId: 'office' }).project;
  fire = FM.addStairArea(fire, level.id, { polygon: rect(W * 1000 + 500, 0, 3000, 5000), tag: 'ST-1' }).project;
  fire = FM.addSystem(fire, level.id, { kind: 'sprinkler', systemType: 'wet' }).project;
  fire = FM.setFloorFinished(fire, level.id, true);
  const pl = newProject('office');
  const underlay = { fileName: 'x', unit: 'm', sure: true, entities: [], bbox: { minX: 0, minY: 0, maxX: W + 4, maxY: H }, layers: {} } as unknown as NonNullable<(typeof pl.levels)[number]['underlay']>;
  pl.levels = [{ ...newLevel('Ground Floor', { floorToFloor: 3.6, people: 5, fixtures: placeBlock(FIXTURE_BLOCKS[0], ...blockAt, 0) }), underlay }, { ...newLevel('Roof', { use: 'roof', areaM2: 100 }), underlay }];
  pl.shafts = [{ id: 's1', tag: 'SH-1', x: shaft[0], y: shaft[1] }];
  const src: BimSources = { hvac: { project, levels: [{ id: 'g', name: 'Ground Floor', elevation: 0, zones: store.getState().zones, dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] }, fire, plumbing: { project: pl, design: designPlumbing(pl) } };
  const set: BimSettings = { levels: levelsFromProjects(src), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} };
  const r = coordinate(src, set);
  const own = withPlaces(r.riser ? { ...src, hvac: { ...src.hvac, project: { ...project, condensateRiser: r.riser } } } : src, r.places ?? {});
  const m = buildBimModel(own, r.settings);
  const hard = findClashes(m, r.settings).filter((c) => c.kind === 'hard');
  const c = continuityOf(m);
  check(`${name}: ${r.before} clashes before, none hard after`, !hard.length, hard.slice(0, 4).map((q) => `${q.a.id} x ${q.b.id}`).join('; '));
  check(`${name}: nothing loose`, !c.floating.length && c.open.every((q) => q.service === 'hot'), [...c.floating.map((g) => g[0].id), ...c.open.map((q) => `${q.fixture.id} ${q.service}`)].slice(0, 4).join('; '));
};
const two = [[0, 0, 7, 0, 7, 5, 0, 5], [7.2, 0, 12, 0, 12, 5, 7.2, 5]];
run('ducted units', 'concealed', two, [9, 1.5], [12.6, 4]);
run('fan coils', 'fcu', two, [9, 1.5], [12.6, 4]);
run('cassettes', 'cassette', two, [9, 1.5], [12.6, 4]);
run('wall units, narrow room', 'high-wall', [[0, 0, 8, 0, 8, 2.4, 0, 2.4]], [5, 1.2], [8.6, 2]);

if (failed) { console.log(`${failed} checks failed`); process.exit(1); }
console.log('All coordination checks passed');
