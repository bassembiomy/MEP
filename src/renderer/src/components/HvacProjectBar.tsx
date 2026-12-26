import React, { useMemo, useState } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { Steps } from './Tabs'
import { allLevels, useProjectStore } from '../store/projectStore'
import { useCalmProject } from '../store/calmStore'
import { unitsOf } from '../engine/hvacDrawing/tags'
import { DEFAULT_U_VALUES } from '../engine/knowledgeBase'
import { U_SI_PER_IP } from '../engine/units'
import { lacksReturn } from '../engine/hvacEdit/returnPath'
import type { Mass } from '../engine/loadCalc'
import type { ProjectMetadata } from '../store/projectStore'

const positive = (v: string): number | undefined => (parseFloat(v) > 0 ? parseFloat(v) : undefined)

const input = 'bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-neutral-200 focus:border-blue-600 focus:outline-none'

/** Work steps with their state, and the levels of the building. */
export const HvacProjectBar: React.FC = () => {
  const s = useCalmProject()
  const [tried, setTried] = useState('')
  const [showInfo, setShowInfo] = useState(false)
  const levels = allLevels(s)
  const rooms = levels.flatMap((l) => l.zones)
  const open = rooms.filter((z) => unitsOf(z).length === 0).length
  const { project } = s
  const lacking = useMemo(() => rooms.filter((z) => lacksReturn(z, project)), [s.zones, s.levels, project]) // eslint-disable-line react-hooks/exhaustive-deps
  const names = lacking.map((z) => z.id).join()
  const active = levels.find((l) => l.id === s.activeLevelId)!
  const { setProject, setReturnAir } = s
  const metric = project.units === 'metric'
  const setBuilding = (b: NonNullable<ProjectMetadata['building']>): void => setProject({ building: { ...project.building, ...b } })

  const steps: { id: string; title: string; info: string; done: boolean; go: () => void }[] = [
    { id: 'data', title: 'Project data', info: project.outdoorWb === undefined ? 'Wet bulb not entered' : project.location || 'Location not entered', done: project.outdoorWb !== undefined && !!project.location, go: () => setShowInfo(!showInfo) },
    { id: 'plan', title: 'Floor plan', info: s.underlay ? s.underlay.fileName : 'Optional: DXF or DWG', done: !!s.underlay, go: () => document.getElementById('underlay-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) },
    { id: 'rooms', title: 'Rooms', info: rooms.length ? `${rooms.length} rooms` : 'Draw the first room', done: rooms.length > 0, go: () => (s.zones.length ? s.setActiveTab('rooms') : s.setDrawMode('polyline')) },
    { id: 'design', title: 'Design', info: rooms.length === 0 ? 'After the rooms' : open ? `${open} rooms to design` : 'All rooms designed', done: rooms.length > 0 && open === 0, go: () => s.setActiveTab('rooms') },
    { id: 'drawings', title: 'Drawings', info: 'DXF, DWG, package', done: false, go: () => s.setActiveTab('drawings') }
  ]

  return (
    <div className="flex flex-col gap-3">
      <Steps items={steps} active={showInfo ? 'data' : undefined} onPick={(id) => steps.find((q) => q.id === id)!.go()} prefix="hvac-step" />
      {lacking.length > 0 && (
        <div role="status" data-testid="return-missing" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-700/50 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          {tried === names
            ? <span>No way for a return duct in {lacking.slice(0, 4).map((z) => z.name).join(', ')}{lacking.length > 4 ? ` and ${lacking.length - 4} more` : ''}. The air returns through the ceiling void. A smaller unit, unlocked parts or another unit place can make room for a duct.</span>
            : <>
                <span>{lacking.length === 1 ? '1 room has' : `${lacking.length} rooms have`} no complete return air.</span>
                <button className="rounded-md bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-500" data-testid="return-complete" onClick={() => { s.completeReturns(); const now = useProjectStore.getState(); setTried(allLevels(now).flatMap((l) => l.zones).filter((z) => lacksReturn(z, now.project)).map((z) => z.id).join()) }}>Draw the return air</button>
              </>}
        </div>
      )}
      {showInfo && (
        <div className="flex flex-wrap gap-3 text-[11px] text-neutral-400">
          {([['number', 'Project number'], ['designer', 'Drawn by'], ['location', 'Location']] as const).map(([k, title]) => (
            <label key={k} className="flex flex-col gap-1">
              {title}
              <input value={project[k] ?? ''} onChange={(e) => setProject({ [k]: e.target.value })} className={`${input} w-40`} />
            </label>
          ))}
          <label className="flex flex-col gap-1">
            Return air
            <select value={project.returnAir ?? 'ducted'} onChange={(e) => setReturnAir(e.target.value as 'ducted' | 'plenum')} className={`${input} w-52`} data-testid="return-air">
              <option value="ducted">Ducted to every return grille</option>
              <option value="plenum">Ceiling void (plenum) return</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Altitude, m
            <input type="number" min={0} max={4000} step={10} placeholder="0" data-testid="altitude" value={project.altitude ?? ''} onChange={(e) => setProject({ altitude: e.target.value === '' ? undefined : Math.min(4000, Math.max(0, parseFloat(e.target.value) || 0)) })} className={`${input} w-24`} />
          </label>
          <label className="flex flex-col gap-1">
            Latitude, degrees north
            <input type="number" min={0} max={65} placeholder="30" value={project.latitude ?? ''} onChange={(e) => setProject({ latitude: e.target.value === '' ? undefined : Math.min(65, Math.max(0, parseFloat(e.target.value) || 0)) })} className={`${input} w-28`} />
          </label>
          {([['uWall', 'Wall U', DEFAULT_U_VALUES.wall], ['uRoof', 'Roof U', DEFAULT_U_VALUES.roof], ['uGlass', 'Glass U', DEFAULT_U_VALUES.glass]] as const).map(([k, title, ip]) => (
            <label key={k} className="flex flex-col gap-1">
              {title}, {metric ? 'W/m²·K' : 'Btu/h·ft²·°F'}
              <input type="number" min={0.01} step={0.05} placeholder={(ip * (metric ? U_SI_PER_IP : 1)).toFixed(2)} value={project.building?.[k] ?? ''} onChange={(e) => setBuilding({ [k]: positive(e.target.value) })} className={`${input} w-24`} />
            </label>
          ))}
          <label className="flex flex-col gap-1">
            Daily range, {metric ? '°C' : '°F'}
            <input type="number" min={1} step={0.5} placeholder={metric ? '11.1' : '20'} value={project.building?.dailyRange ?? ''} onChange={(e) => setBuilding({ dailyRange: positive(e.target.value) })} className={`${input} w-24`} />
          </label>
          <label className="flex flex-col gap-1">
            Walls and roof
            <select value={project.building?.mass ?? 'medium'} onChange={(e) => setBuilding({ mass: e.target.value as Mass })} className={`${input} w-28`}>
              <option value="light">Light</option>
              <option value="medium">Medium</option>
              <option value="heavy">Heavy</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Outside colour
            <select value={project.building?.finish ?? 'dark'} onChange={(e) => setBuilding({ finish: e.target.value as 'dark' | 'light' })} className={`${input} w-28`}>
              <option value="dark">Dark / dusty</option>
              <option value="light">Light, kept clean</option>
            </select>
          </label>
          <span className="self-end pb-2">Design temperatures and humidity are at the top of the window.</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {levels.map((l) => (
          <button key={l.id} onClick={() => s.setActiveLevel(l.id)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${l.id === active.id ? 'bg-blue-600 text-white' : 'bg-neutral-950 text-neutral-400 hover:text-neutral-200'}`}>
            {l.name} <span className="font-normal opacity-70">({l.zones.length})</span>
          </button>
        ))}
        <button data-testid="add-level" onClick={s.addLevel} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-neutral-300 bg-neutral-950 hover:bg-neutral-850 cursor-pointer"><Plus size={13} /> Level</button>
        <button data-testid="copy-level" title="New level above with the same rooms, design and floor plan" onClick={s.copyLevel} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-neutral-300 bg-neutral-950 hover:bg-neutral-850 cursor-pointer"><Copy size={13} /> Copy level</button>
        <div className="flex-1" />
        <input aria-label="Level name" value={active.name} onChange={(e) => s.updateLevel(active.id, { name: e.target.value })} className={`${input} w-36`} />
        <label className="text-[11px] text-neutral-400 flex items-center gap-1.5">
          Elevation, m
          <input key={active.id} type="number" step={0.1} defaultValue={active.elevation} onBlur={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v !== active.elevation) s.updateLevel(active.id, { elevation: v }) }} className={`${input} w-20`} />
        </label>
        {levels.length > 1 && (
          <button aria-label="Delete level" title="Delete level" onClick={() => { if (active.zones.length === 0 || window.confirm(`Delete ${active.name} and its ${active.zones.length} rooms? This cannot be undone.`)) s.deleteLevel(active.id) }} className="p-2 rounded-lg text-neutral-500 hover:text-red-400 bg-neutral-950 cursor-pointer"><Trash2 size={13} /></button>
        )}
      </div>
    </div>
  )
}
