/** Price of the designed HVAC system: quantities x prices, then site overhead, safety margin, profit and VAT. */
import type { PlantItem } from './plantRates';
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { DEFAULT_RATES, type RateKind } from './rates';
import { MARKET_UNITS, type MarketType, type MarketUnit } from './marketUnits';
import { type PricedLevel, type UnitGroup, takeOff } from './takeoff';

export interface PricingSettings {
  heatPump?: boolean;
  inverter?: boolean;
  /** Unit group → chosen market unit. */
  offers?: Record<string, string>;
  /** Unit group → price of one unit from the user's own quotation, EGP without VAT. */
  quotes?: Record<string, number>;
  /** Rate key → the user's own rate, EGP without VAT. */
  rates?: Record<string, number>;
  /** Price list imported by the user. */
  custom?: MarketUnit[];
  wastePct?: number;
  overheadPct?: number;
  contingencyPct?: number;
  profitPct?: number;
  vatPct?: number;
}
export const PRICING_DEFAULTS = { heatPump: true, inverter: false, wastePct: 10, overheadPct: 8, contingencyPct: 10, profitPct: 15, vatPct: 14 } as const;
/** A price older than this is reported. */
export const STALE_DAYS = 60;
/** Spread put on a single published price: shop prices moved by up to about 5 % in 2026. */
const SINGLE_PRICE_SPREAD = 0.05;

export type LineKind = RateKind | 'quote' | 'missing';
export interface CostLine {
  key: string;
  section: string;
  item: string;
  unit: string;
  qty: number;
  /** EGP without VAT. */
  low: number;
  rate: number;
  high: number;
  amount: number;
  kind: LineKind;
  basis: string;
  date?: string;
  url?: string;
}
export interface Estimate {
  lines: CostLine[];
  offers: { group: UnitGroup; options: MarketUnit[]; chosen: MarketUnit | null }[];
  /** Plant equipment that needs a quotation. */
  plant: PlantItem[];
  direct: { low: number; mid: number; high: number };
  overhead: number;
  contingency: number;
  profit: number;
  vat: number;
  /** Price without VAT, and with it. */
  net: number;
  total: number;
  /** Total when every price is at the low or high end, same percentages, no safety margin. */
  range: { low: number; high: number };
  /** Cost before profit covers this share of the difference between the expected and the high direct cost (1 = all of it). */
  marginCover: number;
  /** Safety margin, %, that covers all of it. */
  fullMarginPct: number;
  /** Share of the direct cost that rests on program assumptions. */
  assumedShare: number;
  warnings: string[];
  /** False while a unit has no price or a room has no system. */
  complete: boolean;
}

const TYPES: Partial<Record<UnitGroup['systemType'], MarketType>> = { concealed: 'concealed', cassette: 'cassette', 'high-wall': 'wall' };
const netOf = (price: number, vatIncluded: boolean, vatPct: number): number => (vatIncluded ? price / (1 + vatPct / 100) : price);

/** Units on the market that can replace the designed one: same type, capacity not below it and at most one size above. */
export function offersFor(g: UnitGroup, list: readonly MarketUnit[]): MarketUnit[] {
  const type = TYPES[g.systemType];
  if (!type || g.btuh <= 0) return [];
  const big = list.filter((m) => m.type === type && m.btuh >= g.btuh * 0.97);
  const size = Math.min(...big.map((m) => m.btuh));
  return big.filter((m) => m.btuh === size).sort((a, b) => a.brand.localeCompare(b.brand) || a.low - b.low);
}

function pick(g: UnitGroup, options: MarketUnit[], s: PricingSettings): MarketUnit | null {
  const chosen = options.find((m) => m.id === s.offers?.[g.key]);
  if (chosen) return chosen;
  const heat = s.heatPump ?? PRICING_DEFAULTS.heatPump;
  const inverter = s.inverter ?? PRICING_DEFAULTS.inverter;
  // the wanted kind first, then the newest price, then the dearer one: the safe side for a price nobody has chosen yet
  const rank = (m: MarketUnit): number => (m.heatPump === heat ? 0 : 2) + (m.inverter === inverter ? 0 : 1);
  return [...options].sort((a, b) => rank(a) - rank(b) || b.date.localeCompare(a.date) || b.low - a.low)[0] ?? null;
}

const SECTIONS: Record<string, CostLine['section']> = {
  sheet: 'Ductwork', ductwork: 'Ductwork', insulation: 'Ductwork', flex: 'Ductwork', damper: 'Ductwork', connector: 'Ductwork',
  supplyTerminal: 'Air terminals', returnTerminal: 'Air terminals', drain: 'Refrigerant and drain piping', drainPump: 'Refrigerant and drain piping'
};
const WASTED = new Set(['drain', 'sheet', 'insulation', 'flex', 'copper12', 'copper18', 'copper24', 'copper36', 'copper60']);

type Percents = Pick<PricingSettings, 'wastePct' | 'overheadPct' | 'contingencyPct' | 'profitPct' | 'vatPct'>;
const percentOf = (s: Percents) => (key: keyof Percents): number => Math.max(0, s[key] ?? PRICING_DEFAULTS[key]);

/** Direct cost, overhead, safety margin, profit and VAT of priced lines. Adds a warning where the margin is thin. */
export function sumUp(lines: readonly CostLine[], s: Percents, warnings: string[]): Omit<Estimate, 'lines' | 'offers' | 'plant' | 'warnings' | 'complete'> {
  const pct = percentOf(s);
  const vatPct = pct('vatPct');
  const sum = (f: (l: CostLine) => number): number => lines.reduce((a, l) => a + f(l) * l.qty, 0);
  const direct = { low: sum((l) => l.low), mid: sum((l) => l.rate), high: sum((l) => l.high) };
  const overhead = (direct.mid * pct('overheadPct')) / 100;
  const contingency = ((direct.mid + overhead) * pct('contingencyPct')) / 100;
  const profit = ((direct.mid + overhead + contingency) * pct('profitPct')) / 100;
  const net = direct.mid + overhead + contingency + profit;
  const vat = (net * vatPct) / 100;
  const all = (v: number): number => v * (1 + pct('overheadPct') / 100) * (1 + pct('profitPct') / 100) * (1 + vatPct / 100);
  const risk = (direct.high - direct.mid) * (1 + pct('overheadPct') / 100);
  const assumed = lines.filter((l) => l.kind === 'assumed').reduce((a, l) => a + l.amount, 0);
  const marginCover = risk > 0 ? contingency / risk : 1;
  const fullMarginPct = direct.mid > 0 ? Math.ceil((risk / (direct.mid + overhead)) * 100) : 0;
  if (direct.mid > 0 && marginCover < 1) warnings.push(`The safety margin covers ${Math.round(marginCover * 100)} % of the difference to the high prices. ${fullMarginPct} % would cover all of it.`);
  return {
    direct, overhead, contingency, profit, vat, net, total: net + vat,
    range: { low: all(direct.low), high: all(direct.high) },
    marginCover,
    fullMarginPct,
    assumedShare: direct.mid > 0 ? assumed / direct.mid : 0
  };
}

export function estimateSystem(zones: readonly Zone[], project: ProjectMetadata, today = new Date().toISOString().slice(0, 10), levels?: readonly PricedLevel[], drainPumps?: Readonly<Record<string, number>>): Estimate {
  const s = project.pricing ?? {};
  const pct = percentOf(s);
  const vatPct = pct('vatPct');
  const q = takeOff(zones, project, levels, drainPumps);
  const list = [...(s.custom ?? []), ...MARKET_UNITS];
  const warnings: string[] = [];
  const lines: CostLine[] = [];

  const offers = q.units.map((group) => {
    const options = offersFor(group, list);
    return { group, options, chosen: pick(group, options, s) };
  });
  for (const { group, chosen } of offers) {
    const quote = s.quotes?.[group.key];
    const base = { key: `unit|${group.key}`, section: 'Equipment' as const, unit: 'no.', qty: group.qty };
    const tons = (group.btuh / 12000).toFixed(1).replace(/\.0$/, '');
    if (quote !== undefined && quote > 0) {
      lines.push({ ...base, item: `${group.model}, ${tons} TR`, low: quote, rate: quote, high: quote, amount: quote * group.qty, kind: 'quote', basis: 'Your quotation' });
    } else if (chosen) {
      const same = list.filter((m) => m.brand === chosen.brand && m.type === chosen.type && m.btuh === chosen.btuh && m.heatPump === chosen.heatPump && m.inverter === chosen.inverter);
      const net = (v: number, m: MarketUnit): number => netOf(v, m.vatIncluded, vatPct);
      const rate = net((chosen.low + chosen.high) / 2, chosen);
      const low = Math.min(...same.map((m) => net(m.low, m)), rate * (1 - SINGLE_PRICE_SPREAD));
      const high = Math.max(...same.map((m) => net(m.high, m)), rate * (1 + SINGLE_PRICE_SPREAD));
      lines.push({ ...base, item: `${chosen.brand} ${chosen.model}, ${chosen.hp} HP (${(chosen.btuh / 1000).toFixed(0)},000 Btu/h), ${chosen.heatPump ? 'cooling and heating' : 'cooling only'}${chosen.inverter ? ', inverter' : ''}`, low, rate, high, amount: rate * group.qty, kind: 'published', basis: chosen.source, date: chosen.date, url: chosen.url });
      if (Math.round((Date.parse(today) - Date.parse(chosen.date)) / 86400000) > STALE_DAYS) warnings.push(`${chosen.brand} ${chosen.model}: the price is of ${chosen.date}. Ask for a new one.`);
      if (!chosen.heatPump && (s.heatPump ?? PRICING_DEFAULTS.heatPump)) warnings.push(`${chosen.brand} ${chosen.model} cools only; no heat pump of this type and size is in the price list.`);
      if (chosen.btuh > group.btuh * 1.2) warnings.push(`${group.model}: the next market size is ${(chosen.btuh / 12000).toFixed(1)} TR for a design of ${tons} TR.`);
    } else {
      lines.push({ ...base, item: `${group.model}, ${tons} TR`, low: 0, rate: 0, high: 0, amount: 0, kind: 'missing', basis: 'No published price: enter a quotation' });
      warnings.push(`${group.model} (${group.qty} no.): no published price for this type and size. Enter a quotation. The total is without it.`);
    }
  }
  for (const i of q.plant) {
    const quote = s.quotes?.[i.key] ?? 0;
    lines.push({ key: `unit|${i.key}`, section: 'Equipment', unit: 'no.', qty: i.qty, item: i.title, low: quote, rate: quote, high: quote, amount: quote * i.qty, kind: quote > 0 ? 'quote' : 'missing', basis: quote > 0 ? 'Your quotation' : i.basis });
  }
  const unpriced = q.plant.filter((i) => !((s.quotes?.[i.key] ?? 0) > 0)).length;
  if (unpriced) warnings.push(`${unpriced} plant items (chilled water plant, garage and stair fans) have no published price. Enter the quotations below. The total is without them.`);
  if (q.units.some((g) => g.systemType === 'vrf')) warnings.push('VRF: branch kits, main pipe sizes and the central control are part of the supplier\'s quotation.');

  for (const r of [...DEFAULT_RATES, ...q.chw.map((c) => c.rate)]) {
    const net = q.items[r.key] ?? q.chw.find((c) => c.rate.key === r.key)?.qty ?? 0;
    if (net <= 0) continue;
    const water = r.key.startsWith('chw');
    const qty = WASTED.has(r.key) || (water && r.unit === 'm') ? net * (1 + pct('wastePct') / 100) : net;
    const own = s.rates?.[r.key];
    const v = own !== undefined ? { low: own, rate: own, high: own } : { low: r.low, rate: r.mid, high: r.high };
    lines.push({ key: r.key, section: water ? 'Chilled water' : SECTIONS[r.key] ?? (r.key.startsWith('copper') ? 'Refrigerant and drain piping' : 'Installation'), item: r.title, unit: r.unit, qty, ...v, amount: v.rate * qty, kind: own !== undefined ? 'quote' : r.kind, basis: own !== undefined ? 'Your rate' : r.basis });
  }
  if (q.pumpsUnknown.length) warnings.push('Drain pumps of ducted units are counted in the building model. A level is not in the model, so its pumps are not in this price.');
  if (q.open.length) warnings.push(`No system yet, not in the price: ${q.open.join(', ')}.`);

  return { lines, offers, plant: q.plant, ...sumUp(lines, s, warnings), warnings, complete: q.open.length === 0 && !lines.some((l) => l.kind === 'missing') };
}
