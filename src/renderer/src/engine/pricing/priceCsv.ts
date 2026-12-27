/** Price list and bill of quantities as CSV for Excel. */
import { HP_BTUH, type MarketType, type MarketUnit, btuhOfHp } from './marketUnits';
import type { BuildingCost } from './buildingCost';
import type { Estimate } from './estimate';

const HEAD = ['brand', 'model', 'type', 'hp', 'heat_pump', 'inverter', 'price_low', 'price_high', 'vat_included', 'date', 'source'] as const;
const TYPES: readonly MarketType[] = ['wall', 'concealed', 'cassette', 'floor'];
// a leading = + - @ in a text cell would run as a formula in Excel
const cell = (v: string | number): string => {
  const t = typeof v === 'string' && /^[=+\-@\t]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const csv = (rows: (string | number)[][]): string => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
const yes = (b: boolean): string => (b ? 'yes' : 'no');

export const priceListCsv = (list: readonly MarketUnit[]): string =>
  csv([[...HEAD], ...list.map((m) => [m.brand, m.model, m.type, m.hp, yes(m.heatPump), yes(m.inverter), m.low, m.high, yes(m.vatIncluded), m.date, m.source])]);

function parseRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let field = '';
  let quoted = false;
  const t = text.replace(/^\uFEFF/, '');
  // Excel writes semicolons where the comma is the decimal mark
  const comma = (t.split('\n')[0].match(/;/g)?.length ?? 0) > (t.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') field += t[++i];
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === comma || c === '\n') {
      rows[rows.length - 1].push(field.trim());
      field = '';
      if (c === '\n') rows.push([]);
    } else field += c;
  }
  rows[rows.length - 1].push(field.trim());
  return rows.filter((r) => r.some((f) => f !== ''));
}

export function parsePriceList(text: string): { units: MarketUnit[]; errors: string[] } {
  const [head = [], ...rows] = parseRows(text);
  const names = head.map((h) => h.toLowerCase());
  const missing = ['brand', 'type', 'hp', 'price_low', 'date'].filter((h) => !names.includes(h));
  if (missing.length) return { units: [], errors: [`Missing columns: ${missing.join(', ')}`] };
  const units: MarketUnit[] = [];
  const errors: string[] = [];
  rows.forEach((row, i) => {
    const get = (h: (typeof HEAD)[number]): string => row[names.indexOf(h)] ?? '';
    const flag = (h: (typeof HEAD)[number]): boolean => /^(yes|true|1|نعم)$/i.test(get(h));
    const type = get('type').toLowerCase() as MarketType;
    const hp = Number(get('hp'));
    const low = Number(get('price_low').replace(/,/g, ''));
    const high = get('price_high') ? Number(get('price_high').replace(/,/g, '')) : low;
    const problems = [
      !get('brand') && 'brand is empty',
      !TYPES.includes(type) && `type must be ${TYPES.join(', ')}`,
      !HP_BTUH.some((r) => r[0] === hp) && `hp must be ${HP_BTUH.map((r) => r[0]).join(', ')}`,
      !(low > 0 && high >= low) && 'price is not valid',
      !(/^\d{4}-\d{2}-\d{2}$/.test(get('date')) && !Number.isNaN(Date.parse(get('date')))) && 'date must be YYYY-MM-DD'
    ].filter(Boolean);
    if (problems.length) {
      errors.push(`Row ${i + 2}: ${problems.join('; ')}`);
      return;
    }
    units.push({ id: `own|${i}|${get('brand')}|${get('model')}|${hp}`, brand: get('brand'), model: get('model'), type, hp, btuh: btuhOfHp(hp), heatPump: flag('heat_pump'), inverter: flag('inverter'), low, high, vatIncluded: flag('vat_included'), date: get('date'), source: get('source') || 'Your price list', url: '' });
  });
  return { units, errors };
}

const KIND = { published: 'Published', derived: 'Worked out', assumed: 'ASSUMED', quote: 'Your price', missing: 'NO PRICE' } as const;

export function estimateCsv(e: Omit<Estimate, 'offers' | 'plant'>, projectName: string, date: string, title = 'HVAC cost estimate'): string {
  const n = (v: number): number => Math.round(v * 100) / 100;
  const total = (label: string, v: number): (string | number)[] => ['', label, '', '', '', n(v)];
  return csv([
    [title, projectName], ['Date', date], ['Currency', 'EGP, rates without VAT'], [],
    ['Section', 'Item', 'Unit', 'Quantity', 'Rate', 'Amount', 'Low rate', 'High rate', 'Price basis', 'Source', 'Price date', 'Link'],
    ...e.lines.map((l) => [l.section, l.item, l.unit, n(l.qty), n(l.rate), n(l.amount), n(l.low), n(l.high), KIND[l.kind], l.basis, l.date ?? '', l.url ?? '']),
    [], total('Direct cost', e.direct.mid), total('Site overhead', e.overhead), total('Safety margin', e.contingency), total('Profit', e.profit), total('Price without VAT', e.net), total('VAT', e.vat), total(e.complete ? 'TOTAL PRICE' : 'TOTAL PRICE, NOT COMPLETE', e.total),
    [], ...e.warnings.map((w) => ['Note', w])
  ]);
}

const RATE_HEAD = ['key', 'item', 'unit', 'quantity', 'rate'] as const;
/** Rates of an estimate for editing in Excel; an empty rate keeps the one of the program. */
export const rateListCsv = (e: Pick<Estimate, 'lines'>): string => csv([[...RATE_HEAD], ...e.lines.map((l) => [l.key, l.item, l.unit, Math.round(l.qty * 100) / 100, l.kind === 'quote' ? l.rate : ''])]);

export function parseRateList(text: string): { rates: Record<string, number>; errors: string[] } {
  const [head = [], ...rows] = parseRows(text);
  const names = head.map((h) => h.toLowerCase());
  const [k, r] = [names.indexOf('key'), names.indexOf('rate')];
  if (k < 0 || r < 0) return { rates: {}, errors: ['The file needs the columns key and rate.'] };
  const rates: Record<string, number> = {};
  const errors: string[] = [];
  rows.forEach((row, i) => {
    const cellText = (row[r] ?? '').replace(/,/g, '');
    if (!row[k] || !cellText) return;
    const v = Number(cellText);
    if (Number.isFinite(v) && v >= 0) rates[row[k]] = v;
    else errors.push(`Row ${i + 2}: the rate is not a number`);
  });
  return { rates, errors };
}

/** Bill of quantities of all disciplines on one sheet. */
export function buildingCostCsv(c: BuildingCost, projectName: string, date: string): string {
  const n = (v: number): number => Math.round(v * 100) / 100;
  return csv([
    ['Cost estimate of the building services', projectName], ['Date', date], ['Currency', 'EGP, rates without VAT'], [],
    ['Discipline', 'Direct cost', 'Overhead, margin and profit', 'VAT', 'Total', 'Complete'],
    ...c.parts.map(({ title, e }) => [title, n(e.direct.mid), n(e.net - e.direct.mid), n(e.vat), n(e.total), yes(e.complete)]),
    ['All services', '', '', '', n(c.total), yes(c.complete)], [],
    ['Discipline', 'Section', 'Item', 'Unit', 'Quantity', 'Rate', 'Amount', 'Price basis', 'Source'],
    ...c.parts.flatMap(({ title, e }) => e.lines.map((l) => [title, l.section, l.item, l.unit, n(l.qty), n(l.rate), n(l.amount), KIND[l.kind], l.basis])),
    [], ...c.parts.flatMap(({ title, e }) => e.warnings.map((w) => ['Note', title, w]))
  ]);
}
