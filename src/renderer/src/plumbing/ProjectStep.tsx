import React, { useState } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { CODES, FIXTURES, LITRES, PUBLIC } from '../engine/plumbing/codes'
import { countsOf } from '../engine/plumbing/floors'
import type { CodeId, FixtureType, Occupancy, PlLevel } from '../engine/plumbing/plTypes'
import { usePlumbingStore } from '../store/plumbingStore'
import { Num, Pick, Text, btn, card, input } from './plUi'

const OCC: [Occupancy, string][] = [['residential', 'Residential'], ['hotel', 'Hotel'], ['office', 'Offices'], ['hospital', 'Hospital'], ['school', 'School'], ['mall', 'Shops / mall']]
const QTY: FixtureType[] = ['wc', 'wcv', 'urinal', 'lav', 'shower', 'bath', 'bidet', 'sink', 'dw', 'wm', 'mop', 'hose', 'df', 'fd']
const th = 'text-left font-semibold text-[11px] text-neutral-400 px-1.5 py-1'

export const ProjectStep: React.FC = () => {
  const s = usePlumbingStore()
  const { project: p, setInfo, setSettings: set, updateLevel } = s
  const q = p.settings
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const code = CODES[p.code]
  return (
    <div className="flex flex-col gap-4">
      <section className={`${card} grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3`}>
        <Text label="Project name" value={p.name} onChange={(name) => setInfo({ name })} />
        <Text label="Project number" value={p.number} onChange={(number) => setInfo({ number })} />
        <Text label="Drawn by" value={p.designer} onChange={(designer) => setInfo({ designer })} />
        <Text label="Location" value={p.location} onChange={(location) => setInfo({ location })} />
        <Pick<CodeId> label="Code" value={p.code} options={(Object.keys(CODES) as CodeId[]).map((k) => [k, CODES[k].title] as const)} onChange={(v) => setInfo({ code: v })} />
        <Pick<Occupancy> label="Building" value={p.occupancy} options={OCC} onChange={(occupancy) => {
          s.change((r) => ({ ...r, occupancy, settings: { ...r.settings, litresPerPerson: r.settings.litresPerPerson === LITRES[r.occupancy] ? LITRES[occupancy] : r.settings.litresPerPerson, hot: occupancy === 'hotel' || occupancy === 'hospital' ? 'central' : r.settings.hot }, levels: r.levels.map((l) => (l.publicUse === PUBLIC[r.occupancy] ? { ...l, publicUse: PUBLIC[occupancy] } : l)) }))
        }} />
        {code.tables === null && <Pick label="Tables used" value={q.tables} options={[['IPC', 'IPC 2021'], ['UPC', 'UPC 2021']] as const} onChange={(tables) => set({ tables })} />}
        {code.note && <p className="col-span-full text-xs text-amber-200 bg-amber-950/30 border border-amber-900 rounded-lg px-3 py-2">{code.note}</p>}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h2 className="text-sm font-semibold text-neutral-200 mr-auto">Levels</h2>
          <button data-testid="pl-add-basement" className={btn} onClick={() => s.addLevel('below')}><Plus size={13} /> Basement</button>
          <button data-testid="pl-add-floor" className={btn} onClick={() => s.addLevel('above')}><Plus size={13} /> Floor</button>
          {!p.levels.some((l) => l.use === 'roof') && <button className={btn} onClick={() => s.addLevel('above', 'roof')}><Plus size={13} /> Roof</button>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr><th className={th}>Name</th><th className={th}>Use</th><th className={th}>Equal floors</th><th className={th}>Height, m</th><th className={th}>People per floor</th><th className={th}>Area, m²</th><th className={th}>Public toilets</th><th className={th}>Fixtures per floor</th><th /></tr></thead>
            <tbody>
              {[...p.levels].reverse().map((l) => <LevelRow key={l.id} l={l} open={open === l.id} toggle={() => setOpen(open === l.id ? null : l.id)} update={(v) => updateLevel(l.id, v)} />)}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-neutral-500 mt-2">Fixtures can be entered here as numbers, or placed on the plans in the next step. Placed fixtures replace the numbers.</p>
      </section>

      <section className={card}>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
          <Pick label="Water supply" value={q.supply} options={[['roof-tank', 'Ground and roof tank'], ['booster', 'Ground tank and boosters']] as const} onChange={(supply) => set({ supply })} />
          <Pick label="Hot water" value={q.hot} options={[['local', 'Electric heaters'], ['central', 'Central plant'], ['none', 'None']] as const} onChange={(hot) => set({ hot })} />
          <Pick label="Drainage" value={q.drainage} options={[['single', 'One stack, soil and waste'], ['two-pipe', 'Separate soil and waste']] as const} onChange={(drainage) => set({ drainage })} />
          <Pick label="Water pipe" value={q.pipe} options={[['ppr', 'PPR'], ['copper', 'Copper'], ['steel', 'Galvanised steel']] as const} onChange={(pipe) => set({ pipe })} />
          <Num label="Water per person" unit="L/day" value={q.litresPerPerson} min={1} max={2000} onChange={(litresPerPerson) => set({ litresPerPerson })} />
          <Num label="Storage" unit="days" value={q.storageDays} min={0.25} max={10} step={0.25} onChange={(storageDays) => set({ storageDays })} />
        </div>
        <button className="mt-3 text-xs text-cyan-400 cursor-pointer" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide detailed settings' : 'Detailed settings: pressure, tanks, rain, garage, sewer'}</button>
        {more && (
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3 mt-3">
            <Num label="Highest static pressure" unit="bar" value={q.maxStaticBar} min={2.5} max={5.5} step={0.1} onChange={(maxStaticBar) => set({ maxStaticBar })} />
            <Num label="Cold water velocity" unit="m/s" value={q.coldVelocity} min={0.5} max={2.4} step={0.1} onChange={(coldVelocity) => set({ coldVelocity })} />
            <Num label="Hot water velocity" unit="m/s" value={q.hotVelocity} min={0.5} max={2.4} step={0.1} onChange={(hotVelocity) => set({ hotVelocity })} />
            <Num label="Roof tank share" unit="%" value={q.roofShare * 100} min={10} max={100} step={5} onChange={(v) => set({ roofShare: v / 100 })} />
            <Num label="Roof tank above roof" unit="m" value={q.roofTankStand} max={10} step={0.5} onChange={(roofTankStand) => set({ roofTankStand })} />
            <Num label="Roof tank filling time" unit="h" value={q.fillHours} min={0.5} max={24} step={0.5} onChange={(fillHours) => set({ fillHours })} />
            <Num label="Fire water in the tank" unit="m³" value={q.fireReserveM3} onChange={(fireReserveM3) => set({ fireReserveM3 })} />
            <Num label="Cold water temperature" unit="°C" value={q.coldTemp} min={1} max={40} onChange={(coldTemp) => set({ coldTemp })} />
            <Num label="Hot water temperature" unit="°C" value={q.hotTemp} min={45} max={80} onChange={(hotTemp) => set({ hotTemp })} />
            <Num label="Rainfall" unit="mm/h" value={q.rainfall} max={400} onChange={(rainfall) => set({ rainfall })} />
            <Num label="Area of a roof drain" unit="m²" value={q.roofDrainArea} min={20} onChange={(roofDrainArea) => set({ roofDrainArea })} />
            <Num label="Area of a garage drain" unit="m²" value={q.garageDrainArea} min={20} onChange={(garageDrainArea) => set({ garageDrainArea })} />
            <Num label="Garage drainage flow" unit="L/s" value={q.garageFlow} min={0.5} max={200} step={0.5} onChange={(garageFlow) => set({ garageFlow })} />
            <Num label="Open ramp area" unit="m²" value={q.rampArea} onChange={(rampArea) => set({ rampArea })} />
            <Num label="Outside ground level" unit="m" value={q.siteLevel} min={-10} max={5} step={0.05} onChange={(siteLevel) => set({ siteLevel })} />
            <Num label="Sewer invert level" unit="m" value={q.sewerInvert} min={-15} max={2} step={0.05} onChange={(sewerInvert) => set({ sewerInvert })} />
            <Num label="Fall of the outside drain" unit="%" value={q.sewerSlope} min={0.5} max={10} step={0.5} onChange={(sewerSlope) => set({ sewerSlope })} />
          </div>
        )}
        <p className="text-[11px] text-neutral-500 mt-2">Water use, storage, rainfall and garage flow are starting values of the program, not code values. Confirm them for the project. Levels are measured from the ground floor.</p>
      </section>
    </div>
  )
}

const LevelRow: React.FC<{ l: PlLevel; open: boolean; toggle: () => void; update: (v: Partial<PlLevel>) => void }> = ({ l, open, toggle, update }) => {
  const s = usePlumbingStore()
  const counts = countsOf(l)
  const n = Object.values(counts).reduce((a, b) => a + b, 0)
  const td = 'px-1.5 py-1'
  return (
    <>
      <tr className="border-t border-neutral-800">
        <td className={td}><input aria-label="Level name" key={l.name} defaultValue={l.name} onBlur={(e) => e.target.value && e.target.value !== l.name && update({ name: e.target.value })} className={`${input} w-36`} /></td>
        <td className={td}>
          <select aria-label="Level use" value={l.use} onChange={(e) => update({ use: e.target.value as PlLevel['use'] })} className={input}>
            <option value="occupied">Occupied</option><option value="garage">Garage</option>{!l.below && <option value="roof">Roof</option>}
          </select>
        </td>
        <td className={td}><Num bare label="Equal floors" value={l.count} min={1} max={150} onChange={(v) => update({ count: Math.round(v) })} className="w-16" /></td>
        <td className={td}><Num bare label="Floor height" value={l.floorToFloor} min={2} max={20} step={0.1} onChange={(floorToFloor) => update({ floorToFloor })} className="w-16" /></td>
        <td className={td}><Num bare label="People per floor" value={l.people} onChange={(v) => update({ people: Math.round(v) })} className="w-20" /></td>
        <td className={td}>{l.use === 'occupied' ? '' : <Num bare label="Area" value={l.areaM2} onChange={(areaM2) => update({ areaM2 })} className="w-20" />}</td>
        <td className={td}><input aria-label="Public toilets" type="checkbox" checked={l.publicUse} onChange={(e) => update({ publicUse: e.target.checked })} /></td>
        <td className={td}><button data-testid="pl-quantities" className={btn} aria-expanded={open} onClick={toggle}>{l.fixtures.length ? `${n} on the plan` : n ? `${n} entered` : 'Enter numbers'}</button></td>
        <td className={`${td} flex gap-1`}>
          <button aria-label="Copy level" title="Copy level" className={btn} onClick={() => s.copyLevel(l.id)}><Copy size={12} /></button>
          <button aria-label="Delete level" title="Delete level" disabled={s.project.levels.length < 2} className={btn} onClick={() => s.deleteLevel(l.id)}><Trash2 size={12} /></button>
        </td>
      </tr>
      {open && (
        <tr><td colSpan={9} className="px-1.5 pb-3">
          {l.fixtures.length ? <span className="text-neutral-400">{(Object.entries(counts) as [FixtureType, number][]).map(([t, k]) => `${k} ${FIXTURES[t].label.toLowerCase()}`).join(', ')}. Change them on the plan.</span> : (
            <div className="flex flex-wrap gap-3">{QTY.map((t) => <Num key={t} label={FIXTURES[t].label} value={l.quantities[t] ?? 0} max={5000} onChange={(v) => update({ quantities: { ...l.quantities, [t]: Math.round(v) } })} className="w-28" />)}</div>
          )}
        </td></tr>
      )}
    </>
  )
}
