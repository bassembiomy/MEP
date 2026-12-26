import { assert } from './fireProjectFixture';
import { towerProject } from './plumbingFixture';
import { usePlumbingStore } from '../../store/plumbingStore';
import { insertChamber } from '../plumbing/drainage';
import { snapToWall, wallSegments } from '../plumbing/wallSnap';

const S = usePlumbingStore.getState;
// back to the wall, body on the side of the pointer
const walls = wallSegments(towerProject().levels[2].underlay);
const down = snapToWall({ x: 5, y: 6.3 }, walls, 0.8)!;
const up = snapToWall({ x: 5, y: 5.7 }, walls, 0.8)!;
const right = snapToWall({ x: 0.4, y: 14 }, walls, 0.8)!;
assert(down.y === 6 && down.rot === 0 && up.rot === 180 && right.x === 0 && right.rot === 270, `snap ${down.rot} ${up.rot} ${right.rot}`);
assert(snapToWall({ x: 5, y: 3 }, walls, 0.8) === null, 'no wall in reach');

// each connection keeps its own size, and a small fixture gets the code minimum
S().loadProject(towerProject());
const own = S().design.floorPipes[S().project.levels[3].id].filter((q) => q.fixtureId);
const lav = new Set(S().project.levels[3].fixtures.filter((f) => f.type === 'lav').map((f) => f.id));
assert(own.length > 10 && own.filter((q) => lav.has(q.fixtureId!) && q.service !== 'drain').every((q) => q.label === 'Ø20' && q.velocity <= 2), 'lavatory connections');

S().loadProject(towerProject());
assert(!S().dirty && S().past.length === 0, 'opened clean');
const typical = S().project.levels[3];
S().setActiveLevel(typical.id);
S().setSelection([S().project.shafts[1].id]);
S().removeSelected();
assert(S().project.shafts.length === 1 && S().design.drainage.stacks.length === 1 && S().dirty, 'shaft removed and designed again');
S().undo();
assert(S().project.shafts.length === 2 && S().design.drainage.stacks.length === 2, 'undo');
S().redo();
assert(S().project.shafts.length === 1, 'redo');
S().undo();

// the pumped discharge enters a chamber and never lies along the drain between the chambers
const pumped = S().design.mains.filter((q) => q.service === 'pumped');
const end = pumped[pumped.length - 1];
const into = S().design.drainage.chambers.find((q) => q.tag === end.to)!;
assert(end.b.x === into.x && end.b.y === into.y && pumped.every((q) => !(q.a.y === into.y && q.b.y === into.y)), 'pumped discharge');

S().setSelection(['auto-1']);
const n = S().design.drainage.chambers.length;
S().removeSelected();
assert(S().design.drainage.chambers.length === n - 1, 'an automatic chamber can be removed');
S().change((p) => ({ ...p, site: { ...p.site, chambers: insertChamber(p, { id: 'c', x: 16, y: 20 }) } }));
assert(S().design.drainage.chambers.length === n && S().project.site.chambers[1].id === 'c', 'a chamber joins the run in order');

S().addLevel('below');
assert(S().project.levels[0].name === 'Basement 3' && S().design.storeys[0].z < -9, 'new lowest basement');
S().addLevel('above');
assert(S().project.levels[S().project.levels.length - 1].use === 'roof', 'a floor goes under the roof');
const made = S().activeLevelId;
S().copyLayout(typical.id, made);
const copy = S().project.levels.find((l) => l.id === made)!;
assert(copy.fixtures.length === typical.fixtures.length && copy.fixtures[0].id !== typical.fixtures[0].id, 'layout copied with new ids');

S().importUnderlay({ entities: [{ type: 'LINE', layer: 'A-WALL', x: 0, y: 0, points: [20000, 12000] }], bbox: { minX: 0, minY: 0, maxX: 20000, maxY: 12000 }, insUnits: 4 }, 'a.dxf');
let u = S().project.levels.find((l) => l.id === made)!.underlay!;
assert(u.bbox.maxX === 20 && u.entities[0].y === 12 && u.layers['A-WALL'].visible, 'plan in metres, y down');
S().moveUnderlay(1, -2);
u = S().project.levels.find((l) => l.id === made)!.underlay!;
assert(u.bbox.minX === 1 && u.entities[0].y === 10, 'plan moved');
S().setUnderlayUnit('cm');
assert(Math.abs(S().project.levels.find((l) => l.id === made)!.underlay!.bbox.maxX - 210) < 1e-6, 'unit corrected');
console.log('plumbingStore: OK');
