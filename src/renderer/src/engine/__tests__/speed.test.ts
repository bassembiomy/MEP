/** The quick ways give the same result as the plain ones: clash search, text placing, sheet preview, background jobs, room cache. */
import { makeJobRunner } from '../../bim/bimJobs';
import { useProjectStore } from '../../store/projectStore';
import { perZone } from '../../store/zoneCache';
import { type BimSettings, type BimSources, levelsFromProjects } from '../bim/bimLevels';
import { type BimElement, type BimModel, type Part, box, boundsOf, boxOfElement, rod } from '../bim/bimTypes';
import { buildBimModel } from '../bim/buildModel';
import { findClashes, gapOf } from '../bim/clash';
import { modelGeometry } from '../bim/modelGeometry';
import { coordinate } from '../bim/resolve';
import type { DrawEntity } from '../fireProtection/drawing/drawingTypes';
import { cornersOverlap, separateTexts } from '../fireProtection/drawing/separateTexts';
import { renderSvg } from '../fireProtection/drawing/svgRenderer';
import { textCorners } from '../fireProtection/drawing/textBox';
import { createFireProject } from '../fireProtection/project/fireProjectModel';
import { designPlumbing } from '../plumbing/design';
import { towerProject } from './plumbingFixture';

let failed = 0;
const check = (name: string, ok: boolean, detail = ''): void => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`); };
let seed = 7;
const rnd = (a: number, b: number): number => { seed = (seed * 16807) % 2147483647; return a + ((b - a) * seed) / 2147483647; };

// clash search against testing every pair
const parts = Array.from({ length: 400 }, (_, i): BimElement => {
  const [x, y, z] = [rnd(-15, 15), rnd(-15, 15), rnd(0, 6)];
  const p: Part = i % 2 ? rod([x, y, z], [x + rnd(-4, 4), y + rnd(-4, 4), z + (i % 6 === 1 ? rnd(-2, 2) : 0)], rnd(0.01, 0.2)) : box(x, y, rnd(0.1, 2), rnd(0.1, 2), z, z + rnd(0.1, 0.6), rnd(0, 90));
  return { id: `e${i}`, disc: 'HVAC', system: 'SUPPLY', cat: 'duct', family: '', type: '', levelId: 'l', parts: [p], nets: [`n${i % 90}`], ref: '' } as BimElement;
});
const solid = (e: BimElement): Parameters<typeof gapOf>[0] => { const p = e.parts[0]; return p.k === 'rod' ? { k: 'r', a: p.a, b: p.b, r: p.r } : { k: 'p', pts: p.pts, z0: p.z0, z1: p.z1 }; };
// pipes end flat: a part beyond the end is not near, although the distance counts a round end
const boxesNear = (p: BimElement, q: BimElement): boolean => { const [a, b] = [boundsOf(p.parts), boundsOf(q.parts)]; return [0, 1, 2].every((k) => a[k] - 0.025 <= b[k + 3] && b[k] - 0.025 <= a[k + 3]); };
const plain: string[] = [];
for (let i = 0; i < parts.length; i++) for (let j = 0; j < i; j++) if (i % 90 !== j % 90 && boxesNear(parts[i], parts[j])) { const { gap } = gapOf(solid(parts[i]), solid(parts[j])); if (gap < -0.01 || (gap >= 0 && gap < 0.023)) plain.push([parts[i].id, parts[j].id].sort().join()); }
const quick = findClashes({ elements: parts, zones: [], levels: [] } as unknown as BimModel, { clearance: 0.025 }).map((c) => [c.a.id, c.b.id].sort().join());
check('the clash search finds every pair', plain.length > 20 && plain.sort().join('|') === quick.sort().join('|'), `${plain.length} and ${quick.length}`);
check('the kept box of an element is its box', parts.every((e) => boxOfElement(e).join() === boundsOf(e.parts).join()));

// texts are placed as if every text was looked at
const symbols: DrawEntity[] = Array.from({ length: 160 }, (_, i) => ({ kind: 'text', layer: '0', x: rnd(0, 20000), y: rnd(0, 9000), height: i % 9 ? 250 : 9000, text: `T${i}`, rotationDeg: i % 4 ? 0 : 90, align: 'left', vAlign: 'baseline' }) as DrawEntity);
const dims: DrawEntity[] = Array.from({ length: 80 }, () => { const [x, y] = [rnd(0, 20000), rnd(0, 9000)]; return { kind: 'dimension', layer: '0', x1: x, y1: y, x2: x + 1500, y2: y, offset: 400, scale: 100, text: '1500' } as unknown as DrawEntity; });
let placed: DrawEntity[] | null = null;
try { placed = separateTexts([...symbols, ...dims]); } catch { placed = null; }
check('texts are never moved by the placing', !!placed && symbols.every((t, i) => placed![i] === t));
const still = (list: DrawEntity[]): number => { const c = list.filter((e): e is Extract<DrawEntity, { kind: 'text' }> => e.kind === 'text').map(textCorners); let n = 0; for (let i = 0; i < c.length; i++) for (let j = 0; j < i; j++) if (cornersOverlap(c[i], c[j], 10)) n++; return n; };
check('fixed texts keep their overlaps, nothing is lost', still(symbols) === still(placed ?? []));

// background jobs
const tower = towerProject(3);
const src: BimSources = { hvac: { project: useProjectStore.getState().project, levels: [{ id: 'g', name: 'Ground', elevation: 0, zones: [], dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] }, fire: createFireProject(), plumbing: { project: tower, design: designPlumbing(tower) } } as unknown as BimSources;
const set: BimSettings = { levels: levelsFromProjects(src), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} };
const direct = buildBimModel(src, set);
const job = makeJobRunner();
const built = job.run('build', { settings: set, clashes: true }, src);
check('the background model is the model', JSON.stringify(built.model) === JSON.stringify(direct));
check('the background clash test is the clash test', JSON.stringify(built.raw) === JSON.stringify(findClashes(direct, set)));
check('nothing is made twice', job.run('build', { settings: { ...set, review: { x: { status: 'approved' } } }, clashes: true }, {}) === built);
const seen: number[] = [];
const co = job.run('coordinate', { settings: set }, {}, (d) => seen.push(d));
check('the background coordination is the coordination', JSON.stringify(co) === JSON.stringify(coordinate(src, set)));
check('progress goes forward from 0 to 1', seen.every((d, i) => d >= 0 && d <= 1 && (!i || d >= seen[i - 1])));
const taller = { ...set, levels: set.levels.map((l) => ({ ...l, height: l.height + 0.1 })) };
check('other heights make another model', JSON.stringify(job.run('build', { settings: taller, clashes: false }, {}).model.levels) === JSON.stringify(buildBimModel(src, taller).levels));
const geo = modelGeometry(direct);
check('the 3D view holds every element once', geo.groups.reduce((a, g) => a + g.owner.length, 0) === direct.elements.length && new Set(geo.groups.flatMap((g) => [...g.owner])).size === direct.elements.length);
check('the 3D view has a normal for every corner', geo.groups.every((g) => g.pos.length === g.normal.length && g.pos.every(Number.isFinite) && g.normal.every(Number.isFinite)));

// preview of one sheet of a set
const drawing = job.run('drawings', { settings: set }, {});
const count = (svg: string, tag: string): number => svg.split(`<${tag}`).length - 1;
const inSheet = (i: number): number => { const s = drawing.sheets[i]; return drawing.entities.filter((e) => e.kind === 'text' && e.x >= s.originX && e.x <= s.originX + s.paperWidthMm * s.scale).length; };
check('the preview of a sheet has all its texts', drawing.sheets.length > 2 && drawing.sheets.every((_, i) => count(renderSvg(drawing, { sheetIndex: i }), 'text ') >= inSheet(i)));
check('the preview does not carry the other sheets', drawing.sheets.reduce((a, _, i) => a + renderSvg(drawing, { sheetIndex: i }).length, 0) < 3 * renderSvg(drawing).length);

// results of single rooms
let runs = 0;
const size = perZone((z: { id: string }) => { runs++; return z.id.length; }) as unknown as (z: object, p: object) => number;
const [room, p1, p2] = [{ id: 'abc' }, {}, {}];
size(room, p1); size(room, p1); size(room, p2); size({ ...room }, p2);
check('a room is worked out again only when it or the project changes', runs === 3);

console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
if (failed) process.exit(1);
