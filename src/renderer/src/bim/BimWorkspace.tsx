import React, { Suspense, lazy, useMemo } from 'react'
import { Check } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { type BimSettings, type BimSources, fireUsed, hvacUsed, plumbingUsed } from '../engine/bim/bimLevels'
import type { BimModel } from '../engine/bim/bimTypes'
import { buildBimModel } from '../engine/bim/buildModel'
import { type ClashGroup, findClashes, groupClashes } from '../engine/bim/clash'
import { card } from '../plumbing/plUi'
import { type BimStep, bimSources, effectiveSettings, useBimStore } from '../store/bimStore'
import { useFireProjectStore } from '../store/fireProjectStore'
import { usePlumbingStore } from '../store/plumbingStore'
import { useProjectStore } from '../store/projectStore'
import { BimCostStep } from './BimCostStep'
import { BimDrawingsStep } from './BimDrawingsStep'
import { LevelsStep } from './LevelsStep'

const ModelStep = lazy(() => import('./ModelStep').then((m) => ({ default: m.ModelStep })))
export interface BimData { src: BimSources; settings: BimSettings; model: BimModel; clashes: ClashGroup[] }

/** The model follows the three projects: it is made again when one of them changes. */
function useBimData(): { data: BimData | null; error: string | null } {
  const h = useProjectStore()
  const fire = useFireProjectStore((s) => s.project)
  const plumbing = usePlumbingStore((s) => s.design)
  const own = useBimStore((s) => s.settings)
  const built = useMemo(() => {
    try {
      const src = bimSources()
      const settings = effectiveSettings(own, src)
      const model = buildBimModel(src, settings)
      return { src, settings, model, raw: findClashes(model, settings), error: null }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
    // the sources are read from the stores; reviews do not change the solids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [h.project, h.levels, h.zones, h.activeLevelId, h.dxfEntities, fire, plumbing, own.levels, own.shift, own.clearance, own.supports, own.offsets])
  const clashes = useMemo(() => (built.model ? groupClashes(built.model, built.raw!, own.review, own.clearance) : []), [built, own.review, own.clearance])
  return { data: built.model ? { src: built.src!, settings: built.settings!, model: built.model, clashes } : null, error: built.error }
}

export const BimWorkspace: React.FC = () => {
  const { step, setStep, message } = useBimStore()
  const { data, error } = useBimData()
  if (!data) return <main className="relative z-10 flex-1 p-6"><div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">The model could not be built: {error}</div></main>
  const { model, clashes, src } = data
  const used = [hvacUsed(src) && 'HVAC', fireUsed(src) && 'Fire', plumbingUsed(src) && 'Plumbing'].filter(Boolean)
  const open = clashes.filter((c) => c.status !== 'approved' && c.status !== 'resolved').length
  const fails = model.notes.filter((n) => n.status === 'FAIL').length
  const parts = model.elements.filter((e) => e.disc !== 'BUILDING').length
  const steps: { id: BimStep; title: string; info: string; done: boolean }[] = [
    { id: 'levels', title: 'Levels and heights', info: fails ? `${fails} without enough height` : `${model.levels.length} level${model.levels.length === 1 ? '' : 's'}`, done: used.length > 0 && fails === 0 },
    { id: 'model', title: '3D model', info: parts ? `${parts} parts, ${used.join(', ')}` : 'Empty', done: parts > 0 },
    { id: 'clashes', title: 'Clash test', info: open ? `${open} open` : parts ? 'No open clashes' : 'After the model', done: parts > 0 && open === 0 },
    { id: 'drawings', title: 'Drawings and export', info: '2D, 3D, IFC, reports', done: false },
    { id: 'cost', title: 'Cost of all services', info: 'HVAC, fire, plumbing', done: false }
  ]
  return (
    <main className="relative z-10 flex-1 flex flex-col gap-4 p-6">
      {message && <div role={message.bad ? 'alert' : 'status'} data-testid="bim-message" className={`text-xs rounded-xl px-4 py-3 border ${message.bad ? 'border-red-800 text-red-200 bg-red-950/40' : 'border-emerald-800 text-emerald-200 bg-emerald-950/40'}`}>{message.text}</div>}
      <nav className="flex flex-wrap gap-2">
        {steps.map((st, i) => (
          <button key={st.id} data-testid={`bim-step-${st.id}`} aria-current={step === st.id ? 'step' : undefined} onClick={() => setStep(st.id)} className={`flex items-center gap-2 px-3 py-1.5 rounded-xl cursor-pointer text-left border ${step === st.id ? 'bg-violet-950/50 border-violet-700' : 'bg-neutral-900/60 border-neutral-800 hover:bg-neutral-800'}`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${st.done ? 'bg-emerald-600 text-white' : 'bg-neutral-800 text-neutral-300'}`}>{st.done ? <Check size={12} /> : i + 1}</span>
            <span><span className="block text-xs font-bold text-neutral-200">{st.title}</span><span className="block text-[11px] text-neutral-400">{st.info}</span></span>
          </button>
        ))}
      </nav>
      <ErrorBoundary key={step} area={steps.find((q) => q.id === step)!.title}>
        {step === 'levels' ? <LevelsStep data={data} />
          : !parts ? <div className={`${card} text-sm text-neutral-400 text-center`}>The model is made from your HVAC, Fire Fighting and Plumbing projects. Design at least one of them first, or open a building file.</div>
          : step === 'cost' ? <BimCostStep src={data.src} model={data.model} />
          : step === 'drawings' ? <BimDrawingsStep data={data} />
          : <Suspense fallback={<div className={`${card} text-sm text-neutral-400 text-center`}>Opening the 3D view...</div>}><ModelStep data={data} clashMode={step === 'clashes'} /></Suspense>}
      </ErrorBoundary>
    </main>
  )
}
