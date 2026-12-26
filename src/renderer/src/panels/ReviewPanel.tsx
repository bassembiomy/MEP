import React, { useEffect, useState } from 'react'
import { FileSpreadsheet, FileText } from 'lucide-react'
import { Working } from '../components/Working'
import { type HvacReview, type ReviewItem, reviewHvac } from '../engine/report/hvacReview'
import { hvacCalcReport, hvacWorkbook, workbookBytes } from '../engine/report/hvacReport'
import { verification } from '../engine/report/verification'
import { downloadBytes, downloadText, safeFileName } from '../fire/download'
import { useCalmProject } from '../store/calmStore'
import { allLevels } from '../store/projectStore'
import { button, card } from './costUi'

const TONE: Record<ReviewItem['status'], [string, string]> = { FAIL: ['To correct', 'text-red-300'], WARN: ['To complete or confirm', 'text-amber-300'], PASS: ['Passed', 'text-emerald-300'] }

/** What to finish before the project is issued, with the calculation report and the Excel workbook. */
export const ReviewPanel: React.FC = () => {
  const s = useCalmProject()
  const { project } = s
  const levels = allLevels(s)
  const [made, setMade] = useState<{ of: unknown[]; review: HvacReview } | null>(null)
  const [error, setError] = useState('')
  const deps = [project, s.zones, s.levels]
  useEffect(() => {
    // after the page has shown its state: a large building takes a moment
    const t = setTimeout(() => setMade({ of: deps, review: reviewHvac(project, levels) }), 30)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  if (!made) return <Working text="Checking the project..." />
  const { items, entered } = made.review
  const file = `M_${safeFileName(project.name)}_calculations`
  const count = (k: ReviewItem['status']): number => items.filter((i) => i.status === k).length
  const checks = verification()
  const agreed = checks.filter((v) => v.ok).length
  return (
    <div className="flex flex-col gap-4">
      <section className={`${card} flex flex-wrap items-center gap-x-8 gap-y-3`}>
        <div data-testid="review-entered"><div className="text-2xl font-semibold text-neutral-100">{Math.round(entered * 100)} %</div><div className="text-xs text-neutral-400">of the inputs entered, the rest assumed</div></div>
        {(['FAIL', 'WARN', 'PASS'] as const).map((k) => <div key={k}><div className={`text-2xl font-semibold ${TONE[k][1]}`}>{count(k)}</div><div className="text-xs text-neutral-400">{TONE[k][0]}</div></div>)}
        <div className="flex flex-wrap gap-2 ml-auto">
          <button data-testid="calc-report" className={button} onClick={() => downloadText(`${file}.html`, hvacCalcReport(project, levels), 'text/html')}><FileText size={14} /> Calculation report</button>
          <button data-testid="calc-excel" className={button} onClick={() => { setError(''); void workbookBytes(hvacWorkbook(project, levels)).then((b) => downloadBytes(`${file}.xlsx`, b)).catch((e: Error) => setError(`The Excel file was not made: ${e.message}`)) }}><FileSpreadsheet size={14} /> Excel workbook</button>
        </div>
        {error && <p role="alert" className="w-full text-xs text-red-300">{error}</p>}
      </section>
      {(['FAIL', 'WARN', 'PASS'] as const).map((k) => count(k) > 0 && (
        <details key={k} open={k !== 'PASS'} className={card}>
          <summary className={`cursor-pointer text-sm font-semibold ${TONE[k][1]}`}>{TONE[k][0]} ({count(k)})</summary>
          <table className="w-full text-xs mt-3">
            <tbody>
              {items.filter((i) => i.status === k).map((i, n) => (
                <tr key={n} className="border-t border-neutral-800 align-top">
                  <td className="py-2 pr-4 text-neutral-400 whitespace-nowrap">{i.group}</td>
                  <td className="py-2 pr-4 text-neutral-200">{i.title}</td>
                  <td className="py-2 pr-4 text-neutral-300">{i.detail}</td>
                  <td className="py-2 text-neutral-400">{i.ref}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}
      <details className={card}>
        <summary className="cursor-pointer text-sm font-semibold text-neutral-200">Program against published examples: {agreed} of {checks.length} agree</summary>
        <p className="text-xs text-neutral-400 mt-2">Moist air, altitude and stair pressurization. Room loads and duct sizes are not covered by this table.</p>
        <table className="w-full text-xs mt-3 text-left">
          <thead><tr className="text-neutral-400">{['Example', 'Published', 'Program', 'Unit', 'Source'].map((h) => <th key={h} className="py-1.5 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody>{checks.map((v) => <tr key={v.item} className="border-t border-neutral-800"><td className="py-1.5 pr-4">{v.item}</td><td className="pr-4">{v.published}</td><td className={`pr-4 ${v.ok ? 'text-emerald-300' : 'text-red-300'}`}>{v.program.toFixed(v.unit === 'm³/kg' ? 3 : 2)}</td><td className="pr-4">{v.unit}</td><td className="text-neutral-400">{v.source}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  )
}
