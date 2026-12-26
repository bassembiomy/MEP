/** Price of the fire or plumbing work: the parts of the building model x rates, then the same percentages as the HVAC price. */
import type { BimElement, BimModel } from '../bim/bimTypes';
import { type CostLine, type Estimate, PRICING_DEFAULTS, sumUp } from './estimate';
import type { ServicePricing } from './servicePricing';
import { type Priced, extinguisher, priceOf } from './serviceRates';

export type ServiceDisc = 'FIRE' | 'PLUMBING';
export type ServiceEstimate = Omit<Estimate, 'offers' | 'plant'>;

const SECTIONS = ['Pumps and tanks', 'Fire piping', 'Sprinklers and extinguishers', 'Valves and trim', 'Agent systems', 'Water piping', 'Drainage and rain water piping', 'Fixtures and drains', 'Chambers', 'Other'];
/** Centre line length of a pipe: fittings are measured through, as in a bill of quantities. */
const lengthOf = (e: BimElement): number => ['Length m', 'Cut start m', 'Cut end m'].reduce((a, k) => a + (Number(e.props?.[k]) || 0), 0);
const STOP: Priced = { kind: 'assumed', section: 'Water piping', key: 'stop', title: 'Stop valve where a floor leaves the riser', unit: 'no.', low: 250, mid: 500, high: 1200, basis: '1 in brass valve at 266 EGP with VAT (pricesworld.net, 18 Dec 2026); larger sizes and labour are assumed' };
const LAGGING: Priced = { kind: 'assumed', section: 'Water piping', key: 'lagging', title: 'Insulation of hot water pipe', unit: 'm', low: 60, mid: 110, high: 180, basis: 'No published Egyptian price found: enter your price', waste: true };

export function estimateService(m: Pick<BimModel, 'elements'> & Partial<Pick<BimModel, 'unplacedExtinguishers'>>, disc: ServiceDisc, s: ServicePricing = {}): ServiceEstimate {
  const groups = new Map<string, { p: Exclude<Priced, { kind: 'included' | 'civil' }>; qty: number }>();
  const civil = new Set<string>();
  const add = (p: Priced, qty: number): void => {
    if (p.kind === 'included') return;
    if (p.kind === 'civil') return void civil.add(p.what);
    const g = groups.get(p.key) ?? { p, qty: 0 };
    g.qty += qty;
    groups.set(p.key, g);
  };
  // water branches: one for each floor, shaft and service; local heaters have no hot riser
  const branches = new Set<string>();
  const centralHot = m.elements.some((e) => /^P-riser-.*-hot-/.test(e.id));
  for (const e of m.elements) {
    if (e.disc !== disc) continue;
    add(priceOf(e), e.cat === 'pipe' ? lengthOf(e) : 1);
    if (disc !== 'PLUMBING' || e.cat !== 'pipe') continue;
    if (e.system === 'HOT-WATER' && e.ins) add(LAGGING, lengthOf(e));
    const branch = /^P-.+-([ch])w-/.exec(e.id);
    if (branch && (branch[1] === 'c' || centralHot)) branches.add(`${e.levelId}|${e.nets[0]}`);
  }
  if (disc === 'FIRE') for (const q of m.unplacedExtinguishers ?? []) add(extinguisher(q.unitId), q.qty);
  if (branches.size) add(STOP, branches.size);

  const warnings: string[] = [];
  const lines = [...groups.values()].sort((a, b) => SECTIONS.indexOf(a.p.section) - SECTIONS.indexOf(b.p.section) || a.p.key.localeCompare(b.p.key, 'en', { numeric: true })).map(({ p, qty }): CostLine => {
    const own = s.rates?.[p.key];
    const base = { key: p.key, section: p.section, item: p.title, unit: p.unit };
    const q = p.kind !== 'quotation' && p.waste ? qty * (1 + Math.max(0, s.wastePct ?? PRICING_DEFAULTS.wastePct) / 100) : qty;
    if (own !== undefined) return { ...base, qty: q, low: own, rate: own, high: own, amount: own * q, kind: 'quote', basis: own === 0 ? 'Not in this price, by your choice' : 'Your rate' };
    if (p.kind === 'quotation') return { ...base, qty: q, low: 0, rate: 0, high: 0, amount: 0, kind: 'missing', basis: p.basis };
    return { ...base, qty: q, low: p.low, rate: p.mid, high: p.high, amount: p.mid * q, kind: p.kind, basis: p.basis };
  });
  const open = lines.filter((l) => l.kind === 'missing');
  if (open.length) warnings.push(`Without a price, so not in the total: ${open.map((l) => l.item).join('; ')}. Enter a quotation, or 0 if another contractor supplies it.`);
  if (civil.size) warnings.push(`In the civil contract, not in this price: ${[...civil].join(', ')}.`);
  warnings.push(disc === 'FIRE' ? 'Fire alarm, power supply to the pumps, underground pipe outside the building, tests by the authority and fees are not in this price.' : 'Valves and drain cocks at the foot of the risers, pressure reducing valves, water meter and sewer connection fees, excavation, waterproofing, power supply and control cables are not in this price.');
  return { lines, ...sumUp(lines, s, warnings), warnings, complete: lines.length > 0 && !open.length };
}
