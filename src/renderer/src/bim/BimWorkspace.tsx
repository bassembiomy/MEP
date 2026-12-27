import React, { Suspense, lazy, useMemo } from 'react'
import { BuildingTree } from '../components/BuildingTree'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { type BimSettings, type BimSources, fireUsed, hvacUsed, plumbingUsed } from '../engine/bim/bimLevels'
import type { BimModel } from '../engine/bim/bimTypes'
import { type ClashGroup, groupClashes } from '../engine/bim/clash'
import { card } from '../plumbing/plUi'
import { type BimStep, useBimStore } from '../store/bimStore'
import { BimCostStep } from './BimCostStep'
import { BimDrawingsStep } from './BimDrawingsStep'
import { LevelsStep } from './LevelsStep'
import { useBuilding } from './useBuilding'
import { Steps } from '../components/Tabs'
import { Working } from '../components/Working'

const ModelStep = lazy(() => import('./ModelStep').then((m) => ({ default: m.ModelStep })))
export interface BimData { src: BimSources; settings: BimSettings; model: BimModel; clashes: ClashGroup[]; /** The projects changed and a newer model is on its way. */ busy: boolean }

const none: ClashGroup[] = []
export const BimWorkspace: React.FC = () => {
  const { step, setStep, message } = useBimStore()
  const { src, settings, built, error, busy } = useBuilding('full')
  const clashes = useMemo(() => (built ? groupClashes(built.model, built.raw, settings.review, settings.clearance) : none), [built, settings.review, settings.clearance])
  const data = useMemo<BimData | null>(() => (built ? { src, settings, model: built.model, clashes, busy } : null), [built, src, settings, clashes, busy])
  if (!data) return (
    <main className="flex-1 p-4">
      {error && !busy ? <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">The model could not be built: {error}</div> : <Working text="Building the model of all services..." />}
    </main>
  )
  const { model } = data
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
    <main className="flex-1 flex flex-col gap-4 p-4">
      {message && <div role={message.bad ? 'alert' : 'status'} data-testid="bim-message" className={`text-xs rounded-xl px-4 py-3 border ${message.bad ? 'border-red-800 text-red-200 bg-red-950/40' : 'border-emerald-800 text-emerald-200 bg-emerald-950/40'}`}>{message.text}</div>}
      <Steps items={steps} active={step} onPick={setStep} prefix="bim-step">
        {busy && <Working small text="Updating the model" />}
      </Steps>
      <div className="flex flex-col lg:flex-row gap-4 items-stretch flex-1 min-w-0"><BuildingTree at="bim" className="lg:w-60 shrink-0 self-start w-full" /><div className="flex-1 min-w-0 flex flex-col gap-4">
      <ErrorBoundary key={step} area={steps.find((q) => q.id === step)!.title}>
        {step === 'levels' ? <LevelsStep data={data} />
          : !parts ? <div className={`${card} text-sm text-neutral-400 text-center`}>The model is made from your HVAC, Fire Fighting and Plumbing projects. Design at least one of them first, or open a building file.</div>
          : step === 'cost' ? <BimCostStep src={data.src} model={data.model} busy={busy} />
          : step === 'drawings' ? <BimDrawingsStep data={data} />
          : <Suspense fallback={<Working text="Opening the 3D view..." />}><ModelStep data={data} clashMode={step === 'clashes'} /></Suspense>}
      </ErrorBoundary>
      </div></div>
    </main>
  )
}
