import React, { useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, Lock, Sparkles } from 'lucide-react'
import { useProjectStore, withoutDesign, type Zone } from '../store/projectStore'
import { ASHRAE_SPACE_TYPES } from '../engine/knowledgeBase'
import { zoneLoads, heatText, flowForDisplay, flowUnit } from '../engine/hvacDrawing/hvacData'
import { unitTags, unitsOf } from '../engine/hvacDrawing/tags'
import { allLevels } from '../store/projectStore'
import { roomStatus } from '../engine/hvacProject/roomStatus'

const SYSTEMS: [NonNullable<Zone['systemType']>, string][] = [
  ['concealed', 'Ducted split'],
  ['cassette', 'Cassette'],
  ['high-wall', 'High wall'],
  ['packaged', 'Packaged / rooftop'],
  ['vrf', 'VRF'],
  ['ahu', 'AHU'],
  ['fcu', 'Fan coil']
]
const SIDES = ['north', 'east', 'south', 'west'] as const
const cell = 'bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-neutral-200 focus:border-blue-600 focus:outline-none'

/** All rooms of the level in one table: type the inputs, then design them together. */
export const RoomsPanel: React.FC = () => {
  const state = useProjectStore()
  const { zones, project, updateZone, designRooms, selectZone, selectedZoneId } = state
  const [failed, setFailed] = useState<string[]>([])
  const metric = project.units === 'metric'
  const tags = unitTags(allLevels(state).flatMap((l) => l.zones))

  if (zones.length === 0) {
    return (
      <div className="bg-neutral-900 border border-neutral-800 p-8 rounded-2xl text-center text-neutral-400 text-xs">
        No rooms on this level yet. Choose Draw Zone Polyline and click the room corners.
      </div>
    )
  }
  const locked = (z: Zone): boolean => !!(z.isEquipmentLocked || z.isDuctLocked || z.isDiffusersLocked)
  const num = (v: string): number | undefined => (v === '' || !Number.isFinite(parseFloat(v)) ? undefined : parseFloat(v))

  return (
    <div className="bg-neutral-900 border border-neutral-800 p-5 rounded-2xl flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-neutral-400">
          After you change the inputs, design the rooms again. Locked rooms keep their design. 0 people = from the space type.
        </p>
        <button
          data-testid="design-rooms"
          onClick={() => setFailed(designRooms(zones.map((z) => z.id)))}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
        >
          <Sparkles size={14} /> Design all rooms
        </button>
      </div>
      {failed.length > 0 && (
        <div className="text-[11px] rounded-lg px-3 py-2 border border-amber-800 text-amber-200 bg-amber-950/30">
          Could not design: {failed.join(', ')}. The catalogue has no unit that fits. Try another system or change the room.
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs text-neutral-300 border-separate border-spacing-y-1">
          <thead className="text-[10px] text-neutral-500">
            <tr>
              {['Room', 'Space type', `Height, ${metric ? 'm' : 'ft'}`, 'People', 'Outside walls', 'Glass, %', 'Above', 'System', `Load, ${metric ? 'kW' : 'MBH'}`, `Supply, ${flowUnit(project.units)}`, 'Units', 'Status'].map((h) => (
                <th key={h} className="px-1.5 py-1 font-semibold whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {zones.map((z) => {
              const load = zoneLoads(z, project)
              const st = roomStatus(z, project)
              const n = unitsOf(z).length
              const Icon = st.kind === 'ok' ? CheckCircle2 : st.kind === 'check' ? AlertTriangle : CircleDashed
              return (
                <tr key={z.id} onFocus={() => selectedZoneId !== z.id && selectZone(z.id)} className={z.id === selectedZoneId ? 'bg-blue-950/30' : ''}>
                  <td className="px-1.5"><input aria-label="Room name" value={z.name} onChange={(e) => updateZone(z.id, { name: e.target.value })} className={`${cell} w-32`} /></td>
                  <td className="px-1.5">
                    <select aria-label="Space type" value={z.spaceTypeId} onChange={(e) => updateZone(z.id, { spaceTypeId: e.target.value })} className={`${cell} w-32`}>
                      {ASHRAE_SPACE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </td>
                  <td className="px-1.5"><input aria-label="Ceiling height" type="number" min={0} step={0.1} value={z.ceilingHeight} onChange={(e) => updateZone(z.id, { ceilingHeight: Math.max(0, num(e.target.value) ?? 0) })} className={`${cell} w-16`} /></td>
                  <td className="px-1.5"><input aria-label="People" type="number" min={0} value={z.occupants} onChange={(e) => updateZone(z.id, { occupants: Math.max(0, Math.round(num(e.target.value) ?? 0)) })} className={`${cell} w-16`} /></td>
                  <td className="px-1.5 whitespace-nowrap">
                    {SIDES.map((side) => {
                      const on = z.exteriorSides?.includes(side) ?? false
                      return (
                        <button
                          key={side}
                          title={`Outside wall on the ${side}`}
                          aria-label={`Outside wall ${side}`}
                          aria-pressed={on}
                          onClick={() => updateZone(z.id, { exteriorSides: on ? z.exteriorSides!.filter((s) => s !== side) : [...(z.exteriorSides ?? []), side] })}
                          className={`w-6 h-7 mr-0.5 rounded text-[11px] font-bold cursor-pointer ${on ? 'bg-blue-600 text-white' : 'bg-neutral-950 text-neutral-500 border border-neutral-800'}`}
                        >
                          {side[0].toUpperCase()}
                        </button>
                      )
                    })}
                  </td>
                  <td className="px-1.5"><input aria-label="Glass share" type="number" min={0} max={95} placeholder="-" value={z.glazingRatio === undefined ? '' : Math.round(z.glazingRatio * 100)} onChange={(e) => { const v = num(e.target.value); updateZone(z.id, { glazingRatio: v === undefined ? undefined : Math.min(95, Math.max(0, v)) / 100 }) }} className={`${cell} w-14`} /></td>
                  <td className="px-1.5">
                    <select aria-label="Above the ceiling" value={z.roofExposed === undefined ? '' : z.roofExposed ? 'roof' : 'floor'} onChange={(e) => updateZone(z.id, { roofExposed: e.target.value === '' ? undefined : e.target.value === 'roof' })} className={cell}>
                      <option value="">Not entered</option>
                      <option value="roof">Roof</option>
                      <option value="floor">Floor</option>
                    </select>
                  </td>
                  <td className="px-1.5">
                    <select aria-label="System" disabled={locked(z)} value={z.systemType ?? 'concealed'} onChange={(e) => updateZone(z.id, { ...withoutDesign(z), systemType: e.target.value as Zone['systemType'] })} className={`${cell} disabled:opacity-50`}>
                      {SYSTEMS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </td>
                  <td className="px-1.5 text-right font-mono">{heatText(load.totalLoad, metric)}</td>
                  <td className="px-1.5 text-right font-mono">{flowForDisplay(load.supplyCfm, project.units)}</td>
                  <td className="px-1.5 whitespace-nowrap" title={z.catalogModel}>{n === 0 ? '-' : n > 2 ? `${n} units` : tags.get(z.id)!.join(', ')}{locked(z) && <Lock size={11} className="inline ml-1 text-neutral-500" />}</td>
                  <td className={`px-1.5 min-w-32 leading-tight ${st.kind === 'ok' ? 'text-emerald-400' : st.kind === 'check' ? 'text-amber-300' : 'text-neutral-500'}`}><Icon size={13} className="inline mr-1 -mt-0.5" />{st.text}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
