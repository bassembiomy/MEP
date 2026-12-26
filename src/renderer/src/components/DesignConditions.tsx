import React from 'react'
import { type ProjectMetadata, useProjectStore } from '../store/projectStore'

const box = 'h-8 rounded-lg bg-neutral-950 border border-neutral-800 px-2 text-xs text-neutral-100 focus:border-blue-500 focus:outline-none'
/** Project name and outdoor and indoor conditions of the HVAC design. */
export const DesignConditions: React.FC = () => {
  const project = useProjectStore((s) => s.project)
  const setProject = useProjectStore((s) => s.setProject)
  const deg = project.units === 'imperial' ? '°F' : '°C'
  const num = (label: string, unit: string, value: number | undefined, set: (v: string) => Partial<ProjectMetadata>, extra: { placeholder?: string; aria?: string } = {}): React.JSX.Element => (
    <label className="flex items-center gap-2 text-xs text-neutral-400 whitespace-nowrap">
      {label}
      <span className="relative">
        <input type="number" aria-label={extra.aria} placeholder={extra.placeholder} value={value ?? ''} onChange={(e) => setProject(set(e.target.value))} className={`${box} w-20 pr-7`} />
        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-neutral-500 pointer-events-none">{unit}</span>
      </span>
    </label>
  )
  return (
    <section aria-label="Design conditions" className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-2 bg-neutral-900 border-b border-neutral-800">
      <label className="flex items-center gap-2 text-xs text-neutral-400">Project<input type="text" value={project.name} onChange={(e) => setProject({ name: e.target.value })} className={`${box} w-56`} /></label>
      {num('Outdoor dry bulb', deg, project.outdoorDb, (v) => ({ outdoorDb: parseFloat(v) || 0 }))}
      {num('Outdoor wet bulb', deg, project.outdoorWb, (v) => ({ outdoorWb: v === '' ? undefined : parseFloat(v) }), { placeholder: '-', aria: 'Design outdoor wet bulb' })}
      {num('Indoor dry bulb', deg, project.indoorDb, (v) => ({ indoorDb: parseFloat(v) || 0 }))}
      {num('Indoor humidity', '%', project.indoorRh, (v) => ({ indoorRh: v === '' ? undefined : parseFloat(v) }), { placeholder: '50', aria: 'Design indoor relative humidity' })}
    </section>
  )
}
