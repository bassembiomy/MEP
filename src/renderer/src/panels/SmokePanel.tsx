import React from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { GARAGE_BASES, type GarageZone, STAIR_BASES, type SmokeCheck, type SmokeProject, type Stair, designGarage, designStair, newGarage, newStair } from '../engine/smoke/smokeControl'
import { indoorC, summerC } from '../engine/report/hvacReview'
import { Num, Pick, Text } from '../plumbing/plUi'
import { useCalmProject } from '../store/calmStore'
import { allLevels } from '../store/projectStore'
import { usePlumbingStore } from '../store/plumbingStore'
import { button, card } from './costUi'

const TONE = { PASS: 'text-emerald-300', WARN: 'text-amber-300', FAIL: 'text-red-300' }
const labels = <K extends string>(o: Record<K, { label: string }>): [K, string][] => (Object.keys(o) as K[]).map((k) => [k, o[k].label])
const grid = 'grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-5 gap-3'

const Result: React.FC<{ values: [string, string][]; checks: SmokeCheck[] }> = ({ values, checks }) => (
  <div className="border-t border-neutral-800 pt-3 flex flex-col gap-3">
    <dl className="flex flex-wrap gap-x-8 gap-y-2">{values.map(([k, v]) => <div key={k}><dt className="text-xs text-neutral-400">{k}</dt><dd className="text-sm font-semibold text-neutral-100">{v}</dd></div>)}</dl>
    <ul className="text-xs flex flex-col gap-1">{checks.map((c) => <li key={c.title} className="text-neutral-300"><strong className={TONE[c.status]}>{c.title}:</strong> {c.detail} <span className="text-neutral-400">({c.ref})</span></li>)}</ul>
  </div>
)

/** Garage ventilation with smoke clearance, and stair pressurization. */
export const SmokePanel: React.FC = () => {
  const s = useCalmProject()
  const { project } = s
  const levels = allLevels(s)
  const plumbing = usePlumbingStore((q) => q.project.levels)
  const smoke: SmokeProject = project.smoke ?? { garages: [], stairs: [] }
  const save = (n: Partial<SmokeProject>): void => s.setProject({ smoke: { ...smoke, ...n } })
  const id = (): string => crypto.randomUUID()
  const garage = (g: GarageZone, n: Partial<GarageZone>): void => save({ garages: smoke.garages.map((q) => (q.id === g.id ? { ...q, ...n } : q)) })
  const stair = (g: Stair, n: Partial<Stair>): void => save({ stairs: smoke.stairs.map((q) => (q.id === g.id ? { ...q, ...n } : q)) })
  const known = new Set(smoke.garages.map((g) => g.name))
  const found = plumbing.filter((l) => l.use === 'garage' && l.areaM2 > 0 && !known.has(l.name))
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button data-testid="add-garage" className={button} onClick={() => save({ garages: [...smoke.garages, newGarage(id(), smoke.garages.length + 1)] })}><Plus size={14} /> Garage</button>
        {found.length > 0 && <button data-testid="garages-from-plumbing" className={button} onClick={() => save({ garages: [...smoke.garages, ...found.map((l) => ({ ...newGarage(id(), 0), name: l.name, areaM2: l.areaM2, heightM: l.floorToFloor }))] })}><Plus size={14} /> {found.length} from Plumbing</button>}
        <button data-testid="add-stair" className={button} onClick={() => save({ stairs: [...smoke.stairs, newStair(id(), smoke.stairs.length + 1, Math.max(2, plumbing.reduce((a, l) => a + (l.count), 0)), 3.3, indoorC(project))] })}><Plus size={14} /> Stair</button>
        <p className="text-xs text-neutral-400">Metric units. Drag the fans on the plan. They go to sheet M-701, the 3D model, the cost, the report and the workbook. Confirm the limits with the local civil defence.</p>
      </div>
      {smoke.garages.map((g) => {
        const r = designGarage(g)
        const v = (n: number): string => `${n.toFixed(2)} m³/s`
        return (
          <section key={g.id} data-testid="garage" className={`${card} flex flex-col gap-3`}>
            <div className="flex items-end justify-between gap-3"><Text label="Garage" value={g.name} onChange={(name) => garage(g, { name })} /><button aria-label={`Delete ${g.name}`} className={button} onClick={() => save({ garages: smoke.garages.filter((q) => q !== g) })}><Trash2 size={14} /></button></div>
            <div className={grid}>
              <Num label="Floor area" unit="m²" value={g.areaM2} min={1} max={100000} onChange={(areaM2) => garage(g, { areaM2 })} />
              <Num label="Height" unit="m" value={g.heightM} min={2} max={10} step={0.1} onChange={(heightM) => garage(g, { heightM })} />
              <Pick label="Daily ventilation" value={g.basis} options={labels(GARAGE_BASES)} onChange={(basis) => garage(g, { basis })} />
              {g.basis === 'custom' && <Num label="Daily air changes per hour" value={g.dailyAch} min={0.5} max={30} step={0.5} onChange={(dailyAch) => garage(g, { dailyAch })} />}
              <Num label="Smoke air changes per hour" value={g.smokeAch} min={0} max={30} step={0.5} onChange={(smokeAch) => garage(g, { smokeAch })} />
              <Num label="Openings to outside" unit="m²" value={g.openingM2} min={0} max={100000} onChange={(openingM2) => garage(g, { openingM2 })} />
              <Num label="Exhaust fans" value={g.exhaustFans} min={1} max={20} onChange={(n) => garage(g, { exhaustFans: Math.round(n) })} />
              <Pick label="Level of the fans" value={g.levelId ?? ''} options={[['', 'Automatic'], ...levels.map((l): [string, string] => [l.id, l.name])]} onChange={(v) => garage(g, { levelId: v || undefined })} />
              <Num label="Fan pressure" unit="Pa" value={g.fanPa} min={50} max={2000} step={10} onChange={(fanPa) => garage(g, { fanPa })} />
              <label className="flex items-center gap-2 text-xs text-neutral-300 self-end pb-2"><input type="checkbox" checked={g.detectors} onChange={(e) => garage(g, { detectors: e.target.checked })} /> CO and NO₂ detectors</label>
            </div>
            <Result checks={r.checks} values={[['Daily', v(r.dailyM3s)], ['Smoke', v(r.smokeM3s)], [`Exhaust fans, ${g.exhaustFans}`, `${v(r.fanM3s)}, ${r.fanKw} kW each`], ['Supply', r.supplyM3s ? `${v(r.supplyM3s)} by fans, ${r.supplyFanKw} kW each` : 'By openings']]} />
          </section>
        )
      })}
      {smoke.stairs.map((q) => {
        const r = designStair(q, summerC(project))
        return (
          <section key={q.id} data-testid="stair" className={`${card} flex flex-col gap-3`}>
            <div className="flex items-end justify-between gap-3"><Text label="Stair" value={q.name} onChange={(name) => stair(q, { name })} /><button aria-label={`Delete ${q.name}`} className={button} onClick={() => save({ stairs: smoke.stairs.filter((x) => x !== q) })}><Trash2 size={14} /></button></div>
            <div className={grid}>
              <Num label="Storeys" value={q.storeys} min={1} max={150} onChange={(n) => stair(q, { storeys: Math.round(n) })} />
              <Num label="Storey height" unit="m" value={q.storeyM} min={2} max={10} step={0.1} onChange={(storeyM) => stair(q, { storeyM })} />
              <Num label="Doors per storey" value={q.doorsPerStorey} min={1} max={6} onChange={(n) => stair(q, { doorsPerStorey: Math.round(n) })} />
              <Pick label="Limits" value={q.basis} options={labels(STAIR_BASES)} onChange={(basis) => stair(q, { basis })} />
              {q.basis === 'nfpa92' && <label className="flex items-center gap-2 text-xs text-neutral-300 self-end pb-2"><input type="checkbox" checked={q.sprinklered} onChange={(e) => stair(q, { sprinklered: e.target.checked })} /> Sprinklered building</label>}
              {q.basis === 'custom' && <><Num label="Lowest pressure" unit="Pa" value={q.minPa} min={1} max={200} onChange={(minPa) => stair(q, { minPa })} /><Num label="Highest pressure" unit="Pa" value={q.maxPa} min={1} max={300} onChange={(maxPa) => stair(q, { maxPa })} /></>}
              <Num label="Open doors" value={q.openDoors} min={0} max={10} onChange={(n) => stair(q, { openDoors: Math.round(n) })} />
              <Num label="Air injection points" value={q.injections} min={1} max={100} onChange={(n) => stair(q, { injections: Math.round(n) })} />
              <Num label="Fan pressure" unit="Pa" value={q.fanPa} min={50} max={2000} step={10} onChange={(fanPa) => stair(q, { fanPa })} />
            </div>
            <details className="text-xs text-neutral-400">
              <summary className="cursor-pointer hover:text-neutral-200">Doors, walls and temperatures</summary>
              <div className={`${grid} pt-3`}>
                <Num label="Door width" unit="m" value={q.doorW} min={0.6} max={3} step={0.05} onChange={(doorW) => stair(q, { doorW })} />
                <Num label="Door height" unit="m" value={q.doorH} min={1.8} max={3} step={0.05} onChange={(doorH) => stair(q, { doorH })} />
                <Num label="Crack area of a closed door" unit="m²" value={q.crackM2} min={0.001} max={0.2} step={0.001} onChange={(crackM2) => stair(q, { crackM2 })} />
                <Num label="Door closer" unit="N" value={q.closerN} min={5} max={105} onChange={(closerN) => stair(q, { closerN })} />
                <Num label="Knob to door edge" unit="m" value={q.knobM} min={0} max={0.3} step={0.01} onChange={(knobM) => stair(q, { knobM })} />
                <Num label="Air speed at open doors" unit="m/s" value={q.openVelocity} min={0} max={3} step={0.05} onChange={(openVelocity) => stair(q, { openVelocity })} />
                <Pick label="Tightness of the walls" value={q.tightness} options={[['tight', 'Tight'], ['average', 'Average'], ['loose', 'Loose']]} onChange={(tightness) => stair(q, { tightness })} />
                <Num label="Stair wall per storey" unit="m²" value={q.wallM2} min={1} max={1000} onChange={(wallM2) => stair(q, { wallM2 })} />
                <Num label="Outside wall per storey" unit="m²" value={q.facadeM2} min={1} max={10000} onChange={(facadeM2) => stair(q, { facadeM2 })} />
                <Num label="Winter outdoor" unit="°C" value={q.winterC} min={-40} max={30} onChange={(winterC) => stair(q, { winterC })} />
                <Num label="Indoor" unit="°C" value={q.indoorC} min={10} max={35} onChange={(n) => stair(q, { indoorC: n })} />
              </div>
            </details>
            <Result checks={r.checks} values={[['Fan', `${r.fanM3s.toFixed(2)} m³/s, ${r.fanKw} kW`], ['Leakage', `${r.leakM3s.toFixed(2)} m³/s`], ['Open doors', `${r.openM3s.toFixed(2)} m³/s`], ['Pressure', `${r.minPa.toFixed(0)} to ${r.maxPa.toFixed(0)} Pa`], ['Relief damper', `${r.reliefM2.toFixed(2)} m²`]]} />
          </section>
        )
      })}
      {smoke.garages.length + smoke.stairs.length === 0 && <p className={`${card} text-xs text-neutral-400`}>Add a garage or a stair to size its fans and check it against the code.</p>}
    </div>
  )
}
