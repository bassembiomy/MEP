/** Building model: levels, clash test, coordination, exports and sheets, on a small tower. */
import { type BimSettings, type BimSources, keepLinks, levelsFromProjects, placeBands, setHeight, unlinked } from '../bim/bimLevels';
import { parseBimFile, serializeBimFile } from '../bim/bimFile';
import { generateBimDrawings } from '../bim/bimSheets';
import { type BimElement, type BimModel, boundsOf } from '../bim/bimTypes';
import { buildBimModel } from '../bim/buildModel';
import { findClashes, groupClashes } from '../bim/clash';
import { writeDxf3d } from '../bim/dxf3d';
import { bimIfcId, writeBimIfc } from '../bim/ifc';
import { hiddenLineView, partMesh, viewFrom } from '../bim/mesh';
import { clashBcf, clashCsv, clashReportHtml } from '../bim/report';
import { coordinate } from '../bim/resolve';
import { createFireProject } from '../fireProtection/project/fireProjectModel';
import { designPlumbing } from '../plumbing/design';
import { useProjectStore } from '../../store/projectStore';
import { towerProject } from './plumbingFixture';
import { textCollisions } from './textCollisions';

let failed = 0;
const check = (name: string, ok: boolean, detail = ''): void => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`); };

const tower = towerProject(4);
const src: BimSources = { hvac: { project: useProjectStore.getState().project, levels: [{ id: 'g', name: 'Ground', elevation: 0, zones: [], dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] }, fire: createFireProject({ name: 'x' } as never), plumbing: { project: tower, design: designPlumbing(tower) } };
const base = (): BimSettings => ({ levels: levelsFromProjects(src), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, offsets: {}, review: {} });
const set = base();
const m = buildBimModel(src, set);

// levels
check('a level for every storey', set.levels.length === src.plumbing.design.storeys.length && unlinked(set.levels, src).length === 0);
const i0 = set.levels.findIndex((l) => l.elev === 0);
const up = setHeight(set.levels, set.levels[i0].id, 5);
check('a new height moves the floors above and keeps zero', up[i0].elev === 0 && Math.abs(up[i0 + 1].elev - 5) < 1e-9 && up[0].elev === set.levels[0].elev);
check('links stay when heights change', keepLinks(up, src).every((l, i) => l.plumbing === set.levels[i].plumbing));
const l0 = { ...set.levels[i0], height: 4, slab: 0.2, beam: 0.4, ceiling: 2.6 };
const bands = placeBands(l0, { supply: 0.35, return: 0.35, sprinkler: 0.1 }, false, 0.025);
check('layers hang below the beams one under the other', bands.bands.every((b, i) => b.z + b.depth / 2 <= bands.beamBottom && (!i || b.z + b.depth / 2 < bands.bands[i - 1].z - bands.bands[i - 1].depth / 2)));
check('too little height is seen', bands.needed > bands.available);

// solids
const nums = (e: BimElement): number[] => boundsOf(e.parts);
check('all coordinates are numbers and ids are unique', m.elements.every((e) => nums(e).every(Number.isFinite)) && new Set(m.elements.map((e) => e.id)).size === m.elements.length);
check('every part has a family, a size and a reference', m.elements.every((e) => e.family && e.type && e.ref));
check('meshes are closed', m.elements.slice(0, 400).every((e) => e.parts.every((p) => { const n = new Map<string, number>(); for (const f of partMesh(p).faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; const k = a < b ? `${a},${b}` : `${b},${a}`; n.set(k, (n.get(k) ?? 0) + (a < b ? 1 : -1)); }); return [...n.values()].every((v) => v === 0); })));

// clash test on parts with a known gap
const pipe = (id: string, z: number, r = 0.05, along: 'x' | 'y' = 'x'): BimElement => ({ id, disc: 'PLUMBING', system: along === 'x' ? 'COLD-WATER' : 'DRAINAGE', cat: 'pipe', family: 'pipe', type: 't', levelId: 'L', parts: [{ k: 'rod', a: along === 'x' ? [0, 0, z] : [1, -1, z], b: along === 'x' ? [2, 0, z] : [1, 1, z], r }], nets: [id], ref: 'r' });
const small = (list: BimElement[]): BimModel => ({ ...m, elements: list, levels: [{ ...l0, id: 'L', elev: 0 }], rooms: [], openings: [] });
const hit = findClashes(small([pipe('a', 1), pipe('b', 1.06, 0.05, 'y')]), { clearance: 0.025 });
check('an overlap of 40 mm is found', hit.length === 1 && hit[0].kind === 'hard' && Math.abs(hit[0].depth - 0.04) < 0.002, JSON.stringify(hit.map((h) => [h.kind, h.depth])));
const close = findClashes(small([pipe('a', 1), pipe('b', 1.11, 0.05, 'y')]), { clearance: 0.025 });
check('a gap of 10 mm is too close by 15 mm', close.length === 1 && close[0].kind === 'clearance' && Math.abs(close[0].depth - 0.015) < 0.002);
check('a gap of 30 mm is fine', findClashes(small([pipe('a', 1), pipe('b', 1.13, 0.05, 'y')]), { clearance: 0.025 }).length === 0);

// a pipe behind a box is hidden
const box: BimElement = { ...pipe('box', 0), cat: 'tank', parts: [{ k: 'prism', pts: [[-1, -1], [3, -1], [3, -0.5], [-1, -0.5]], z0: 0, z1: 2 }] };
check('hidden lines are not drawn', !hiddenLineView([box, pipe('a', 1)], viewFrom(0, 0)).lines.some((l) => l.e.id === 'a') && hiddenLineView([pipe('a', 1)], viewFrom(0, 0)).lines.length > 0);

// coordination
const raw = groupClashes(m, findClashes(m, set), {}, 0.025);
const r = coordinate(src, set);
const m2 = buildBimModel(src, r.settings);
const list = groupClashes(m2, findClashes(m2, r.settings), {}, 0.025);
check('coordination never adds clashes', list.length <= raw.length && r.after === list.length, `${raw.length} -> ${list.length}`);
check('each clash has a place and advice', list.every((c) => c.advice && m2.levels.some((l) => l.id === c.levelId)));

// files
const ifc = writeBimIfc(m2, '2026-01-01T00:00:00');
const guids = [...ifc.matchAll(/=IFC(?!CARTESIAN|PROPERTYSINGLE)[A-Z]+\('([0-9A-Za-z_$]{22})',/g)].map((q) => q[1]);
check('IFC: unique GUIDs and no broken numbers', guids.length > m2.elements.length && new Set(guids).size === guids.length && !/NaN|undefined|Infinity/.test(ifc.replace(/'[0-9A-Za-z_$]{22}'/g, '')));
const last = Math.max(...[...ifc.matchAll(/^#(\d+)=/gm)].map((q) => Number(q[1])));
check('IFC: every reference exists', [...ifc.matchAll(/#(\d+)/g)].every((q) => Number(q[1]) <= last));
const dxf = writeDxf3d(m2);
check('3D DXF: closed file with a mesh per part', dxf.endsWith('EOF\r\n') && (dxf.match(/\r\nPOLYLINE\r\n/g) ?? []).length >= m2.elements.length && !/NaN/.test(dxf));
// the tower has no clash left: a made one, on its first level
const pair = list.length ? list : groupClashes(small([pipe('a', 1), pipe('b', 1.06, 0.05, 'y')]), hit, {}, 0.025).map((c) => ({ ...c, levelId: m2.levels[0].id }));
const bcf = clashBcf(m2, pair);
check('BCF: a topic per clash with the GUIDs of the IFC', bcf.filter((f) => f.name.endsWith('markup.bcf')).length === pair.length && bcf.some((f) => f.data.includes(bimIfcId(m2, pair[0].a.id))));
check('report and table list every clash', clashCsv(m2, pair).trim().split('\r\n').length === pair.length + 1 && pair.every((c) => clashReportHtml(m2, pair, set).includes(c.tag)));
check('a formula in a name stays text', clashCsv({ ...m2, levels: m2.levels.map((l) => ({ ...l, name: '=1+1' })) }, pair).includes("'=1+1"));

// sheets
const d = generateBimDrawings(m2, list, {}, '2026-01-01');
const text = textCollisions(d);
check('sheets: no text on text', text.length === 0, text.slice(0, 3).join(' | '));
check('sheets: plan, section, 3D, clash list, openings and families', ['B-001', 'B-101', 'B-201', 'B-301', 'B-401', 'B-501', 'B-601'].every((n) => d.sheets.some((q) => q.number === n)));

// building file
const file = parseBimFile(serializeBimFile({ settings: r.settings, hvac: '{"a":1}', fire: '{"b":2}', plumbing: '{"c":3}' }));
check('building file comes back the same', JSON.stringify(file.settings.levels.map((l) => [l.elev, l.height, l.ceiling, l.order])) === JSON.stringify(r.settings.levels.map((l) => [l.elev, l.height, l.ceiling, l.order])) && file.hvac === '{"a":1}');
let bad = ''; try { parseBimFile('{"x":1}'); } catch (e) { bad = (e as Error).message; }
check('another file is refused', bad.includes('mepbim'));

if (failed) { console.log(`${failed} checks failed`); process.exit(1); }
console.log('All building model checks passed');
