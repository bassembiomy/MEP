/** Duct and pipe fittings: the shapes that the canvas, the sheets and the fitting schedule share. */
import { useProjectStore } from '../../store/projectStore';
import { type DuctRun, type Pt, buildDuctGeometry, fittingSchedule } from '../ducts/ductGeometry';
import { routeOrthogonalSupply } from '../ducts/orthogonalRoute';
import { mmPerPixel, outdoorUnitsOutside, refrigerantRoute } from '../hvacDrawing/components';
import { outdoorUnitsOf, sizeText, unitsOf } from '../hvacDrawing/tags';
import { isPointInPolygon } from '../geometry';
import { drawPipes, odOfLabel } from '../pipes/pipeGeometry';

let failed = 0;
const check = (name: string, ok: boolean, info: unknown = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(info)}`}`);
  if (!ok) failed++;
};
const run = (id: string, points: Pt[], widthMm: number, branch = false): DuctRun => ({ id, service: 'supply', branch, points, widthMm, heightMm: 250 });
const kinds = (g: { pieces: { kind: string }[] }): Record<string, number> => g.pieces.reduce<Record<string, number>>((m, p) => ({ ...m, [p.kind]: (m[p.kind] ?? 0) + 1 }), {});

// ---- ducts
const elbow = buildDuctGeometry([run('a', [[0, 0], [3000, 0]], 400), run('b', [[3000, 0], [3000, 3000]], 400)], [], []);
const bend = elbow.pieces.find((p) => p.kind === 'elbow')!;
const radii = bend.walls.map((w) => { const c: Pt = [2400, 600]; return w.map((p) => Math.round(Math.hypot(p[0] - c[0], p[1] - c[1]))); });
check('elbow: centre line radius 1.5 W, walls at 1 W and 2 W', radii.flat().every((r) => r === 400 || r === 800) && new Set(radii.flat()).size === 2, radii);
const tight = buildDuctGeometry([run('a', [[0, 0], [500, 0]], 500), run('b', [[500, 0], [500, 500]], 500)], [], []);
check('elbow without room: square with vanes', kinds(tight)['vaned-elbow'] === 1 && !kinds(tight).elbow, kinds(tight));

const red = buildDuctGeometry([run('a', [[0, 0], [3000, 0]], 600), run('b', [[3000, 0], [6000, 0]], 400)], [], []);
const cone = red.pieces.find((p) => p.kind === 'reducer')!;
check('reducer: at most 15 degrees each side', (100 / cone.lengthMm) <= Math.tan((15.5 * Math.PI) / 180), cone.lengthMm);

const tee = buildDuctGeometry([run('a', [[0, 0], [3000, 0]], 500), run('b', [[3000, 0], [6000, 0]], 500), run('c', [[3000, 0], [3000, 2500]], 250, true)], [], []);
check('branch: take-off with 45 degree entry and a damper', kinds(tee)['take-off'] === 1 && tee.dampers.length === 1 && tee.dampers[0].ductId === 'c', [kinds(tee), tee.dampers]);
const shoe = tee.pieces.find((p) => p.kind === 'take-off')!;
const xs = shoe.outline.map((p) => p[0]);
check('take-off: the entry widens on the upstream side only', Math.min(...xs) <= 2875 - 95 && Math.max(...xs) <= 2876 + 250, [Math.min(...xs), Math.max(...xs)]);

const flex = buildDuctGeometry([run('a', [[300, 0], [4000, 0]], 250)], [{ x: 0, y: 0, halfX: 300, halfY: 450 }], [{ x: 4000, y: 0, half: 200, service: 'supply' }]);
const hose = flex.pieces.find((p) => p.kind === 'flex')!;
check('unit has a canvas connector, diffuser a flexible duct', kinds(flex).connector === 1 && kinds(flex).spigot === 1 && !!hose, kinds(flex));
check('flexible duct no longer than 1.5 m', hose.lengthMm <= 1500, hose.lengthMm);
const rows = fittingSchedule([elbow, tee, flex], (mm) => String(Math.round(mm)));
check('schedule counts the fittings', rows.some((r) => r.item === 'RADIUS ELBOW 90 DEG' && r.count === 1) && rows.some((r) => r.item === '45 DEG ENTRY TAKE-OFF' && r.count === 1), rows);

const terminals = [[100, 40], [200, 40], [300, 40], [100, -40], [200, -40], [300, -40]].map(([x, y]) => ({ x, y, cfm: 100 }));
const route = routeOrthogonalSupply({ x: 0, y: 0 }, terminals);
check('route is square and reaches every terminal', route.every(({ points: p }) => p[0] === p[2] || p[1] === p[3]) && terminals.every((t) => route.some(({ points: p }) => p[2] === t.x && p[3] === t.y)), route);
const trunks = route.filter((q) => q.type === 'trunk').map((q) => q.cfm);
check('the main steps down after each take-off', trunks[0] === 600 && trunks.every((q, i) => i === 0 || q < trunks[i - 1]), trunks);
check('sizes: inch label, and a mm label of an old file', sizeText('12"x10"', true) === '300x250' && sizeText('300x250', true) === '300x250' && sizeText('300x250', false) === '12x10 in', [sizeText('12"x10"', true), sizeText('300x250', true), sizeText('300x250', false)]);

// ---- units
useProjectStore.getState().loadDemoSystems();
const { project, zones } = useProjectStore.getState();
const z = zones.find((q) => unitsOf(q).length && q.systemType !== 'packaged')!;
const middle = { x: (z.points[0] + z.points[4]) / 2, y: (z.points[1] + z.points[5]) / 2 };
const inside = zones.map((q) => (q.id === z.id ? { ...q, outdoorUnitPos: middle, outdoorUnitPositions: undefined } : q));
const moved = outdoorUnitsOutside(inside, new Set([z.id]), project);
check('an outdoor unit in a room is moved out of the building', outdoorUnitsOf(moved.find((q) => q.id === z.id)!).every((o) => !zones.some((q) => isPointInPolygon(o.x, o.y, q.points))), moved.find((q) => q.id === z.id)?.outdoorUnitPos);
check('outdoor units of other rooms stay', moved.every((q, i) => q.id === z.id || q === inside[i]));
const pipe = refrigerantRoute({ ...z, systemType: 'concealed' }, { x: 0, y: 0 }, unitsOf(z), project);
const [x1, y1, x2, y2] = pipe.segments[pipe.segments.length - 1];
check('refrigerant pipes end at the side of the unit', Math.abs(Math.hypot(x2 - x1, y2 - y1) * mmPerPixel(project) - 150) < 2, pipe.segments);

// ---- pipes
const line = (a: Pt, b: Pt, odMm: number, drain = false): { a: Pt; b: Pt; odMm: number; drain: boolean } => ({ a, b, odMm, drain });
const water = drawPipes([line([0, 0], [1500, 0], 63), line([1500, 0], [3000, 0], 50), line([1500, 0], [1500, 800], 50), line([3000, 0], [3000, -700], 50)], 20);
check('pipes: tee, reducer and elbow', water.counts.tee === 1 && water.counts.reducer === 1 && water.counts.elbow === 1, water.counts);
check('two lines at the outside diameter', water.lines.some((l) => l.points.every((p) => Math.abs(p[1] - 31.5) < 0.01)) && water.lines.some((l) => l.points.every((p) => Math.abs(p[1] + 31.5) < 0.01)));
check('the wall is open at the tee', !water.lines.some(({ points: p }) => p.length === 2 && Math.abs(p[0][1] - 31.5) < 0.01 && Math.abs(p[1][1] - 31.5) < 0.01 && Math.min(p[0][0], p[1][0]) < 1490 && Math.max(p[0][0], p[1][0]) > 1510));
const small = drawPipes([line([0, 0], [3000, 0], 25), line([3000, 0], [3000, 2000], 25)], 100);
check('a small pipe stays one line', small.lines.length === 3, small.lines.length);
const waste = drawPipes([line([0, 0], [1500, 0], 110, true), line([1500, 0], [3000, 0], 110, true), line([1500, 0], [1500, 1500], 75, true)], 20);
const slant = waste.lines.filter(({ points: [p, q] }) => Math.abs(Math.abs(p[0] - q[0]) - Math.abs(p[1] - q[1])) < 0.1 && Math.abs(p[0] - q[0]) > 1);
check('a drain joins through a 45 degree wye towards the outlet', waste.counts.wye === 1 && waste.counts.tee === 0 && slant.length === 2 && slant.every(({ points: [p, q] }) => q[1] < p[1] === q[0] < p[0]), slant);
check('diameters from labels', odOfLabel('Ø63') === 63 && odOfLabel('Ø110 1%') === 110 && Math.abs(odOfLabel('DN50') - 60.3) < 0.1 && Math.abs(odOfLabel('DN150') - 168.3) < 0.1, odOfLabel('DN50'));

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('ALL PASS');
