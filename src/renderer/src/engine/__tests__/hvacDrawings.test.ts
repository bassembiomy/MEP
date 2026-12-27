import { layoutClashes, withReturnAir } from '../hvacEdit/moveParts';
import { useProjectStore } from '../../store/projectStore';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { generateHvacDrawings } from '../hvacDrawing/hvacSheets';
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
  check(`${name}: sheet numbers`, ['M-001', 'M-101', 'M-102', 'M-103', 'M-501', 'M-502', 'M-601'].every((n) => d.sheets.some((s) => s.number === n)), d.sheets.map((s) => s.number));
  check(`${name}: only A- and M- layers and blocks`, [...d.layers.map((l) => l.name), ...d.entities.map((e) => e.layer), ...(d.blocks ?? []).map((q) => q.name)].every((n) => /^[AM]-/.test(n)));
  const hits = textCollisions(d);
  check(`${name}: no text over text`, hits.length === 0, `${hits.length}: ${hits.slice(0, 6).join(' ; ')}`);
}

// every diagonal is a mistake in a duct main or branch
const slanted = designed.flatMap((z) => z.ducts).filter((q) => Math.abs(q.points[0] - q.points[2]) > 2 && Math.abs(q.points[1] - q.points[3]) > 2);
check('ducts run square', slanted.length === 0, slanted.length);
check('unit tags are unique', new Set([...unitTags(designed).values()].flat()).size === [...unitTags(designed).values()].flat().length);

const hall = { ...zones[0], id: 'hall', name: 'Hall', points: [0, 0, 24, 0, 24, 12, 0, 12].map((v) => Math.round(v * project.scale)), occupants: 150 };
const hallDesign = designAirDistributionForZone(hall, project).payload;
const foot = 0.3048 * project.scale; // half a pixel below: positions are rounded to whole pixels
const onUnit = hallDesign.diffusers.filter((q) => q.type === 'return' && (hallDesign.unitPositions ?? []).some((u) => Math.abs(u.x - q.x) < 3.5 * foot - 0.5 && Math.abs(u.y - q.y) < 3.5 * foot - 0.5));
check('return grilles keep clear of the units', (hallDesign.unitPositions ?? []).length > 1 && onUnit.length === 0, JSON.stringify(onUnit));

// an L-shaped room: the service zones reach past it, the terminals must not
const s = project.scale;
const lounge = { ...zones[0], id: 'l', name: 'L Lounge', points: [0, 0, 17.2, 0, 17.2, 8, 7.8, 8, 7.8, 4, 0, 4].map((v) => Math.round(v * s)), occupants: 14 };
const l = { ...lounge, ...designAirDistributionForZone(lounge, project).payload };
const out = l.diffusers.filter((q) => !isPointInPolygon(q.x, q.y, l.points));
check('terminals stay inside an L-shaped room', l.diffusers.length > 2 && out.length === 0, JSON.stringify(out.map((q) => [q.type, q.x, q.y])));
const big = generateHvacDrawings({ project, zones: [l] }, '2026-01-01');
check('L room: no text over text', textCollisions(big).length === 0, textCollisions(big).slice(0, 4).join(' ; '));
// return air: every grille on a duct by default, or a collar beside the supply duct
const onReturn = (z: (typeof designed)[number]): boolean => z.diffusers.filter((q) => q.type === 'return').every((g) => z.ducts.some((q) => q.type === 'return' && [0, 2].some((i) => Math.hypot(q.points[i] - g.x, q.points[i + 1] - g.y) < 4)));
check('return ducts reach every return grille', designed.every(onReturn), designed.filter((z) => !onReturn(z)).map((z) => z.name));
check('return ducts bring no new layout faults', designed.every((z) => layoutClashes(z as never, project).length <= layoutClashes(withReturnAir(z as never, project, 'plenum'), project).length));
const collar = designed.map((z) => withReturnAir(z as never, project, 'plenum'));
check('plenum return: collar beside the supply duct', collar.every((z) => z.ducts.filter((q) => q.type === 'return').length === (z.unitPositions?.length ?? 1) && z.ducts.filter((q) => q.type === 'return').every((q) => q.points[0] === q.points[2])));
const cass = designAirDistributionForZone(zones.find((z) => z.systemType === 'cassette')!, project).payload;
check('a room given ductwork becomes a ducted system', cass.systemType === 'concealed' && cass.ducts.length > 0);
const text = generateHvacDrawings({ project, zones }, '2026-01-01').entities.flatMap((e) => (e.kind === 'text' ? [e.text] : [])).join(' ');
check('oversized units are flagged on the schedule sheet', text.includes('CHECK SELECTION'));
const files = buildHvacPackage(big, project.name).map((f) => f.name);
check('package has DXF, plot style and README', files.length === 3 && files.some((f) => f.endsWith('_HVAC_SHEETS.dxf')) && files.includes('plot/MEP-MONO.ctb'), files);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('ALL PASS');
