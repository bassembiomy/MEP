import { useProjectStore } from '../../store/projectStore';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { generateHvacDrawings } from '../hvacDrawing/hvacSheets';
import { runOutline } from '../hvacDrawing/outline';
import { buildHvacPackage } from '../hvacDrawing/hvacPackage';
import { isPointInPolygon } from '../geometry';
import { unitTags } from '../hvacDrawing/tags';
import { textCollisions } from './textCollisions';
import { writeFileSync } from 'node:fs';

let failed = 0;
const check = (name: string, ok: boolean, info: unknown = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${String(info)}`}`);
  if (!ok) failed++;
};

useProjectStore.getState().loadDemoSystems();
const { project, zones } = useProjectStore.getState();
const designed = zones.map((z) => ({ ...z, ...designAirDistributionForZone(z, project).payload }));

for (const [name, zs] of [['demo', zones], ['designed', designed]] as const) {
  const d = generateHvacDrawings({ project, zones: zs }, '2026-01-01');
  if (process.env.OUT) writeFileSync(`${process.env.OUT}/hvac_${name}.dxf`, writeDxf(d));
  check(`${name}: sheet numbers`, ['M-001', 'M-101', 'M-102', 'M-103', 'M-501', 'M-601'].every((n) => d.sheets.some((s) => s.number === n)), d.sheets.map((s) => s.number));
  check(`${name}: only A- and M- layers and blocks`, [...d.layers.map((l) => l.name), ...d.entities.map((e) => e.layer), ...(d.blocks ?? []).map((q) => q.name)].every((n) => /^[AM]-/.test(n)));
  const hits = textCollisions(d);
  check(`${name}: no text over text`, hits.length === 0, `${hits.length}: ${hits.slice(0, 6).join(' ; ')}`);
}

// every diagonal is a mistake in a duct main or branch
const slanted = designed.flatMap((z) => z.ducts).filter((q) => Math.abs(q.points[0] - q.points[2]) > 2 && Math.abs(q.points[1] - q.points[3]) > 2);
check('ducts run square', slanted.length === 0, slanted.length);
check('unit tags are unique', new Set([...unitTags(designed).values()].flat()).size === [...unitTags(designed).values()].flat().length);

// an L-shaped room: the service zones reach past it, the terminals must not
const s = project.scale;
const lounge = { ...zones[0], id: 'l', name: 'L Lounge', points: [0, 0, 17.2, 0, 17.2, 8, 7.8, 8, 7.8, 4, 0, 4].map((v) => Math.round(v * s)), occupants: 14 };
const l = { ...lounge, ...designAirDistributionForZone(lounge, project).payload };
const out = l.diffusers.filter((q) => !isPointInPolygon(q.x, q.y, l.points));
check('terminals stay inside an L-shaped room', l.diffusers.length > 2 && out.length === 0, JSON.stringify(out.map((q) => [q.type, q.x, q.y])));
const big = generateHvacDrawings({ project, zones: [l] }, '2026-01-01');
check('L room: no text over text', textCollisions(big).length === 0, textCollisions(big).slice(0, 4).join(' ; '));
check('return collar is not on the supply duct', designed.every((z) => z.ducts.filter((q) => q.type === 'return').every((q) => q.points[0] === q.points[2])));
const cass = designAirDistributionForZone(zones.find((z) => z.systemType === 'cassette')!, project).payload;
check('a room given ductwork becomes a ducted system', cass.systemType === 'concealed' && cass.ducts.length > 0);
const text = generateHvacDrawings({ project, zones }, '2026-01-01').entities.flatMap((e) => (e.kind === 'text' ? [e.text] : [])).join(' ');
check('oversized units are flagged on the schedule sheet', text.includes('CHECK SELECTION'));
const files = buildHvacPackage(big, project.name).map((f) => f.name);
check('package has DXF, plot style and README', files.length === 3 && files.some((f) => f.endsWith('_HVAC_SHEETS.dxf')) && files.includes('plot/MEP-MONO.ctb'), files);

// main 0..1000 with a tee at 500: the side is open where the branch joins
const tee = runOutline([{ a: [0, 0], b: [500, 0], width: 200 }, { a: [500, 0], b: [1000, 0], width: 200 }, { a: [500, 0], b: [500, 600], width: 100 }], []);
const topAt = (x: number): boolean => tee.some(([p, q]) => Math.abs(p[1] - 100) < 1 && Math.abs(q[1] - 100) < 1 && Math.min(p[0], q[0]) < x && Math.max(p[0], q[0]) > x);
check('tee is open to the branch', !topAt(500) && topAt(400) && topAt(600));
check('no line across the main', !tee.some(([p, q]) => Math.abs(p[0] - 500) < 1 && Math.abs(q[0] - 500) < 1));
const bend = runOutline([{ a: [0, 0], b: [500, 0], width: 200 }, { a: [500, 0], b: [500, 600], width: 100 }], []);
check('bend closes its outer corner', bend.some(([p, q]) => [p, q].some((r) => Math.abs(r[0] - 550) < 1 && Math.abs(r[1] + 100) < 1)));

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('ALL PASS');
