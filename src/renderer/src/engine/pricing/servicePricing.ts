/** The user's own rates and percentages for fire and plumbing work, as kept in the project file. EGP without VAT; a rate of 0 takes the item out of the price. */
export interface ServicePricing {
  rates?: Record<string, number>;
  wastePct?: number;
  overheadPct?: number;
  contingencyPct?: number;
  profitPct?: number;
  vatPct?: number;
}
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Pricing from a file: only valid numbers stay. */
export function readPricing(v: unknown): ServicePricing | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const out: ServicePricing = {};
  for (const k of ['wastePct', 'overheadPct', 'contingencyPct', 'profitPct', 'vatPct'] as const) if (ok(o[k])) out[k] = Math.min(100, o[k]);
  if (o.rates && typeof o.rates === 'object') out.rates = Object.fromEntries(Object.entries(o.rates).filter((q): q is [string, number] => ok(q[1])));
  return out;
}
