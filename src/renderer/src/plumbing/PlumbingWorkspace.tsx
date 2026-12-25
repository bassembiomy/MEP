import React from 'react'
import { Check } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { ServiceCostPanel } from '../panels/ServiceCostPanel'
import { type PlStep, usePlumbingStore } from '../store/plumbingStore'
import { DesignStep } from './DesignStep'
import { DrawingsStep } from './DrawingsStep'
import { PlansStep } from './PlansStep'
import { ProjectStep } from './ProjectStep'

export const PlumbingWorkspace: React.FC = () => {
  const { project: p, design: d, step, setStep, setPricing, fileError } = usePlumbingStore()
  const placed = p.levels.reduce((a, l) => a + l.fixtures.length, 0)
  const fails = d.checks.filter((c) => c.status === 'FAIL').length
  const warns = d.checks.filter((c) => c.status === 'WARN').length
  const people = p.levels.some((l) => l.people > 0)
  const steps: { id: PlStep; title: string; info: string; done: boolean }[] = [
    { id: 'project', title: 'Project data', info: people ? `${d.storeys.length} floors, ${d.water.people} people` : 'Enter people per floor', done: people },
    { id: 'plans', title: 'Plans and fixtures', info: placed ? `${placed} fixtures, ${p.shafts.length} shafts` : 'Place fixtures and shafts', done: placed > 0 && p.shafts.length > 0 },
    { id: 'design', title: 'Design and checks', info: d.water.totalUnits === 0 ? 'After the fixtures' : fails ? `${fails} to correct` : warns ? `${warns} to review` : 'All checks passed', done: d.water.totalUnits > 0 && fails === 0 },
    { id: 'drawings', title: 'Drawings', info: 'DXF, DWG, package', done: false },
    { id: 'cost', title: 'Cost and prices', info: 'Quantities and rates', done: false }
  ]
  return (
    <main className="relative z-10 flex-1 flex flex-col gap-4 p-6">
      {fileError && <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">{fileError}</div>}
      <nav className="flex flex-wrap gap-2">
        {steps.map((st, i) => (
          <button key={st.id} data-testid={`pl-step-${st.id}`} aria-current={step === st.id ? 'step' : undefined} onClick={() => setStep(st.id)} className={`flex items-center gap-2 px-3 py-1.5 rounded-xl cursor-pointer text-left border ${step === st.id ? 'bg-cyan-950 border-cyan-700' : 'bg-neutral-900 border-neutral-800 hover:bg-neutral-800'}`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${st.done ? 'bg-emerald-600 text-white' : 'bg-neutral-800 text-neutral-300'}`}>{st.done ? <Check size={12} /> : i + 1}</span>
            <span><span className="block text-xs font-bold text-neutral-200">{st.title}</span><span className="block text-[11px] text-neutral-400">{st.info}</span></span>
          </button>
        ))}
      </nav>
      <ErrorBoundary key={step} area={steps.find((q) => q.id === step)!.title}>
        {step === 'project' ? <ProjectStep /> : step === 'plans' ? <PlansStep /> : step === 'design' ? <DesignStep /> : step === 'cost' ? <ServiceCostPanel disc="PLUMBING" name={p.name} pricing={p.pricing} save={setPricing} /> : <DrawingsStep />}
      </ErrorBoundary>
    </main>
  )
}
