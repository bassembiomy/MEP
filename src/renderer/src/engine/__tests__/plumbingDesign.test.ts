import { assert } from './fireProjectFixture';
import { towerProject } from './plumbingFixture';
import { branchDrainIn, buildingDrainIn, demandGpm, dfuOf, stackIn, ventIn, wsfuOf } from '../plumbing/codes';
import { designPlumbing } from '../plumbing/design';
import { newLevel, newProject, parsePlumbing, serializePlumbing } from '../plumbing/plumbingFile';
import { lengthOf, routeTree } from '../plumbing/routing';
import type { PlumbingProject } from '../plumbing/plTypes';

// published example (csemag.com): 20 gravity tank closets, 30 lavatories, 4 mop sinks, public: 172 IPC, 92 UPC
const total = (set: 'IPC' | 'UPC'): number => 20 * wsfuOf('wc', true, set)[2] + 30 * wsfuOf('lav', true, set)[2] + 4 * wsfuOf('mop', true, set)[2];
assert(total('IPC') === 172, `IPC supply units ${total('IPC')}`);
assert(total('UPC') === 92, `UPC supply units ${total('UPC')}`);
assert(demandGpm(100, false) === 43.5 && demandGpm(100, true) === 67.5 && demandGpm(0, false) === 0, 'Hunter values');
assert(demandGpm(1200, true) === demandGpm(1200, false), 'one curve above 1000 units');
assert(dfuOf('wc', false, 'IPC') === 3 && dfuOf('wc', true, 'UPC') === 4, 'drainage units');
assert(branchDrainIn(160, 1.5, 'IPC') === 4 && branchDrainIn(161, 1.5, 'IPC') === 5 && branchDrainIn(216, 4, 'UPC') === 4, 'branch capacity');
assert(buildingDrainIn(180, 1, 4, 'IPC') === 4 && buildingDrainIn(181, 1, 4, 'IPC') === 5 && buildingDrainIn(216, 2, 4, 'IPC') === 4, 'building drain capacity');
assert(stackIn(500, 90, 10, 4, 'IPC') === 4 && stackIn(500, 91, 10, 4, 'IPC') === 5 && stackIn(256, 0, 9, 4, 'UPC') === 4, 'stack capacity');
assert(ventIn(4, 140, 60, 'IPC') === 3 && ventIn(4, 140, 62, 'IPC') === 4 && ventIn(4, 256, 90, 'UPC') === 4, 'vent size');

// routing: orthogonal, connected, every fixture reached once
const t = [{ id: 'a', x: 3, y: 1 }, { id: 'b', x: 5, y: 1 }, { id: 'c', x: 5, y: 4 }, { id: 'd', x: -2, y: 1 }];
const e = routeTree({ x: 0, y: 0 }, [{ x: 0, y: 2 }], t);
assert(e.every((q) => q.a.x === q.b.x || q.a.y === q.b.y), 'orthogonal');
for (const q of t) assert(e.some((s) => s.ids.includes(q.id) && s.b.x === q.x && s.b.y === q.y) || e.some((s) => s.ids.includes(q.id)), `reached ${q.id}`);
assert(e.filter((q) => q.a.x === 0 && q.a.y === 0).reduce((n, q) => n + q.ids.length, 0) === 4, 'the shaft carries all fixtures');
assert(e.reduce((n, q) => n + lengthOf(q), 0) < 14, 'short tree');

// tower: no reducing valve, all outlets inside the limits
const d = designPlumbing(towerProject());
const all = d.water.zones.flatMap((z) => z.pressures);
const wet = d.storeys.filter((s) => s.use === 'occupied').length;
assert(all.length === wet && new Set(all.map((q) => q.storey)).size === wet, 'every wet storey in one zone');
assert(all.every((q) => !q.prv && q.staticBar <= 5.0001 && q.residualBar >= q.needBar - 1e-6), `pressures ${JSON.stringify(all.filter((q) => q.prv || q.residualBar < q.needBar))}`);
assert(d.water.zones.some((z) => z.kind === 'gravity') && d.water.zones.some((z) => z.kind === 'booster') && d.water.zones.some((z) => z.kind === 'roof-booster'), `zones ${d.water.zones.map((z) => z.kind)}`);
assert(!d.checks.some((c) => c.status === 'FAIL'), `fails: ${d.checks.filter((c) => c.status === 'FAIL').map((c) => c.title + c.detail)}`);
assert(d.storeys[0].z === -6.4 && d.storeys[2].z === 0 && d.storeys[3].z === 4, 'levels');
assert(d.water.dailyL === 200 * 250 + 2 * 1140, 'daily use');
assert(Math.abs(d.water.ground.length * d.water.ground.width * d.water.ground.depth) >= d.water.ground.volumeM3, 'ground tank holds its volume');
assert(d.drainage.stacks.length === 2 && d.drainage.stacks.every((s) => s.sizeIn >= 4), 'stacks');
assert(d.drainage.sumps.length === 1 && d.drainage.sumps[0].kind === 'garage', 'garage sump');
// 12270 ft2: 6 + 121.7 ft3
assert(Math.abs(d.drainage.interceptor!.volumeM3 - 3.7) < 0.11, `interceptor ${d.drainage.interceptor!.volumeM3}`);
const ch = d.drainage.chambers;
assert(ch.length >= 2 && ch.every((c, i) => c.next.invertEnd < c.invert && (i === 0 || c.invert <= ch[i - 1].next.invertEnd)), 'chambers fall to the sewer');
for (const q of d.water.zones.flatMap((z) => z.risers)) assert(q.segments.every((s, i) => i === 0 || s.units <= q.segments[i - 1].units), 'riser load falls along the flow');

// building heights and supplies
for (const floors of [1, 2, 5, 12, 40]) {
  for (const supply of ['roof-tank', 'booster'] as const) {
    for (const code of ['IPC', 'UPC', 'SBC', 'UAE', 'ECP'] as const) {
      const p = towerProject(floors + 1);
      const r = designPlumbing({ ...p, code, settings: { ...p.settings, supply, hot: 'central' } });
      assert(r.water.zones.every((z) => z.pressures.every((q) => !q.prv && q.residualBar >= q.needBar - 1e-6)), `${floors} ${supply} ${code}`);
      assert((code === 'UAE' || code === 'ECP') === r.checks.some((c) => c.title === 'Code tables' && c.detail.startsWith('Not checked')), `${code} is marked`);
    }
  }
}

// quantities without a plan, and an empty project
const q: PlumbingProject = { ...newProject('office'), levels: [newLevel('Basement', { below: true, quantities: { wc: 2, lav: 2 } }), newLevel('Office', { count: 6, people: 40, publicUse: true, quantities: { wc: 6, urinal: 3, lav: 6 } }), newLevel('Roof', { use: 'roof', areaM2: 400 })] };
const o = designPlumbing(q);
assert(o.drainage.stacks.length === 1 && o.water.zones.length > 0 && o.drainage.sumps.some((s) => s.kind === 'sewage'), 'design from quantities');
assert(designPlumbing(newProject()).water.zones.length === 0, 'empty project');

// file
const back = parsePlumbing(serializePlumbing(towerProject()));
assert(designPlumbing(back).water.zones.length === d.water.zones.length, 'file round trip');
for (const bad of ['x', '{}', JSON.stringify({ format: 'mep-plumbing-project', version: 9, project: {} }), JSON.stringify({ format: 'mep-plumbing-project', version: 1, project: { levels: [] } })]) {
  let threw = false;
  try { parsePlumbing(bad); } catch { threw = true; }
  assert(threw, `rejects ${bad.slice(0, 30)}`);
}
console.log(d.water.zones.map((z) => `${z.tag} ${z.kind} ${z.storeys.length} st ${Math.max(...z.pressures.map((q) => q.staticBar)).toFixed(2)} bar ${z.flow.toFixed(1)} L/s ${z.pumps ? z.pumps.headM.toFixed(0) + ' m ' + z.pumps.motorKw + ' kW' : ''}`).join('\n'));
console.log('plumbingDesign: OK');
