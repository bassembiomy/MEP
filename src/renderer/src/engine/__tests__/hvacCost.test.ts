import { useProjectStore } from '../../store/projectStore';
import type { Zone } from '../../store/projectStore';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { ductQuantities } from '../hvacDrawing/hvacData';
import { estimateSystem, offersFor } from '../pricing/estimate';
import { MARKET_UNITS, PRICE_SOURCES } from '../pricing/marketUnits';
import { DEFAULT_RATES } from '../pricing/rates';
import { estimateCsv, parsePriceList, priceListCsv } from '../pricing/priceCsv';
import { takeOff } from '../pricing/takeoff';

const assert = (c: boolean, m: string): void => {
  if (!c) throw new Error(`Assertion failed: ${m}`);
};
const near = (a: number, b: number, t: number, m: string): void => assert(Math.abs(a - b) <= Math.abs(b) * t, `${m}: ${a} vs ${b}`);

useProjectStore.getState().loadDemoSystems();
const { project, zones: demo } = useProjectStore.getState();
const zones: Zone[] = demo.map((z) => ({ ...z, ...designAirDistributionForZone(z, project).payload }) as Zone);
const TODAY = '2026-12-24';

// 1. the price list
assert(MARKET_UNITS.length > 100 && new Set(MARKET_UNITS.map((m) => m.id)).size === MARKET_UNITS.length, 'one id per price');
for (const m of MARKET_UNITS) assert(m.low >= 15000 && m.high <= 200000 && m.high >= m.low && m.url.startsWith('https://') && !Number.isNaN(Date.parse(m.date)) && m.btuh >= 12000, `row ${m.id}`);
assert(MARKET_UNITS.find((m) => m.id === 'shora|Carrier|Classicool Pro|H|5')?.low === 84494, 'copied price');
for (const kind of ['C', 'H', 'Ci', 'Hi']) {
  for (const src of Object.keys(PRICE_SOURCES)) {
    const rows = MARKET_UNITS.filter((m) => m.id.startsWith(`${src}|`) && m.id.split('|')[3] === kind);
    for (const a of rows) for (const b of rows) if (a.brand === b.brand && a.model === b.model && a.hp < b.hp) assert(a.low < b.low, `${a.id} is dearer than ${b.id}`);
  }
}
for (const r of DEFAULT_RATES) assert(r.low <= r.mid && r.mid <= r.high && r.low > 0 && r.basis.length > 5, `rate ${r.key}`);

// 2. quantities agree with the drawings
const q = takeOff(zones, project);
const hall = { ...demo[0], id: 'hall', name: 'Hall', points: [0, 0, 24, 0, 24, 12, 0, 12].map((v) => Math.round(v * project.scale)), occupants: 150 } as Zone;
const hallDesign = [{ ...hall, ...designAirDistributionForZone(hall, project).payload } as Zone];
const hallQ = takeOff(hallDesign, project);
const straight = ductQuantities(hallDesign, project).reduce((a, d) => a + d.areaM2, 0);
assert(hallQ.ductAreaM2 > straight && hallQ.ductAreaM2 < straight * 1.6, `duct surface ${hallQ.ductAreaM2.toFixed(1)} m², straight duct on the drawings ${straight.toFixed(1)} m²`);
assert(q.items.sheet / q.ductAreaM2 > 4 && q.items.sheet / q.ductAreaM2 < 10, 'sheet weight per m²');
assert(q.items.ductwork === q.ductAreaM2, 'fabrication area');
const terminals = zones.flatMap((z) => z.diffusers).length;
assert(q.items.supplyTerminal + q.items.returnTerminal === terminals, 'every air terminal is priced once');
assert(q.units.reduce((a, g) => a + g.qty, 0) === zones.reduce((a, z) => a + (z.unitPositions?.length ?? 0), 0), 'every unit is priced once');

// 3. the sum
const e = estimateSystem(zones, project, TODAY);
near(e.direct.mid, e.lines.reduce((a, l) => a + l.amount, 0), 1e-9, 'direct cost is the sum of the lines');
near(e.total, e.direct.mid * 1.08 * 1.1 * 1.15 * 1.14, 1e-9, 'percentages');
assert(e.range.low < e.range.high && e.direct.low <= e.direct.mid && e.direct.mid <= e.direct.high, 'low, expected, high');
const unit = e.lines.find((l) => l.kind === 'published' && l.section === 'Equipment');
if (unit) {
  const chosen = e.offers.find((o) => o.chosen)!.chosen!;
  near(unit.rate, (chosen.low + chosen.high) / 2 / 1.14, 1e-9, 'VAT is taken out of a shop price once');
}

// 4. choices
const one = (over: Partial<Zone>): Zone => ({ ...zones[0], ...over });
const five = q.units.find((g) => g.systemType === 'concealed' && g.btuh === 60000) ?? { key: 'concealed|x', systemType: 'concealed' as const, model: 'x', btuh: 60000, qty: 1, rooms: [] };
const options = offersFor(five, MARKET_UNITS);
assert(options.length >= 6 && options.every((m) => m.type === 'concealed' && m.btuh === 60000), 'offers of the same type and size');
assert(offersFor({ ...five, btuh: 33000 }, MARKET_UNITS).every((m) => m.btuh === 36000), 'never a smaller unit than designed');
assert(offersFor({ ...five, systemType: 'vrf' }, MARKET_UNITS).length === 0, 'no invented price for VRF');
const vrf = estimateSystem([one({ systemType: 'vrf', catalogModel: 'unknown' })], project, TODAY);
assert(!vrf.complete && vrf.lines.some((l) => l.kind === 'missing') && vrf.warnings.some((w) => /quotation/.test(w)), 'a unit without price is reported');
const key = vrf.offers[0].group.key;
const quoted = estimateSystem([one({ systemType: 'vrf', catalogModel: 'unknown' })], { ...project, pricing: { quotes: { [key]: 300000 }, rates: { sheet: 50 } } }, TODAY);
assert(quoted.complete && quoted.direct.mid > vrf.direct.mid + 299999, 'own quotation');
assert(quoted.lines.find((l) => l.key === 'sheet')?.rate === 50, 'own rate');
assert(!estimateSystem([one({ unitPositions: undefined, unitPos: undefined, diffusers: [], ducts: [] })], project, TODAY).complete, 'a room without a system is reported');
const later = estimateSystem(zones, project, '2027-06-01');
if (unit) assert(later.warnings.some((w) => /Ask for a new one/.test(w)) && !e.warnings.some((w) => /2026-12-20\. Ask/.test(w)), 'old prices are reported');
const margin = estimateSystem(zones, { ...project, pricing: { contingencyPct: 60 } }, TODAY);
assert(margin.marginCover >= 1 && margin.total > e.total && e.warnings.some((w) => /safety margin/.test(w)) === e.marginCover < 1, 'safety margin');

assert(estimateSystem(zones, { ...project, pricing: { contingencyPct: e.fullMarginPct } }, TODAY).marginCover >= 1, 'the proposed margin covers the high prices');

// 5. CSV
const back = parsePriceList(priceListCsv(MARKET_UNITS));
assert(back.errors.length === 0 && back.units.length === MARKET_UNITS.length && back.units.every((m, i) => m.low === MARKET_UNITS[i].low && m.heatPump === MARKET_UNITS[i].heatPump), `price list round trip ${back.errors[0]}`);
const bad = parsePriceList('brand;model;type;hp;heat_pump;inverter;price_low;price_high;vat_included;date;source\nLG;A;cassette;5;yes;no;90000;;no;2026-12-01;Dealer\nLG;B;roof;5;yes;no;-3;;no;soon;Dealer');
assert(bad.units.length === 1 && bad.errors.length === 1 && /type must be.*price.*date/.test(bad.errors[0]), 'wrong rows are named, right ones kept');
assert(parsePriceList('a,b').errors.length === 1, 'missing columns');
assert(estimateCsv(e, '=cmd', TODAY).includes("'=cmd") && estimateCsv(e, 'x', TODAY).includes('Safety margin'), 'estimate CSV');

console.log(`HVAC cost: ${MARKET_UNITS.length} prices, demo ${Math.round(e.direct.mid)} direct, ${Math.round(e.total)} total EGP, margin cover ${e.marginCover.toFixed(2)}, assumed ${(e.assumedShare * 100).toFixed(0)} %`);
const h = estimateSystem(hallDesign, project, TODAY);
assert(h.complete, 'the hall has every price');
if (process.env.SHOW) for (const e of [h, estimateSystem(zones, project, TODAY)]) console.log(Math.round(e.total), e.range, e.marginCover, e.assumedShare, e.lines.map((l) => `${l.item} | ${l.qty.toFixed(1)} ${l.unit} | ${l.rate.toFixed(0)} | ${Math.round(l.amount)} | ${l.kind}`).join('\n'), e.warnings);
