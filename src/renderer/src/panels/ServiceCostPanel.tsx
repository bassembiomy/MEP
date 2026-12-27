import React, { useMemo, useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { PRICING_DEFAULTS } from '../engine/pricing/estimate'
import { estimateCsv, parseRateList, rateListCsv } from '../engine/pricing/priceCsv'
import { type ServiceDisc, estimateService } from '../engine/pricing/serviceEstimate'
import type { ServicePricing } from '../engine/pricing/servicePricing'
import { downloadText, safeFileName } from '../fire/download'
import { CostTable, CostTotals, button, card, input } from './costUi'
import { useBuilding } from '../bim/useBuilding'
import { Working } from '../components/Working'

/** Cost of the fire or plumbing work, from the parts of the building model. */
export const ServiceCostPanel: React.FC<{ disc: ServiceDisc; name: string; pricing?: ServicePricing; save: (p: ServicePricing) => void }> = ({ disc, name, pricing = {}, save }) => {
  const { built, busy } = useBuilding('parts')
  const e = useMemo(() => (built ? estimateService(built.model, disc, pricing) : null), [built, disc, pricing])
  const file = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string[]>([])
  const title = disc === 'FIRE' ? 'Fire fighting' : 'Plumbing'
  const today = new Date().toISOString().slice(0, 10)
  const set = (p: ServicePricing): void => save({ ...pricing, ...p })
  const setRate = (key: string, text: string): void => {
    const rates = { ...pricing.rates }
    const v = parseFloat(text)
    if (v >= 0) rates[key] = v
    else delete rates[key]
    set({ rates })
  }
  const readRates = async (f: File | undefined): Promise<void> => {
    if (!f) return
    const { rates, errors } = parseRateList(await f.text())
    if (Object.keys(rates).length) set({ rates: { ...pricing.rates, ...rates } })
    setMessage([`${Object.keys(rates).length} rates read from ${f.name}.`, ...errors.slice(0, 8)])
  }

  if (!e && busy) return <Working text="Counting the parts of the building..." />
  if (!e) return <div role="alert" className={`${card} text-xs text-red-200`}>The building model could not be made, so there are no quantities. Look at the Building Model tab for the reason.</div>
  if (e.lines.length === 0) return <div className={`${card} text-center text-neutral-400 text-xs`}>{disc === 'FIRE' ? 'Design the floor piping, the pump room or the standpipes first.' : 'Place the fixtures and shafts first.'} The price is taken from the parts of the building model.</div>
  return (
    <div className="flex flex-col gap-3" data-testid="service-cost">
      {busy && <Working small text="Updating the quantities" />}
      <div className={`${card} flex flex-wrap gap-6 items-start`}>
        <CostTotals e={e} pricing={pricing} set={set} />
        <label className="flex items-center gap-2 text-xs text-neutral-300">Waste on pipe
          <input type="number" min={0} max={50} value={pricing.wastePct ?? PRICING_DEFAULTS.wastePct} onChange={(ev) => set({ wastePct: Math.min(50, Math.max(0, parseFloat(ev.target.value) || 0)) })} className={`${input} w-16 py-0.5`} /> %
        </label>
        <div className="flex flex-col gap-2 ml-auto">
          <button className={button} onClick={() => downloadText(`${title.replace(' ', '_')}_cost_${safeFileName(name)}.csv`, estimateCsv(e, name, today, `${title} cost estimate`), 'text/csv')}><Download size={13} /> Cost estimate for Excel (CSV)</button>
          <button className={button} onClick={() => downloadText(`${title.replace(' ', '_')}_rates.csv`, rateListCsv(e), 'text/csv')}><Download size={13} /> Rate list to fill in (CSV)</button>
          <button className={button} onClick={() => file.current?.click()}><Upload size={13} /> Load your rates</button>
          <input ref={file} type="file" accept=".csv" className="hidden" data-testid="rate-file" onChange={(ev) => { void readRates(ev.target.files?.[0]); ev.target.value = '' }} />
        </div>
      </div>
      <ul className="text-[11px] rounded-xl px-4 py-2 border border-amber-800 text-amber-200 bg-amber-950/30 list-disc pl-7">
        {[...message, ...e.warnings].map((w, i) => <li key={`${i}${w}`}>{w}</li>)}
      </ul>
      <CostTable lines={e.lines} rates={pricing.rates} setRate={setRate} />
      <p className="text-[11px] text-neutral-500">EGP without VAT, supplied and in place. Pipe is measured along its centre line through the fittings, and the pipe rate holds the fittings and hangers.</p>
    </div>
  )
}
