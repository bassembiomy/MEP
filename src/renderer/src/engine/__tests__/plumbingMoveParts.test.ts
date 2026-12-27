/** Moving fixtures, shafts, chambers and plant by hand. */
import assert from 'node:assert';
import { towerProject } from './plumbingFixture';
import { designPlumbing } from '../plumbing/design';
import { chamberPoints, sewerPoint } from '../plumbing/drainage';
import { movePlumbing, withOwnChambers } from '../plumbing/moveParts';
import { wallSegments } from '../plumbing/wallSnap';

const p = towerProject();
const level = p.levels.find((l) => !l.below)!;
const walls = wallSegments(level.underlay);
const free = { walls: [], pull: 0 };
const wc = level.fixtures.find((f) => f.type === 'wc')!;

// a fixture near a wall keeps its back on it, whatever the pointer does across the wall
const along = movePlumbing(p, level.id, [wc.id], { x: -0.6, y: 0.12 }, { walls, pull: 0.1 });
assert(!along.problem, along.problem);
const wc2 = along.project.levels.find((l) => l.id === level.id)!.fixtures.find((f) => f.id === wc.id)!;
assert(Math.abs(wc2.y - wc.y) < 0.01 && wc2.rot === wc.rot && Math.abs(wc2.x - wc.x + 0.6) < 0.06, JSON.stringify(wc2));
// its pipes follow
assert.notDeepStrictEqual(designPlumbing(along.project).floorPipes[level.id], designPlumbing(p).floorPipes[level.id]);
// not onto another fixture
const other = level.fixtures.find((f) => f.id !== wc.id && !['fd', 'gd', 'rd'].includes(f.type))!;
const on = movePlumbing(p, level.id, [wc.id], { x: other.x - wc.x, y: other.y - wc.y }, free);
assert(on.problem && on.project === p);
// a group moves as it is
const group = movePlumbing(p, level.id, level.fixtures.map((f) => f.id), { x: 0.5, y: 0 }, free).project.levels.find((l) => l.id === level.id)!;
group.fixtures.forEach((f, i) => assert(Math.abs(f.x - level.fixtures[i].x - 0.5) < 1e-6 && f.rot === level.fixtures[i].rot));
// an automatic chamber becomes a stored one and only that one moves
const auto = chamberPoints(p);
const own = withOwnChambers(p, [auto[0].id]);
const c = chamberPoints(movePlumbing(own.project, level.id, own.ids, { x: 0, y: 1 }, free).project);
assert.strictEqual(c.length, auto.length);
assert(Math.abs(c[0].y - auto[0].y - 1) < 1e-6 && c[1].y === auto[1].y);
// the sewer
const s = movePlumbing(p, level.id, ['sewer'], { x: 2, y: 1 }, free).project;
assert(Math.abs(sewerPoint(s).x - sewerPoint(p).x - 2) < 1e-6);
designPlumbing(s);
// lines up with another shaft
const [a, b] = p.shafts;
if (b) {
  const r = movePlumbing(p, level.id, [a.id], { x: 0.5, y: b.y - a.y + 0.04 }, { walls, pull: 0.1 });
  assert.strictEqual(r.guides.y, b.y);
}
console.log('plumbingMoveParts: all tests passed');
