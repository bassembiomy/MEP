import React from 'react'
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import { withFreeShafts } from '../engine/plumbing/clearStacks'
import { range } from '../engine/plumbing/design'
import { usePlumbingStore } from '../store/plumbingStore'
import { card } from './plUi'

const KIND = { 'roof-booster': 'Roof booster', gravity: 'Gravity from the roof tank', booster: 'Booster from the ground tank' } as const
const ICON = { PASS: <CheckCircle2 size={15} className="text-emerald-500" />, WARN: <AlertTriangle size={15} className="text-amber-400" />, FAIL: <XCircle size={15} className="text-red-500" /> }

export const DesignStep: React.FC = () => {
  const d = usePlumbingStore((s) => s.design)
  if (d.water.totalUnits === 0) return <div className={`${card} text-sm text-neutral-400 text-center`}>Enter fixtures as numbers in Project data, or place them on the plans.</div>
  const order = { FAIL: 0, WARN: 1, PASS: 2 }
  const checks = [...d.checks].sort((a, b) => order[a.status] - order[b.status])
  return (
    <div className="flex flex-col gap-4">
      <section className={card}>
        <h2 className="text-sm font-semibold text-neutral-200 mb-2">Checks</h2>
        <ul className="flex flex-col gap-1.5" data-testid="pl-checks">
          {checks.map((c, i) => (
            <li key={i} data-status={c.status} className="flex gap-2 text-xs">
              <span className="shrink-0 mt-0.5" aria-label={c.status}>{ICON[c.status]}</span>
              <span><strong className="text-neutral-200">{c.title}</strong> <span className="text-neutral-400">{c.detail}</span> {c.ref && <span className="text-neutral-500">{c.ref}</span>}
                {c.fix === 'shafts' && <button data-testid="pl-free-shafts" className="ml-2 rounded-md bg-amber-600 px-2 py-0.5 font-semibold text-white hover:bg-amber-500" onClick={() => usePlumbingStore.getState().change(withFreeShafts)}>Move to the free place</button>}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className={`${card} overflow-x-auto`}>
        <h2 className="text-sm font-semibold text-neutral-200 mb-2">Pressure zones</h2>
        <table className="w-full text-xs text-neutral-300" data-testid="pl-zones">
          <thead><tr className="text-left text-[11px] text-neutral-400">{['Zone', 'Supply', 'Floors', 'Flow, L/s', 'Highest static, bar', 'Lowest flow pressure, bar', 'Pumps'].map((t) => <th key={t} className="py-1 pr-4 font-semibold">{t}</th>)}</tr></thead>
          <tbody>
            {[...d.water.zones].reverse().map((z) => (
              <tr key={z.tag} className="border-t border-neutral-800">
                <td className="py-1.5 pr-4 font-semibold">{z.tag}</td><td className="pr-4">{KIND[z.kind]}</td><td className="pr-4">{range(d, z.storeys)}</td>
                <td className="pr-4">{z.flow.toFixed(2)}</td><td className="pr-4">{Math.max(...z.pressures.map((q) => q.staticBar)).toFixed(2)}</td><td className="pr-4">{Math.min(...z.pressures.map((q) => q.residualBar)).toFixed(2)}</td>
                <td>{z.pumps ? `${z.pumps.duty} + ${z.pumps.standby} standby, ${z.pumps.flowEach.toFixed(2)} L/s at ${z.pumps.headM.toFixed(0)} m, ${z.pumps.motorKw} kW` : 'None'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="md:columns-2 gap-4">
        {d.calc.filter((c) => !c.title.startsWith('Pressure zone')).map((c) => (
          <section key={c.title} className={`${card} mb-4 break-inside-avoid`}>
            <h2 className="text-sm font-semibold text-neutral-200 mb-2">{c.title}</h2>
            <table className="w-full text-xs"><tbody>
              {c.rows.map((r, i) => <tr key={i} className="border-t border-neutral-800 align-top"><td className="py-1 pr-3 text-neutral-300">{r.item}<span className="block text-[11px] text-neutral-500">{r.basis}</span></td><td className="py-1 text-neutral-200 text-right">{r.value}</td></tr>)}
            </tbody></table>
          </section>
        ))}
      </div>
    </div>
  )
}
