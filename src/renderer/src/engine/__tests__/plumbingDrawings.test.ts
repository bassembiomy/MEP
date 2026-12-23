import { assert } from './fireProjectFixture';
import { towerProject } from './plumbingFixture';
import { textCollisions } from './textCollisions';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { designPlumbing } from '../plumbing/design';
import { calcReport, buildPlumbingPackage } from '../plumbing/drawing/plPackage';
import { Detail } from '../plumbing/drawing/plKit';
import { generatePlumbingDrawings } from '../plumbing/drawing/plSheets';
import { newLevel, newProject } from '../plumbing/plumbingFile';
import type { PlumbingProject } from '../plumbing/plTypes';

const base = towerProject();
const cases: [string, PlumbingProject][] = [
  ['tower', base],
  ['egypt central booster two-pipe', { ...towerProject(8), code: 'ECP', settings: { ...base.settings, supply: 'booster', hot: 'central', drainage: 'two-pipe' } }],
  ['high rise', { ...towerProject(45), code: 'UAE', settings: { ...base.settings, tables: 'UPC', hot: 'central', pipe: 'steel' } }],
  ['quantities', { ...newProject('office'), levels: [newLevel('Basement', { below: true, quantities: { wc: 2, lav: 2 } }), newLevel('Office', { count: 6, people: 40, publicUse: true, quantities: { wc: 6, urinal: 3, lav: 6 } }), newLevel('Roof', { use: 'roof', areaM2: 400 })] }],
  ['villa without plan', { ...towerProject(2), levels: towerProject(2).levels.slice(2).map((l) => ({ ...l, underlay: null })) }]
];
for (const [name, p] of cases) {
  Detail.dropped = [];
  const d = designPlumbing(p);
  const g = generatePlumbingDrawings(p, d, '2026-12-23');
  const hits = textCollisions(g);
  assert(hits.length === 0, `${name}: text over text ${hits.length}: ${hits.slice(0, 6).join(' | ')}`);
  assert(Detail.dropped.length === 0, `${name}: notes without a place: ${Detail.dropped.join(' | ')}`);
  assert(new Set(g.sheets.map((s) => s.number)).size === g.sheets.length, `${name}: sheet numbers`);
  const known = new Set(g.layers.map((l) => l.name));
  assert(g.entities.every((e) => known.has(e.layer)), `${name}: layers`);
  for (const e of g.entities) {
    if (e.kind !== 'text') continue;
    const s = g.sheets.find((q) => e.x >= q.originX && e.x <= q.originX + 841 * q.scale);
    assert(!!s && e.y >= 0 && e.y <= 594 * s.scale, `${name}: text outside a sheet: ${e.text}`);
  }
  assert(writeDxf(g).includes('P-DOMW-COLD'), `${name}: dxf`);
  const texts = g.entities.flatMap((e) => (e.kind === 'text' ? [e.text] : []));
  if (p.code === 'ECP' || p.code === 'UAE') assert(calcReport(p, d).includes('Not checked against') && texts.some((t) => t.includes('TABLES OF')), `${name}: states the source of the tables`);
  console.log(name, g.sheets.map((s) => s.number).join(' '));
}
const files = buildPlumbingPackage(generatePlumbingDrawings(base, designPlumbing(base)), base, designPlumbing(base));
assert(files.length === 4 && files.some((f) => f.name.endsWith('.html')), 'package files');
console.log('plumbingDrawings: OK');
