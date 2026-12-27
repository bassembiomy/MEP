import React, { useMemo } from 'react'
import { Download } from 'lucide-react'
import type { BimSources } from '../engine/bim/bimLevels'
import type { BimModel } from '../engine/bim/bimTypes'
import { buildingCost } from '../engine/pricing/buildingCost'
import { buildingCostCsv } from '../engine/pricing/priceCsv'
import { downloadText, safeFileName } from '../fire/download'
import { button, card, egp } from '../panels/costUi'
import { useFireProtectionStore } from '../store/fireProtectionStore'
import { usePlumbingStore } from '../store/plumbingStore'

/** Price of all services of the building. Rates are entered in the tab of each discipline. */
export const BimCostStep: React.FC<{ src: BimSources; model: BimModel; busy?: boolean }> = ({ src, model, busy }) => {
  const today = new Date().toISOString().slice(0, 10)
  const c = useMemo(() => buildingCost(src, model, today), [src, model, today])
  const { setDiscipline, setActiveView } = useFireProtectionStore.getState()
  const go = (id: 'hvac' | 'fire' | 'plumbing'): void => {
    if (id === 'fire') setActiveView('cost')
    if (id === 'plumbing') usePlumbingStore.getState().setStep('cost')
    setDiscipline(id)
  }
  return (
    <div className="flex flex-col gap-3" data-testid="building-cost">
      <div className={`${card} flex flex-wrap gap-6 items-start`}>
        <div>
          <div className="text-[11px] text-neutral-400">{c.complete ? 'All services with VAT' : 'All services with VAT, not complete'}</div>
          <div data-testid="building-total" className={`text-2xl font-semibold ${c.complete ? 'text-neutral-100' : 'text-amber-300'}`}>{egp(c.total)} EGP</div>
          <div className="text-[11px] text-neutral-400 mt-1">Range without safety margin: {egp(c.low)} to {egp(c.high)}</div>
        </div>
        <button disabled={busy} className={`${button} ml-auto disabled:opacity-50`} onClick={() => downloadText(`Building_cost_${safeFileName(model.name)}.csv`, buildingCostCsv(c, model.name, today), 'text/csv')}><Download size={13} /> Bill of quantities of all services (CSV)</button>
      </div>
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-xs text-neutral-300">
          <thead className="text-[11px] text-neutral-500 text-left"><tr><th className="py-1">Discipline</th>{['Direct cost', 'Overhead, margin, profit', 'VAT', 'Total, EGP', 'On assumed rates'].map((h) => <th key={h} className="text-right">{h}</th>)}<th className="pl-4">State</th></tr></thead>
          <tbody>
            {c.parts.map(({ id, title, e }) => (
              <tr key={id} className="border-t border-neutral-800">
                <td className="py-2"><button className="text-blue-300 hover:underline cursor-pointer" onClick={() => go(id)}>{title}</button></td>
                {[e.direct.mid, e.net - e.direct.mid, e.vat, e.total].map((v, i) => <td key={i} className="text-right tabular-nums">{egp(v)}</td>)}
                <td className="text-right tabular-nums">{Math.round(e.assumedShare * 100)} %</td>
                <td className="pl-4">{e.complete ? 'Every item has a price' : `Without a price: ${e.lines.filter((l) => l.kind === 'missing').length}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="text-[11px] rounded-xl px-4 py-2 border border-amber-800 text-amber-200 bg-amber-950/30 list-disc pl-7">
        {c.parts.flatMap(({ title, e }) => e.warnings.map((w) => <li key={title + w}>{title}: {w}</li>))}
      </ul>
    </div>
  )
}
