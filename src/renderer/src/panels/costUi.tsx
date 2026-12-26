/** Parts that the HVAC, fire and plumbing cost views share. */
import React from 'react'
import { type CostLine, type Estimate, PRICING_DEFAULTS } from '../engine/pricing/estimate'
import type { ServicePricing } from '../engine/pricing/servicePricing'

export const input = 'bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-neutral-200 focus:border-blue-600 focus:outline-none'
export const button = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-neutral-200 bg-neutral-800 hover:bg-neutral-700 cursor-pointer'
export const card = 'bg-neutral-900 border border-neutral-800 rounded-2xl p-4'
export const egp = (v: number): string => Math.round(v).toLocaleString('en-US')
const BADGE: Record<CostLine['kind'], [string, string]> = {
  published: ['Published', 'bg-emerald-950 text-emerald-300'],
  derived: ['Worked out', 'bg-sky-950 text-sky-300'],
  assumed: ['Assumed', 'bg-amber-950 text-amber-300'],
  quote: ['Your price', 'bg-blue-950 text-blue-300'],
  missing: ['No price', 'bg-red-950 text-red-300']
}
type Percents = Omit<ServicePricing, 'rates'>

export const CostTotals: React.FC<{ e: Omit<Estimate, 'offers' | 'plant'>; pricing: Percents; set: (p: Percents) => void }> = ({ e, pricing, set }) => {
  const totals: [string, number, keyof Percents | null][] = [
    ['Direct cost', e.direct.mid, null],
    ['Site overhead', e.overhead, 'overheadPct'],
    ['Safety margin', e.contingency, 'contingencyPct'],
    ['Profit', e.profit, 'profitPct'],
    ['VAT', e.vat, 'vatPct']
  ]
  return (
    <>
        <div>
          <div className="text-[11px] text-neutral-400">{e.complete ? 'Total price with VAT' : 'Total price with VAT, not complete'}</div>
          <div data-testid="cost-total" className={`text-2xl font-semibold ${e.complete ? 'text-neutral-100' : 'text-amber-300'}`}>{egp(e.total)} EGP</div>
          <div className="text-[11px] text-neutral-400 mt-1">Range without safety margin: {egp(e.range.low)} to {egp(e.range.high)}</div>
          <div className="text-[11px] text-neutral-400">Based on assumed rates: {Math.round(e.assumedShare * 100)} % of the direct cost</div>
          {e.marginCover < 1 && <button className={`${button} mt-2`} onClick={() => set({ contingencyPct: e.fullMarginPct })}>Raise the safety margin to {e.fullMarginPct} %, to cover the high prices</button>}
        </div>
        <table className="text-xs text-neutral-300">
          <tbody>
            {totals.map(([title, v, key]) => (
              <tr key={title}>
                <td className="pr-3 py-0.5">{title}</td>
                <td className="pr-3">
                  {key && (
                    <label className="flex items-center gap-1 text-neutral-500">
                      <input aria-label={`${title}, %`} type="number" min={0} max={100} step={1} value={pricing[key as 'vatPct'] ?? (PRICING_DEFAULTS[key] as number)} onChange={(ev) => set({ [key]: Math.min(100, Math.max(0, parseFloat(ev.target.value) || 0)) })} className={`${input} w-16 py-0.5`} /> %
                    </label>
                  )}
                </td>
                <td className="text-right tabular-nums">{egp(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
    </>
  )
}

export const CostTable: React.FC<{ lines: readonly CostLine[]; rates?: Record<string, number>; setRate: (key: string, text: string) => void; /** The rate comes from another place of the page. */ fixed?: (l: CostLine) => boolean }> = ({ lines, rates, setRate, fixed = () => false }) => {
  const sections = [...new Set(lines.map((l) => l.section))]
  return (
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-xs text-neutral-300">
          <thead className="text-[11px] text-neutral-500 text-left">
            <tr><th className="py-1">Item</th><th>Unit</th><th className="text-right">Quantity</th><th className="text-right">Rate, EGP</th><th className="text-right">Low to high</th><th className="text-right pr-3">Amount, EGP</th><th>Price basis</th></tr>
          </thead>
          {sections.map((section) => (
            <tbody key={section}>
              <tr><td colSpan={7} className="pt-3 pb-1 font-semibold text-neutral-200">{section}</td></tr>
              {lines.filter((l) => l.section === section).map((l) => (
                <tr key={l.key} className="border-t border-neutral-800">
                  <td className="py-1.5 pr-2">{l.item}</td>
                  <td>{l.unit}</td>
                  <td className="text-right tabular-nums">{l.qty.toLocaleString('en-US', { maximumFractionDigits: 1 })}</td>
                  <td className="text-right tabular-nums">
                    {fixed(l) ? egp(l.rate) : <input aria-label={`Rate of ${l.item}`} type="number" min={0} placeholder={String(l.rate)} value={rates?.[l.key] ?? ''} onChange={(ev) => setRate(l.key, ev.target.value)} className={`${input} w-20 py-0.5 text-right`} />}
                  </td>
                  <td className="text-right tabular-nums text-neutral-500">{l.kind === 'missing' ? '-' : `${egp(l.low)} to ${egp(l.high)}`}</td>
                  <td className="text-right tabular-nums pr-3">{l.kind === 'missing' ? '-' : egp(l.amount)}</td>
                  <td><span className={`px-1.5 py-0.5 rounded text-[11px] ${BADGE[l.kind][1]}`}>{BADGE[l.kind][0]}</span> <span className="text-[11px] text-neutral-500">{l.basis}{l.date ? `, ${l.date}` : ''}</span></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
  )
}
