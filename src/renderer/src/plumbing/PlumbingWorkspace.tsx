import React from 'react'
import { Steps } from '../components/Tabs'
import { BuildingTree } from '../components/BuildingTree'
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
    <main className="flex-1 flex flex-col gap-4 p-4">
      {fileError && <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">{fileError}</div>}
      <Steps items={steps} active={step} onPick={setStep} prefix="pl-step" />
      <div className="flex flex-col lg:flex-row gap-4 items-stretch flex-1 min-w-0"><BuildingTree at="plumbing" className="lg:w-60 shrink-0 self-start w-full" /><div className="flex-1 min-w-0 flex flex-col gap-4">
      <ErrorBoundary key={step} area={steps.find((q) => q.id === step)!.title}>
        {step === 'project' ? <ProjectStep /> : step === 'plans' ? <PlansStep /> : step === 'design' ? <DesignStep /> : step === 'cost' ? <ServiceCostPanel disc="PLUMBING" name={p.name} pricing={p.pricing} save={setPricing} /> : <DrawingsStep />}
      </ErrorBoundary>
      </div></div>
    </main>
  )
}
