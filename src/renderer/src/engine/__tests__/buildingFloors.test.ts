/** One set of floors for HVAC, fire, plumbing and the model: a floor made once is the same floor everywhere. */
import './noWasm';
import { type DxfEntity } from '../../store/projectStore';
import { addFloor, addTo, contentOn, deleteFloor, floorIn, floorsNow, follow, heightGaps, levelOn, matchHeights, openFloor, planOn, remember, renameFloor, setFloorHeight, setFloorPlan, useBuildingStore } from '../../store/buildingStore';
import { bimSources, effectiveSettings, useBimStore } from '../../store/bimStore';
import { useFireProjectStore } from '../../store/fireProjectStore';
import { usePlumbingStore } from '../../store/plumbingStore';
import { useProjectStore } from '../../store/projectStore';
import { boundsOf } from '../bim/bimTypes';
import { buildBimModel, placer } from '../bim/buildModel';
import { parseBimFile, serializeBimFile } from '../bim/bimFile';
import { planFromFile, planOf } from '../building/floorPlan';
import { newLevel } from '../plumbing/plumbingFile';

const assert = (c: boolean, m: string): void => { if (!c) throw new Error(`Assertion failed: ${m}`); };
const close = (a: number, b: number, tol = 0.01): boolean => Math.abs(a - b) <= tol;
const [hvac, fire, pl] = [useProjectStore, useFireProjectStore, usePlumbingStore];
const rect = (x: number, y: number, w: number, h: number): DxfEntity => ({ type: 'LWPOLYLINE', points: [x, y, x + w, y, x + w, y + h, x, y + h, x, y], layer: 'WALL' });
/** 20 x 12 m plan in millimetres, far from zero as architects draw. */
const file = (name: string): ReturnType<typeof planFromFile> => planFromFile({ entities: [rect(50000, 80000, 20000, 12000), rect(50000, 86000, 8000, 6000)], bbox: { minX: 50000, maxX: 70000, minY: 80000, maxY: 92000 }, insUnits: 4 }, name);
const floor = (name: string) => { const f = floorsNow().find((q) => q.name === name); assert(!!f, `floor ${name} in ${floorsNow().map((q) => q.name).join()}`); return f!; };
const names = (): string => floorsNow().map((f) => f.name).join();
const reset = (): void => {
  hvac.getState().newProject(); fire.getState().newProject(); pl.getState().newProject();
  useBimStore.setState({ settings: { ...useBimStore.getState().settings, levels: [], offsets: {}, leftOut: [] } });
  useBuildingStore.setState({ last: null, shown: null, message: null });
};

// --- the floor and its plan are made in HVAC, then used in the other disciplines
reset();
assert(names() === 'Ground Floor', `a new building has one floor, not the plumbing template: ${names()}`);
setFloorPlan(floor('Ground Floor').id, file('ground.dxf'), 'hvac');
const px = hvac.getState().dxfBoundingBox!.maxX / 20;
hvac.getState().addZone([1, 1, 7, 1, 7, 5, 1, 5].map((v) => v * px));
hvac.getState().designRooms(hvac.getState().zones.map((z) => z.id));
remember('hvac');

follow('plumbing');
assert(pl.getState().project.levels.map((l) => l.name).join() === 'Ground Floor,Roof', `plumbing takes the floors of the building: ${pl.getState().project.levels.map((l) => l.name).join()}`);
assert(floorIn('plumbing', floorsNow(), bimSources())?.name === 'Ground Floor', 'the same floor is open in plumbing');
assert(pl.getState().project.levels[0].underlay?.fileName === 'ground.dxf', 'with its plan');
pl.getState().updateLevel(pl.getState().activeLevelId, { fixtures: [{ id: 'f1', type: 'wc', x: 12, y: 6, rot: 0 } as never] });

openFloor(floor('Ground Floor').id, 'fire');
const fl = fire.getState().project.levels;
assert(fl.length === 1 && fl[0].name === 'Ground Floor' && fl[0].drawing?.fileName === 'ground.dxf' && fl[0].drawing.scaleSource === 'insunits', 'fire gets the floor and its plan on the first click');
const sizes = (['hvac', 'fire', 'plumbing'] as const).map((d) => planOf(bimSources(), d, levelOn(floor('Ground Floor'), d, bimSources())!)!);
for (const p of sizes) assert(close(p.w, 20) && close(p.h, 12), `plan ${p.w} x ${p.h}`);
for (const p of sizes) assert(p.entities[1].points!.every((v, i) => close(v, sizes[0].entities[1].points![i])), 'the plan has the same orientation in every discipline');

// one floor in the model, one plan on the other
const src = bimSources();
const set = effectiveSettings(useBimStore.getState().settings, src);
const g = set.levels.find((l) => l.name === 'Ground Floor')!;
assert(!!g.hvac && !!g.fire && g.plumbing === 0, 'one floor of the model carries the three disciplines');
const at = placer(src, set.shift);
// the same corner of the small room, in the coordinates of each discipline
const k = 1 / fire.getState().project.levels[0].drawing!.metresPerUnit;
const world = [at.hvac(g.hvac!).at(8 * px, 6 * px), at.fire(g.fire!).at(8 * k, -6 * k), at.plumbing(pl.getState().project.levels[0].id).at(8, 6)];
for (const w of world) assert(close(w[0], world[0][0]) && close(w[1], world[0][1]), `same place in the model: ${world.map((q) => q.map((v) => v.toFixed(2)).join()).join(' | ')}`);
const model = buildBimModel(src, set);
assert([...new Set(model.elements.filter((e) => e.disc !== 'BUILDING' && e.system !== 'STORM').map((e) => e.levelId))].join() === g.id, 'HVAC and plumbing parts stand on one level');

// sprinklers and their pipes stand on the same floor, inside the same room as the ducts
{
  const id = g.fire!;
  fire.getState().addSystem(id, { kind: 'sprinkler' } as never);
  // the room of 8 x 6 m in the corner of the plan, in the units of the fire drawing
  const room = fire.getState().addRoom(id, { polygon: [0, 0, 8 * k, 0, 8 * k, -6 * k, 0, -6 * k], name: 'Office', roomTypeId: 'office' });
  fire.getState().addStairArea(id, { polygon: [10 * k, 0, 13 * k, 0, 13 * k, -5 * k, 10 * k, -5 * k], tag: 'ST-1' });
  assert(!!room, `fire room: ${fire.getState().lastError}`);
  fire.getState().setFloorFinished(id, true);
  assert(fire.getState().project.levels[0].status === 'finished', `floor finished: ${fire.getState().lastError} ${JSON.stringify(fire.getState().project.levels[0].rooms.map((r) => [r.protection, r.sprinklers.length, r.systemId]))}`);
  const now = bimSources();
  const m = buildBimModel(now, effectiveSettings(useBimStore.getState().settings, now));
  const parts = m.elements.filter((e) => e.system === 'SPRINKLER');
  const heads = parts.filter((e) => /sprinkler|head/i.test(e.family) && e.cat !== 'pipe');
  const pipes = parts.filter((e) => e.cat === 'pipe');
  assert(heads.length > 0, `sprinklers in the model: ${parts.length}, ${[...new Set(parts.map((e) => e.cat + ' ' + e.family))].join('; ')}`);
  assert(parts.every((e) => e.levelId === g.id), 'on the floor of the ducts');
  const box = (list: typeof parts): number[] => list.map((e) => boundsOf(e.parts)).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])]);
  const [h, d] = [box(heads), box(m.elements.filter((e) => e.system === 'SUPPLY'))];
  // plan corner at 0,0, y up in the model
  for (const [what, b] of [['sprinklers', h], ['ducts', d]] as const) assert(b[0] > -0.1 && b[3] < 8.1 && b[4] < 0.1 && b[1] > -6.1, `${what} inside the room: ${b.map((v) => v.toFixed(2)).join()}`);
  assert(h[2] > 2 && h[5] < 3.5, `under the slab of the floor: ${h[2]} to ${h[5]}`);
  fire.getState().setFloorFinished(id, false);
  console.log(`fire on the shared floor: ${heads.length} sprinklers, ${pipes.length} pipes`);
}

// --- names, new floors and heights go everywhere
renameFloor(g.id, 'Lobby');
assert(hvac.getState().levels[0].name === 'Lobby' && fire.getState().project.levels[0].name === 'Lobby' && pl.getState().project.levels[0].name === 'Lobby', 'one name');
const first = addFloor('fire', { name: 'First Floor', height: 4, below: false, plan: file('first.dxf') });
assert(names() === 'Lobby,First Floor,Roof', `under the roof: ${names()}`);
assert(floorIn('fire', floorsNow(), bimSources())?.id === first, 'the new floor is open');
follow('hvac');
assert(floorIn('hvac', floorsNow(), bimSources())?.name === 'Lobby', 'a floor that HVAC lacks does not change what is open there');
openFloor(first, 'hvac');
assert(hvac.getState().levels.find((l) => l.id === hvac.getState().activeLevelId)!.name === 'First Floor' && hvac.getState().underlay?.fileName === 'first.dxf', 'HVAC on the new floor, with the plan imported in fire');
follow('plumbing');
openFloor(first, 'plumbing');
assert(pl.getState().project.levels.map((l) => l.name).join() === 'Lobby,First Floor,Roof', `order in plumbing: ${pl.getState().project.levels.map((l) => l.name).join()}`);
assert(floorsNow().filter((f) => f.name === 'First Floor').length === 1 && floor('Roof').plumbing === 2, 'links hold after a floor is put between');
setFloorHeight(floor('Lobby').id, 5);
assert([hvac.getState().levels.find((l) => l.name === 'First Floor')!.elevation, fire.getState().project.levels.find((l) => l.name === 'First Floor')!.elevationM, pl.getState().design.storeys[1].z, floor('First Floor').elev].every((v) => close(v, 5)), 'one height');
assert(floorsNow().every((f) => heightGaps(f, bimSources()).length === 0), 'no gaps left');

// a basement renumbers the plumbing storeys, the links stay
const base = addFloor('plumbing', { name: 'Basement', height: 3.2, below: true });
assert(names() === 'Basement,Lobby,First Floor,Roof' && close(floor('Basement').elev, -3.2) && floor('Lobby').elev === 0, `basement: ${floorsNow().map((f) => `${f.name} ${f.elev}`).join()}`);
assert(contentOn(floor('Lobby'), 'plumbing', bimSources()) === 1 && contentOn(floor('Basement'), 'plumbing', bimSources()) === 0, 'the fixture stays on its floor');
assert(pl.getState().project.levels[0].below, 'below the ground in plumbing');

// saved and opened again
const file2 = parseBimFile(serializeBimFile({ settings: useBimStore.getState().settings, hvac: '{}', fire: '{}', plumbing: '{}' }));
assert(JSON.stringify(effectiveSettings(file2.settings, bimSources()).levels.map((l) => [l.name, l.hvac, l.fire, l.plumbing])) === JSON.stringify(floorsNow().map((l) => [l.name, l.hvac, l.fire, l.plumbing])), 'links in the building file');
deleteFloor(base);
assert(names() === 'Lobby,First Floor,Roof' && pl.getState().project.levels.length === 3 && contentOn(floor('Lobby'), 'plumbing', bimSources()) === 1, `deleted: ${names()}`);

// --- projects drawn separately, before the shared floors
reset();
hvac.getState().setLevelPlan(hvac.getState().activeLevelId, { dxfEntities: [rect(0, 0, 100, 60)], dxfBoundingBox: { minX: 0, minY: 0, maxX: 100, maxY: 60 }, underlay: { fileName: 'typical.dxf', unit: 'mm', sure: true } });
hvac.getState().addZone([1, 1, 90, 1, 90, 50, 1, 50]);
const f1 = fire.getState().addLevel({ name: 'L-01', elevationM: 4.5, floorToFloorM: 3.5 })!;
fire.getState().setPlan(f1, { fileName: 'typical.dxf', entities: [rect(0, 0, 20000, 12000)], sure: true });
const both = floorsNow();
assert(both.length === 1 && !!both[0].hvac && both[0].fire === f1, `the same drawing is the same floor, also at another height: ${names()}`);
assert(heightGaps(both[0], bimSources()).length === 1, 'the difference in height is shown');
matchHeights();
assert(floorsNow().length === 1 && heightGaps(floorsNow()[0], bimSources()).length === 0, 'and can be cleared');

// different drawings at different heights stay different floors, and none is lost
reset();
hvac.getState().addZone([1, 1, 90, 1, 90, 50, 1, 50]);
fire.getState().addLevel({ name: 'Second', elevationM: 8, floorToFloorM: 3.5 });
assert(names() === 'Ground Floor,Second', `both floors are listed: ${names()}`);
// the user puts them together
useBimStore.getState().link(floor('Ground Floor').id, 'fire', floor('Second').fire);
assert(!!floor('Ground Floor').hvac && !!floor('Ground Floor').fire, 'linked by hand');
assert(names() === 'Ground Floor', `the floor it came from is gone: ${names()}`);
useBimStore.getState().link(floor('Ground Floor').id, 'fire', null);
assert(!floor('Ground Floor').fire && !floorsNow().some((f) => !!f.fire), 'left out by hand');

// a plumbing project with its own floors keeps them
reset();
pl.getState().change((p) => ({ ...p, levels: [newLevel('Shop', { people: 10 }), newLevel('Roof', { use: 'roof' })] }));
hvac.getState().addZone([1, 1, 90, 1, 90, 50, 1, 50]);
follow('plumbing');
assert(pl.getState().project.levels.map((l) => l.name).join() === 'Shop,Roof', 'own floors are not replaced');
assert(floorsNow()[0].plumbing === 0 && !!floorsNow()[0].hvac, 'and join by height');
addTo(floorsNow()[1].id, 'hvac');
assert(hvac.getState().levels.length === 2 && planOn(floorsNow()[1], bimSources()) === null, 'roof level in HVAC');
console.log('building floors: all checks passed');
