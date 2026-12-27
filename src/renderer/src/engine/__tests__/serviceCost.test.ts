/** Cost of fire and plumbing work from the building model. Run: npx tsx <this file> */
import assert from 'node:assert/strict';
import type { BimSettings, BimSources } from '../bim/bimLevels';
import { levelsFromProjects } from '../bim/bimLevels';
import type { BimElement } from '../bim/bimTypes';
import { buildBimModel } from '../bim/buildModel';
import { createFireProject } from '../fireProtection/project/fireProjectModel';
import { parseFireProjectFile, serializeFireProject } from '../fireProtection/project/projectFile';
import { designPlumbing } from '../plumbing/design';
import { parsePlumbing, serializePlumbing } from '../plumbing/plumbingFile';
import { buildingCost } from '../pricing/buildingCost';
import { buildingCostCsv, estimateCsv, parseRateList, rateListCsv } from '../pricing/priceCsv';
import { estimateService } from '../pricing/serviceEstimate';
import { useProjectStore } from '../../store/projectStore';
import { towerProject } from './plumbingFixture';

const src = (p = towerProject(6)): BimSources => ({
  hvac: { project: useProjectStore.getState().project, levels: [] },
  fire: createFireProject({ name: 'x' } as Parameters<typeof createFireProject>[0]),
  plumbing: { project: p, design: designPlumbing(p) }
} as unknown as BimSources);
const settings = (s: BimSources): BimSettings => ({ levels: levelsFromProjects(s), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, review: {}, offsets: {} } as unknown as BimSettings);
const near = (a: number, b: number, what: string): void => assert(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${what}: ${a} and ${b}`);

const s = src();
const m = buildBimModel(s, settings(s));
const e = estimateService(m, 'PLUMBING');
const qty = (key: string, of = e): number => of.lines.find((l) => l.key === key)?.qty ?? 0;

// ── every fixture of the plans is priced once ──
const count = (t: string): number => s.plumbing.design.storeys.reduce((a, q) => a + s.plumbing.project.levels.find((l) => l.id === q.levelId)!.fixtures.filter((f) => f.type === t).length, 0);
for (const [t, key] of [['wc', 'fix|WC'], ['lav', 'fix|LAV'], ['fd', 'fix|FD']] as const) assert.equal(qty(key), count(t), `${t} count`);
assert(count('wc') > 0);

// ── pipe: centre line lengths of the model plus the waste ──
const pipes = m.elements.filter((q) => q.disc === 'PLUMBING' && q.cat === 'pipe');
const length = pipes.reduce((a, q) => a + Number(q.props!['Length m']) + Number(q.props!['Cut start m']) + Number(q.props!['Cut end m']), 0);
const priced = e.lines.filter((l) => /^(ppr|upvc)\d/.test(l.key)).reduce((a, l) => a + l.qty, 0);
near(priced, length * 1.1, 'pipe length');
near(estimateService(m, 'PLUMBING', { wastePct: 0 }).lines.filter((l) => /^(ppr|upvc)\d/.test(l.key)).reduce((a, l) => a + l.qty, 0), length, 'no waste');
assert(e.lines.filter((l) => l.key.startsWith('upvc')).every((l) => [50, 63, 75, 90, 110, 125, 160, 200, 250, 315].includes(Number(l.key.slice(4)))), 'drain pipe in sizes that are sold');
assert(qty('stop') > 0, 'a stop valve at each floor branch');

// ── totals ──
near(e.direct.mid, e.lines.reduce((a, l) => a + l.amount, 0), 'direct cost');
near(e.total, e.direct.mid * 1.08 * 1.1 * 1.15 * 1.14, 'percentages one on the other');
assert(e.lines.every((l) => l.kind === 'missing' ? l.amount === 0 : l.low <= l.rate && l.rate <= l.high && l.rate > 0), 'rates in order');

// ── nothing is left out in silence ──
const part = (v: Partial<BimElement>): BimElement => ({ id: 'q', disc: 'FIRE', system: 'FIRE-PUMP', cat: 'equipment', family: 'New machine', type: 'X', levelId: 'l', parts: [], ref: '', nets: [], ...v });
const odd = estimateService({ elements: [part({}), part({ id: 'p', cat: 'pump', family: 'Fire pump with driver on common base', type: 'FP-1 Electric 500 gpm' }), part({ id: 't', cat: 'tank', family: 'Fire water tank', type: '100 m3', props: { Material: 'Reinforced concrete' } })] }, 'FIRE');
assert.deepEqual(odd.lines.map((l) => l.kind), ['missing', 'missing']);
assert(!odd.complete && odd.warnings.some((w) => w.includes('New machine')) && odd.warnings.some((w) => w.includes('concrete tanks')));
const quoted = estimateService({ elements: [part({}), part({ id: 'r' })] }, 'FIRE', { rates: { [odd.lines.find((l) => l.item.startsWith('New'))!.key]: 5000 } });
assert(quoted.complete && quoted.direct.mid === 10000, 'a quotation completes the price');
assert(estimateService({ elements: [part({})] }, 'FIRE', { rates: { 'equip|New machine|X': 0 } }).complete, 'a rate of 0 takes the item out');

// extinguishers of the calculation count until they are on the plans
const ext = estimateService({ elements: [], unplacedExtinguishers: [{ unitId: 'ABC-10', qty: 26 }] }, 'FIRE');
assert.equal(ext.lines.find((l) => l.key === 'ext|ABC-10')!.qty, 26);

// ── rate list: out, filled in, and back ──
const list = rateListCsv(e).split('\r\n').map((r) => (r.startsWith('fix|WC') ? r + '9000' : r)).join('\r\n');
const back = parseRateList(list);
assert.deepEqual(back, { rates: { 'fix|WC': 9000 }, errors: [] });
assert.equal(estimateService(m, 'PLUMBING', { rates: back.rates }).lines.find((l) => l.key === 'fix|WC')!.rate, 9000);
assert.equal(parseRateList('a,b\n1,2').errors.length, 1);
assert.equal(parseRateList('key,rate\nx,abc').errors.length, 1);

// ── the rates stay in the project files; bad values do not come in ──
const own = { rates: { stop: 700 }, vatPct: 0 };
assert.deepEqual(parsePlumbing(serializePlumbing({ ...s.plumbing.project, pricing: own })).pricing, own);
assert.deepEqual(parseFireProjectFile(serializeFireProject({ ...s.fire, pricing: own })).pricing, own);
const bad = { vatPct: 'x', rates: { a: -1, b: 'y', c: 2 } } as unknown as typeof own;
assert.deepEqual(parsePlumbing(serializePlumbing({ ...s.plumbing.project, pricing: bad })).pricing, { rates: { c: 2 } });
assert.deepEqual(parseFireProjectFile(serializeFireProject({ ...s.fire, pricing: bad })).pricing, { rates: { c: 2 } });

// ── building ──
const b = buildingCost(s, m, '2026-12-25');
assert.deepEqual(b.parts.map((q) => q.id), ['plumbing'], 'only disciplines with a design');
near(b.total, e.total, 'building total');
assert(buildingCostCsv(b, 'P', '2026-12-25').includes('All services') && estimateCsv(e, 'P', '2026-12-25', 'Plumbing cost estimate').includes('Plumbing cost estimate'));
console.log('All service cost checks passed');
