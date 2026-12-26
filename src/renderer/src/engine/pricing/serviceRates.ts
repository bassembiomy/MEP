/**
 * Unit rates of fire and plumbing work, EGP without VAT, for work in place. Each part of the building model gets one rate, is counted in
 * another rate, belongs to the civil contract or needs a quotation. Nothing is left out in silence.
 */
import type { BimElement } from '../bim/bimTypes';
import type { Rate } from './rates';

export type Priced =
  | ({ kind: 'published' | 'derived' | 'assumed'; section: string; waste?: boolean } & Omit<Rate, 'kind'>)
  /** Large equipment: only a quotation gives a price. */
  | { kind: 'quotation'; section: string; key: string; title: string; unit: string; basis: string }
  | { kind: 'included' }
  | { kind: 'civil'; what: string };

const nice = (v: number): number => { const s = v >= 1000 ? 50 : v >= 100 ? 5 : 1; return Math.round(v / s) * s; };
const NONE = 'No published Egyptian price found: enter your price';
/** Assumed rate with the usual spread, or with its own low and high value. */
const guess = (section: string, key: string, title: string, mid: number, low = mid * 0.65, high = mid * 1.6, basis = NONE, unit = 'no.'): Priced =>
  ({ kind: 'assumed', section, key, title, unit, low: nice(low), mid: nice(mid), high: nice(high), basis });
const quotation = (section: string, key: string, title: string, basis = 'Enter a quotation'): Priced => ({ kind: 'quotation', section, key, title, unit: 'no.', basis });

/** Steel pipe schedule 40, ASME B36.10M: DN → kg/m. */
export const STEEL_KG: Record<number, number> = { 15: 1.27, 20: 1.69, 25: 2.5, 32: 3.39, 40: 4.05, 50: 5.44, 65: 8.63, 80: 11.29, 90: 13.57, 100: 16.07, 125: 21.77, 150: 28.26, 200: 42.55, 250: 60.31, 300: 73.88 };
/** PPR pipe SDR 6 (PN 20), DIN 8077: outside diameter → kg/m. */
const PPR_KG: Record<number, number> = { 20: 0.172, 25: 0.266, 32: 0.434, 40: 0.671, 50: 1.04, 63: 1.65, 75: 2.34, 90: 3.36, 110: 5.01, 125: 6.47, 160: 10.6 };
/** Drain pipe, EGP per metre with 14 % VAT: 2, 3, 4 and 6 in from the page, sizes between them by interpolation. */
const UPVC: [number, number][] = [[50, 139], [75, 166], [110, 321], [160, 430]];
const PAGE = 'pricesworld.net, 18 Dec 2026';

const near = (table: Record<number, number>, v: number): number => Object.keys(table).map(Number).reduce((a, q) => (Math.abs(q - v) < Math.abs(a - v) ? q : a));
function upvcPrice(od: number): number {
  const i = Math.max(1, UPVC.findIndex((q) => q[0] >= od));
  if (od > 160) return (430 * od * od) / (160 * 160);
  if (od <= 50) return 139;
  const [[a, pa], [b, pb]] = [UPVC[i - 1], UPVC[i]];
  return pa + ((pb - pa) * (od - a)) / (b - a);
}

function pipe(e: BimElement, section: string): Priced {
  const od = Number(e.props?.['Outside diameter mm']);
  const base = { section, unit: 'm', waste: true, kind: 'assumed' as const };
  const rate = (key: string, title: string, supply: number, f: [number, number, number], basis: string, labour = [0, 0, 0]): Priced => ({ ...base, key, title, low: nice(supply * f[0] + labour[0]), mid: nice(supply * f[1] + labour[1]), high: nice(supply * f[2] + labour[2]), basis });
  if (e.family === 'Steel pipe') {
    const dn = Number(/DN(\d+)/.exec(e.type)?.[1]);
    const kg = STEEL_KG[near(STEEL_KG, dn)];
    return rate(`steel${dn}`, `Steel pipe ${e.type}, with fittings, hangers and paint`, kg, [100, 140, 190], `${kg} kg/m (schedule 40) x 100 to 190 EGP/kg in place; the rate per kg is assumed`);
  }
  if (e.family === 'PPR pipe') {
    const d = near(PPR_KG, od);
    return rate(`ppr${d}`, `PPR pipe PN 20, Ø${d}, with fittings and clips`, (PPR_KG[d] / PPR_KG[20]) * (35.25 / 1.14), [1.3, 1.6, 2], `20 mm at 35.25 EGP/m with VAT (${PAGE}), by weight for this size, x 1.3 to 2 for fittings and 30 to 80 EGP/m labour (assumed)`, [30, 50, 80]);
  }
  if (e.family === 'uPVC pipe') {
    // the size that is sold for an inch size of the design
    const d = [50, 63, 75, 90, 110, 125, 160, 200, 250, 315].find((q) => q >= od - 3) ?? Math.round(od);
    return rate(`upvc${d}`, `uPVC drain pipe Ø${d}, with fittings and hangers`, upvcPrice(d) / 1.14, [1.4, 1.8, 2.4], `2 in 139, 3 in 166, 4 in 321 and 6 in 430 EGP/m with VAT (${PAGE}), x 1.4 to 2.4 for fittings and labour (assumed)`);
  }
  if (e.family === 'Copper pipe') return rate(`copperw${Math.round(od)}`, `Copper tube Ø${Math.round(od)}, with fittings and clips`, od, [18, 26, 38], NONE);
  return quotation(section, `pipe|${e.family}|${e.type}`, `${e.family} ${e.type}`);
}

/** Listed (UL / FM) valves and pump room parts at DN 100; other sizes by (DN / 100)^1.3. */
const VALVES: Record<string, number> = {
  'Os&y gate': 14000, 'OS&Y gate valve, riser isolation': 14000, 'OS&Y gate valve, zone isolation': 14000,
  Check: 9000, 'Check valve': 9000, 'Zone control valve with tamper switch': 9000, Relief: 45000, 'Flow meter': 35000,
  'Concentric increaser': 2500, 'Eccentric reducer': 2500, 'Flexible coupling': 2500, 'Sensing check': 9000, 'Ball valve': 5500, Butterfly: 7000
};
/** Parts with one price for the sizes in use. */
const SMALL: Record<string, number> = {
  'Hose valve': 3500, 'Hose valve 2-1/2 in with cap': 3500, 'Test and drain valve': 3500, 'Water flow switch': 3500, 'Tamper switch': 2000,
  'Pressure gauge': 600, 'Circulation relief': 2500, 'Fire department connection': 9000, 'Automatic ball drip': 800
};
/** Fixture tag → low, mid and high rate with its mixer, trap and angle valves. */
const FIXTURE: Record<string, [string, number, number, number]> = {
  WC: ['Water closet with flush tank', 4000, 7000, 14000], WCV: ['Water closet with flush valve', 6000, 10000, 18000], UR: ['Urinal with flush valve', 5000, 8000, 14000],
  LAV: ['Lavatory with mixer', 2500, 4500, 9000], SH: ['Shower with mixer and tray', 3000, 5500, 11000], BT: ['Bathtub with mixer', 6000, 10000, 20000], BD: ['Bidet with mixer', 3500, 6000, 11000],
  KS: ['Kitchen sink with mixer', 2500, 4500, 9000], SS: ['Service sink with mixer', 2500, 4500, 8000], DW: ['Connection of a dishwasher, without the machine', 300, 500, 900],
  WM: ['Connection of a clothes washer, without the machine', 300, 500, 900], HB: ['Hose bibb', 300, 500, 900], DF: ['Drinking fountain', 6000, 10000, 18000],
  EWH: ['Electric water heater', 4000, 6500, 11000], GD: ['Garage drain with grating', 2000, 3500, 6000], RD: ['Roof drain with dome strainer', 1500, 2800, 5000]
};

/** Extinguisher by the type of the NFPA 10 catalogue: the number is the charge in lb (L for wet chemical). */
export function extinguisher(unitId: string): Priced {
  const charge = Number(/-([\d.]+)L?$/.exec(unitId)?.[1]) || 10;
  const [base, each] = unitId.startsWith('CO2') ? [800, 300] : unitId.startsWith('CLEAN') ? [1500, 900] : unitId.startsWith('ABC') || unitId.startsWith('WHEELED') ? [500, 130] : [2000, 600];
  return guess('Sprinklers and extinguishers', `ext|${unitId}`, `Portable extinguisher on bracket, ${unitId}`, base + each * charge);
}

export function priceOf(e: BimElement): Priced {
  const fire = e.disc === 'FIRE';
  const tag = String(e.props?.Tag ?? '');
  switch (e.cat) {
    case 'pipe': return pipe(e, fire ? 'Fire piping' : ['COLD-WATER', 'HOT-WATER'].includes(e.system) ? 'Water piping' : 'Drainage and rain water piping');
    case 'pipe-fitting': case 'support': return { kind: 'included' };
    case 'sprinkler': return guess('Sprinklers and extinguishers', `head|${e.family}`, `${e.family}, ${e.type}`, 650, 400, 950);
    case 'extinguisher': return extinguisher(e.type);
    case 'nozzle': return guess('Agent systems', `nozzle|${e.family}`, e.family, 2500);
    case 'valve': {
      const dn = Number(/DN(\d+)/.exec(e.type)?.[1] ?? 100);
      const at100 = VALVES[e.family];
      const mid = at100 ? at100 * (dn / 100) ** 1.3 : SMALL[e.family];
      const title = `${e.family.replace('Os&y', 'OS&Y')}${e.type ? `, ${e.type}` : ''}`;
      return mid ? guess('Valves and trim', `valve|${e.family}|${at100 ? dn : ''}`, at100 ? title : e.family, mid) : quotation('Valves and trim', `valve|${e.family}|${e.type}`, title);
    }
    case 'fixture': case 'drain': {
      if (tag === 'FD') return { kind: 'assumed', section: 'Fixtures and drains', key: 'fix|FD', title: 'Floor drain with trap and strainer', unit: 'no.', low: 900, mid: 1800, high: 2600, basis: `One type at 1,706 EGP with VAT (${PAGE}); the low value and the labour are assumed` };
      const f = FIXTURE[tag || e.type] ?? (e.family.startsWith('Roof drain') ? FIXTURE.RD : undefined);
      return f ? guess('Fixtures and drains', `fix|${tag || e.type}`, f[0], f[2], f[1], f[3], 'No published Egyptian price found; depends on the brand: enter your price') : quotation('Fixtures and drains', `fix|${e.family}`, e.family);
    }
    case 'pump': {
      if (fire) return quotation('Pumps and tanks', `pump|${e.type.replace(/^\S+ /, '')}`, `${e.type.replace(/^\S+ /, '')}${e.family.includes('jockey') ? '' : ', with its controller'}`, 'Listed (UL / FM) pump set with driver and controller: enter a quotation');
      if (e.family.startsWith('Submersible')) return guess('Pumps and tanks', `sub|${e.type}`, `Submersible drainage pump, ${e.type}`, 18000, 10000, 35000);
      const kw = Number(/([\d.]+) kW/.exec(e.type)?.[1] ?? 1);
      return guess('Pumps and tanks', `pump|${e.type}`, `Multistage pump, ${e.type}, with its valves`, 12000 + 14000 * kw);
    }
    case 'tank': return /reinforced concrete|cast in place/i.test(e.family) || /concrete/i.test(String(e.props?.Material ?? '')) ? { kind: 'civil', what: 'concrete tanks' } : quotation('Pumps and tanks', `tank|${e.family}|${e.type}`, `${e.family}, ${e.type}`);
    case 'chamber': {
      if (e.family.startsWith('Sump')) return { kind: 'civil', what: 'sump pits' };
      if (e.family.startsWith('Oil')) return quotation('Chambers', `chamber|${e.type}`, `${e.family}, ${e.type}`);
      return e.family.startsWith('Sand') ? guess('Chambers', 'chamber|sand', `Sand trap, ${e.type}`, 6000) : guess('Chambers', `chamber|${e.type}`, `Inspection chamber with cover, ${e.type}`, e.type.startsWith('600') ? 4500 : 7000);
    }
    case 'equipment': {
      if (/controller|fuel tank/i.test(e.family)) return { kind: 'included' };
      if (/pit/i.test(e.family)) return { kind: 'civil', what: 'pump room drain pits' };
      if (e.family.startsWith('Pressure vessel')) return guess('Pumps and tanks', `vessel|${e.type}`, `Pressure vessel, ${e.type}`, 1500 + 55 * (Number(/([\d.]+)/.exec(e.type)?.[1]) || 100));
      return quotation(fire ? 'Agent systems' : 'Pumps and tanks', `equip|${e.family}|${e.type}`, `${e.family}, ${e.type}`);
    }
    default: return quotation('Other', `other|${e.family}|${e.type}`, `${e.family} ${e.type}`);
  }
}
