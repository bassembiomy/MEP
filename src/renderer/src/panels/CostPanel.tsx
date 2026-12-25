import React, { useMemo, useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { allLevels, useProjectStore } from '../store/projectStore'
import { PRICING_DEFAULTS, type CostLine, type PricingSettings, estimateSystem } from '../engine/pricing/estimate'
import { MARKET_UNITS, type MarketUnit } from '../engine/pricing/marketUnits'
import { estimateCsv, parsePriceList, priceListCsv } from '../engine/pricing/priceCsv'
import { buildBimModel } from '../engine/bim/buildModel'
import { bimSources, effectiveSettings, useBimStore } from '../store/bimStore'
import { useFireProjectStore } from '../store/fireProjectStore'
import { usePlumbingStore } from '../store/plumbingStore'
import { downloadText, safeFileName } from '../fire/download'

const input = 'bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-neutral-200 focus:border-blue-600 focus:outline-none'
const button = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-neutral-200 bg-neutral-800 hover:bg-neutral-700 cursor-pointer'
const card = 'bg-neutral-900 border border-neutral-800 rounded-2xl p-4'
const egp = (v: number): string => Math.round(v).toLocaleString('en-US')
const BADGE: Record<CostLine['kind'], [string, string]> = {
  published: ['Published', 'bg-emerald-950 text-emerald-300'],
  derived: ['Worked out', 'bg-sky-950 text-sky-300'],
  assumed: ['Assumed', 'bg-amber-950 text-amber-300'],
  quote: ['Your price', 'bg-blue-950 text-blue-300'],
  missing: ['No price', 'bg-red-950 text-red-300']
}
const offerText = (m: MarketUnit): string =>
  `${m.brand} ${m.model}, ${m.hp} HP, ${m.heatPump ? 'heat pump' : 'cool only'}${m.inverter ? ', inverter' : ''}: ${egp(m.low)}${m.high > m.low ? ` to ${egp(m.high)}` : ''} (${m.date})`

export const CostPanel: React.FC = () => {
  const state = useProjectStore(
    useShallow((s) => ({ project: s.project, levels: s.levels, activeLevelId: s.activeLevelId, zones: s.zones, dxfEntities: s.dxfEntities, dxfBoundingBox: s.dxfBoundingBox, dxfLayers: s.dxfLayers, underlay: s.underlay }))
  )
  const setProject = useProjectStore((s) => s.setProject)
  const { project } = state
  const pricing = project.pricing ?? {}
  const all = useMemo(() => allLevels(state), [state])
  const zones = useMemo(() => all.flatMap((l) => l.zones), [all])
  const today = new Date().toISOString().slice(0, 10)
  // the model says where a unit needs a drain pump; prices do not change it
  const geometry = JSON.stringify({ ...project, pricing: undefined })
  const fire = useFireProjectStore((s) => s.project)
  const plumbing = usePlumbingStore((s) => s.design)
  const bim = useBimStore((s) => s.settings)
  const drainPumps = useMemo(() => {
    try {
      const src = bimSources()
      return buildBimModel(src, { ...effectiveSettings(bim, src), supports: false }).drainPumps
    } catch {
      return {}
    }
    // the sources are read from the stores
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, state.levels, state.zones, state.activeLevelId, state.dxfEntities, fire, plumbing, bim])
  const e = useMemo(() => estimateSystem(zones, project, today, all, drainPumps), [zones, project, today, all, drainPumps])
  const file = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string[]>([])
  const [showList, setShowList] = useState(false)
  const set = (p: Partial<PricingSettings>): void => setProject({ pricing: { ...pricing, ...p } })
  const setKey = (field: 'quotes' | 'rates', key: string, text: string): void => {
    const v = parseFloat(text)
    const next = { ...pricing[field] }
    if (v > 0) next[key] = v
    else delete next[key]
    set({ [field]: next })
  }

  const readList = async (f: File | undefined): Promise<void> => {
    if (!f) return
    const { units, errors } = parsePriceList(await f.text())
    if (units.length) set({ custom: units })
    setMessage([`${units.length} prices read from ${f.name}.`, ...errors.slice(0, 8), ...(errors.length > 8 ? [`${errors.length - 8} more rows were not read.`] : [])])
  }

  const list = [...(pricing.custom ?? []), ...MARKET_UNITS]
  const sections = [...new Set(e.lines.map((l) => l.section))]
  const totals: [string, number, keyof typeof PRICING_DEFAULTS | null][] = [
    ['Direct cost', e.direct.mid, null],
    ['Site overhead', e.overhead, 'overheadPct'],
    ['Safety margin', e.contingency, 'contingencyPct'],
    ['Profit', e.profit, 'profitPct'],
    ['VAT', e.vat, 'vatPct']
  ]

  if (e.lines.length === 0) {
    return <div className="bg-neutral-900 border border-neutral-800 p-8 rounded-2xl text-center text-neutral-400 text-xs">Design the rooms first. The price is taken from the designed units, ducts, air terminals and pipes.</div>
  }
  return (
    <div className="flex flex-col gap-3" data-testid="cost-panel">
      <div className={`${card} flex flex-wrap gap-6 items-start`}>
        <div>
          <div className="text-[11px] text-neutral-400">{e.complete ? 'Total price with VAT' : 'Total price with VAT, not complete'}</div>
          <div data-testid="cost-total" className={`text-2xl font-bold ${e.complete ? 'text-neutral-100' : 'text-amber-300'}`}>{egp(e.total)} EGP</div>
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
        <div className="flex flex-col gap-2 text-xs text-neutral-300">
          <label className="flex items-center gap-2"><input type="checkbox" checked={pricing.heatPump ?? PRICING_DEFAULTS.heatPump} onChange={(ev) => set({ heatPump: ev.target.checked })} /> Cooling and heating units</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={pricing.inverter ?? PRICING_DEFAULTS.inverter} onChange={(ev) => set({ inverter: ev.target.checked })} /> Inverter units</label>
          <label className="flex items-center gap-2">Waste on sheet, insulation and pipe
            <input type="number" min={0} max={50} value={pricing.wastePct ?? PRICING_DEFAULTS.wastePct} onChange={(ev) => set({ wastePct: Math.min(50, Math.max(0, parseFloat(ev.target.value) || 0)) })} className={`${input} w-16 py-0.5`} /> %
          </label>
        </div>
        <div className="flex flex-col gap-2 ml-auto">
          <button className={button} onClick={() => downloadText(`HVAC_cost_${safeFileName(project.name)}.csv`, estimateCsv(e, project.name, today), 'text/csv')}><Download size={13} /> Cost estimate for Excel (CSV)</button>
          <button className={button} onClick={() => downloadText('HVAC_price_list.csv', priceListCsv(list), 'text/csv')}><Download size={13} /> Price list (CSV)</button>
          <button className={button} onClick={() => file.current?.click()}><Upload size={13} /> Load your price list</button>
          <input ref={file} type="file" accept=".csv" className="hidden" data-testid="price-file" onChange={(ev) => { void readList(ev.target.files?.[0]); ev.target.value = '' }} />
        </div>
      </div>

      {(e.warnings.length > 0 || message.length > 0) && (
        <ul className="text-[11px] rounded-xl px-4 py-2 border border-amber-800 text-amber-200 bg-amber-950/30 list-disc pl-7">
          {[...message, ...e.warnings].map((w, i) => <li key={`${i}${w}`}>{w}</li>)}
        </ul>
      )}

      <div className={card}>
        <div className="text-xs font-bold text-neutral-200 mb-2">Units and brands</div>
        <div className="flex flex-col gap-2">
          {e.offers.map(({ group, options, chosen }) => (
            <div key={group.key} className="flex flex-wrap items-center gap-2 text-xs text-neutral-300">
              <span className="w-64">{group.qty} x {group.model}, {(group.btuh / 12000).toFixed(1)} TR<span className="block text-[10px] text-neutral-500">{group.rooms.join(', ')}</span></span>
              {options.length > 0 ? (
                <select aria-label={`Market unit for ${group.model}`} value={chosen?.id} onChange={(ev) => set({ offers: { ...pricing.offers, [group.key]: ev.target.value } })} className={`${input} flex-1 min-w-72`}>
                  {options.map((m) => <option key={m.id} value={m.id}>{offerText(m)}</option>)}
                </select>
              ) : <span className="flex-1 text-red-300">No published price for this type and size</span>}
              <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">Your quotation per unit, without VAT
                <input type="number" min={0} value={pricing.quotes?.[group.key] ?? ''} onChange={(ev) => setKey('quotes', group.key, ev.target.value)} className={`${input} w-28`} />
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-xs text-neutral-300">
          <thead className="text-[10px] text-neutral-500 text-left">
            <tr><th className="py-1">Item</th><th>Unit</th><th className="text-right">Quantity</th><th className="text-right">Rate, EGP</th><th className="text-right">Low to high</th><th className="text-right pr-3">Amount, EGP</th><th>Price basis</th></tr>
          </thead>
          {sections.map((section) => (
            <tbody key={section}>
              <tr><td colSpan={7} className="pt-3 pb-1 font-bold text-neutral-200">{section}</td></tr>
              {e.lines.filter((l) => l.section === section).map((l) => (
                <tr key={l.key} className="border-t border-neutral-800">
                  <td className="py-1.5 pr-2">{l.item}</td>
                  <td>{l.unit}</td>
                  <td className="text-right tabular-nums">{l.qty.toLocaleString('en-US', { maximumFractionDigits: 1 })}</td>
                  <td className="text-right tabular-nums">
                    {l.section === 'Equipment' ? egp(l.rate) : <input aria-label={`Rate of ${l.item}`} type="number" min={0} placeholder={String(l.rate)} value={pricing.rates?.[l.key] ?? ''} onChange={(ev) => setKey('rates', l.key, ev.target.value)} className={`${input} w-20 py-0.5 text-right`} />}
                  </td>
                  <td className="text-right tabular-nums text-neutral-500">{l.kind === 'missing' ? '-' : `${egp(l.low)} to ${egp(l.high)}`}</td>
                  <td className="text-right tabular-nums pr-3">{l.kind === 'missing' ? '-' : egp(l.amount)}</td>
                  <td><span className={`px-1.5 py-0.5 rounded text-[10px] ${BADGE[l.kind][1]}`}>{BADGE[l.kind][0]}</span> <span className="text-[10px] text-neutral-500">{l.basis}{l.date ? `, ${l.date}` : ''}</span></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <div className={card}>
        <button className="text-xs font-bold text-neutral-200 cursor-pointer" aria-expanded={showList} onClick={() => setShowList(!showList)}>Price list: {list.length} prices, {new Set(list.map((m) => m.brand)).size} brands {showList ? '−' : '+'}</button>
        <p className="text-[11px] text-neutral-500 mt-1">Egypt, EGP. Shop prices include 14 % VAT and no installation; the estimate takes the VAT out and adds it once at the end. Prices change: confirm them with the supplier before you send an offer.</p>
        {showList && (
          <div className="max-h-96 overflow-auto mt-2">
            <table className="w-full text-xs text-neutral-300">
              <thead className="text-[10px] text-neutral-500 text-left"><tr>{['Brand', 'Model', 'Type', 'HP', 'Btu/h', 'Heating', 'Inverter', 'Price, EGP', 'Date', 'Source'].map((h) => <th key={h} className="py-1">{h}</th>)}</tr></thead>
              <tbody>
                {list.map((m) => (
                  <tr key={m.id} className="border-t border-neutral-800">
                    <td className="py-1">{m.brand}</td><td>{m.model}</td><td>{m.type}</td><td>{m.hp}</td><td>{egp(m.btuh)}</td><td>{m.heatPump ? 'Yes' : 'No'}</td><td>{m.inverter ? 'Yes' : 'No'}</td>
                    <td>{egp(m.low)}{m.high > m.low ? ` to ${egp(m.high)}` : ''}</td><td>{m.date}</td><td>{m.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
