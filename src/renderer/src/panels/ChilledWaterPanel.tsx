import React, { useMemo } from 'react'
import { CHW_DEFAULTS, type ChwSettings, type UnitSize, designChilledWater } from '../engine/chilledWater/chwDesign'
import { TYPICAL_PUMP, typicalChiller } from '../engine/chilledWater/plantLayout'
import { DEFAULT_OPERATION, type Operation, blockLoad } from '../engine/hourlyLoad'
import { BTUH_PER_W } from '../engine/units'
import { Num, Pick } from '../plumbing/plUi'
import { useCalmProject } from '../store/calmStore'
import { allLevels } from '../store/projectStore'
import { card } from './costUi'

const TONE = { PASS: 'text-emerald-300', WARN: 'text-amber-300', FAIL: 'text-red-300' }
const MONTH = ['June', 'July', 'August', 'September']
const Facts: React.FC<{ values: [string, string][] }> = ({ values }) => (
  <dl className="flex flex-wrap gap-x-8 gap-y-2">{values.map(([k, v]) => <div key={k}><dt className="text-xs text-neutral-400">{k}</dt><dd className="text-sm font-semibold text-neutral-100 tabular-nums">{v}</dd></div>)}</dl>
)
const grid = 'grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-5 gap-3'

/** Size of the selected product; the typical size until it is entered. */
const SizeRow: React.FC<{ what: string; size?: UnitSize; typical: UnitSize; set: (v: UnitSize | undefined) => void }> = ({ what, size, typical, set }) => {
  const now = size ?? typical
  return (
    <div className={`${grid} items-end`}>
      {([['w', 'width'], ['d', 'length'], ['h', 'height']] as const).map(([k, name]) => <Num key={k} label={`${what} ${name}`} unit="mm" value={now[k] * 1000} min={200} max={15000} step={10} onChange={(v) => { if (Math.abs(v / 1000 - now[k]) > 1e-4) set({ ...now, [k]: v / 1000 }) }} />)}
      {size ? <button className="text-xs text-sky-300 text-left pb-2 cursor-pointer" onClick={() => set(undefined)}>Use the typical size</button> : <span className="text-xs text-amber-300 pb-2">Typical size. Enter the product size.</span>}
    </div>
  )
}

/** Load of the whole building hour by hour, and the chilled water system sized on it. */
export const ChilledWaterPanel: React.FC = () => {
  const s = useCalmProject()
  const { project, zones, levels: saved, activeLevelId } = s
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const levels = useMemo(() => allLevels(s), [zones, saved, activeLevelId])
  const all = useMemo(() => blockLoad(levels.flatMap((l) => l.zones), project), [levels, project])
  const d = useMemo(() => designChilledWater(levels, project), [levels, project])
  const o = project.operation ?? DEFAULT_OPERATION
  const c: ChwSettings = { ...CHW_DEFAULTS, ...project.chilledWater }
  const setO = (n: Partial<Operation>): void => s.setProject({ operation: { ...o, ...n } })
  const setC = (n: Partial<ChwSettings>): void => s.setProject({ chilledWater: { ...project.chilledWater, ...n } })
  const kw = (btuh: number): string => `${(btuh / BTUH_PER_W / 1000).toFixed(1)} kW (${(btuh / 12000).toFixed(1)} TR)`
  const top = Math.max(...all.day, 1)
  if (!all.rooms) return <div className={`${card} text-sm text-neutral-400`}>Draw the rooms first. This page then finds the hour when the whole building needs the most cooling.</div>
  return (
    <div className="flex flex-col gap-4">
      <section className={`${card} flex flex-col gap-3`} data-testid="block-load">
        <h3 className="text-sm font-semibold text-neutral-100">Building peak</h3>
        <div className={grid}>
          <Num label="In use from" unit="h" value={o.from} min={0} max={23} onChange={(v) => setO({ from: Math.round(v) })} />
          <Num label="In use to" unit="h" value={o.to} min={0} max={24} onChange={(v) => setO({ to: Math.round(v) })} />
          <Num label="People, lights and equipment on together" unit="%" value={o.togetherPct} min={20} max={100} onChange={(togetherPct) => setO({ togetherPct })} />
        </div>
        <Facts values={[['Building peak', kw(all.peak)], ['When', `${MONTH[all.month - 6]}, ${all.hour}:00 solar time`], ['Room peaks added together', kw(all.rooms)], ['Building peak / room peaks', `${Math.round(all.diversity * 100)} %`]]} />
        <div className="flex items-end gap-1 h-28" role="img" aria-label={`Cooling load by hour, largest ${kw(all.peak)} at ${all.hour}:00`}>
          {all.day.map((v, h) => (
            <div key={h} className="flex-1 flex flex-col items-center justify-end h-full" title={`${h}:00, ${kw(v)}`}>
              <div className={`w-full rounded-t ${h === all.hour ? 'bg-sky-400' : 'bg-neutral-600'}`} style={{ height: `${(v / top) * 100}%` }} />
              <span className="text-[10px] text-neutral-400 h-4">{h % 3 === 0 ? h : ''}</span>
            </div>
          ))}
        </div>
        <p className="text-xs text-neutral-400">ASHRAE radiant time series, June to September, cooling on day and night. Room units keep the peak of each room. The building peak sizes the central plant.</p>
      </section>
      {!d ? (
        <section className={`${card} text-sm text-neutral-300`}>No room has a fan coil or an air handler. Choose FCU or AHU as the system of a room to design the chilled water pipes, pumps and chillers.</section>
      ) : (
        <section className={`${card} flex flex-col gap-3`} data-testid="chw">
          <h3 className="text-sm font-semibold text-neutral-100">Chilled water system</h3>
          <div className={grid}>
            <Pick label="Plant place" value={c.place} options={[['roof', 'Roof'], ['ground', 'Ground, beside the building']]} onChange={(place) => setC({ place, plant: undefined })} />
            <Num label="Chillers for the load" value={c.chillers} min={1} max={8} onChange={(v) => setC({ chillers: Math.round(v) })} />
            <Num label="Water to the coils" unit="°C" value={c.supplyC} min={4} max={15} step={0.5} onChange={(supplyC) => setC({ supplyC })} />
            <Num label="Water back" unit="°C" value={c.returnC} min={8} max={22} step={0.5} onChange={(returnC) => setC({ returnC })} />
            <Num label="Margin on the building peak" unit="%" value={c.marginPct} min={0} max={40} onChange={(marginPct) => setC({ marginPct })} />
            <Num label="Coil pressure drop" unit="kPa" value={c.coilKpa} min={5} max={100} onChange={(coilKpa) => setC({ coilKpa })} />
            <Num label="Control valve drop" unit="kPa" value={c.valveKpa} min={5} max={100} onChange={(valveKpa) => setC({ valveKpa })} />
            <Num label="Chiller drop" unit="kPa" value={c.chillerKpa} min={10} max={150} onChange={(chillerKpa) => setC({ chillerKpa })} />
            <Num label="Fittings, share of the pipe" unit="%" value={c.fittingsPct} min={0} max={150} step={5} onChange={(fittingsPct) => setC({ fittingsPct })} />
            <label className="flex items-center gap-2 text-xs text-neutral-300 self-end pb-2"><input type="checkbox" checked={c.spareChiller} onChange={(e) => setC({ spareChiller: e.target.checked })} /> One spare chiller</label>
          </div>
          <div className="flex flex-col gap-2">
            <SizeRow what="Chiller" size={c.chillerSize} typical={typicalChiller(d.chillerKw)} set={(chillerSize) => setC({ chillerSize })} />
            <SizeRow what="Pump" size={c.pumpSize} typical={TYPICAL_PUMP} set={(pumpSize) => setC({ pumpSize })} />
          </div>
          <Facts values={[
            ['Chillers', `${d.chillersTotal} x ${d.chillerKw} kW (${(d.chillerKw / 3.517).toFixed(0)} TR)`], ['Pumps', `${d.pumps.total} x ${d.pumps.flow.toFixed(2)} L/s at ${d.pumps.headM.toFixed(1)} m, ${d.pumps.motorKw} kW`],
            ['Main pipe', `DN ${d.main.dn}`], ['Expansion tank', `${d.expansion.tankL} L`], ['Buffer tank', d.bufferL ? `${d.bufferL} L` : 'Not needed'], ['Insulation', `${d.insulationMm} mm`], ['Longest circuit', d.index.name]
          ]} />
          <ul className="text-xs flex flex-col gap-1">{d.checks.map((q) => <li key={q.title} className="text-neutral-300"><strong className={TONE[q.status]}>{q.title}:</strong> {q.detail}</li>)}</ul>
          <table className="text-xs text-neutral-300 w-full max-w-xl"><tbody>{d.losses.map((q) => <tr key={q.item} className="border-t border-neutral-800"><td className="py-1">{q.item}</td><td className="text-right tabular-nums">{q.kpa.toFixed(1)} kPa</td></tr>)}<tr className="border-t border-neutral-700 font-semibold text-neutral-100"><td className="py-1">Pump head with 10 % reserve</td><td className="text-right tabular-nums">{d.headKpa.toFixed(1)} kPa</td></tr></tbody></table>
          <p className="text-xs text-neutral-400">Drag the riser and the plant on the plan. Pipes, sheets, 3D model and quantities follow. Replace the pressure drops with the data of the selected products.</p>
        </section>
      )}
    </div>
  )
}
