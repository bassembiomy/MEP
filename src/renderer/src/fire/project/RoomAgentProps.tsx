/**
 * Gaseous agent design properties of an FM-200 / CO2 room (sub-project 5): occupancy, temperature range, design
 * concentration (may only raise the NFPA minimum) and fire class, with the live design result.
 * NFPA 2001-2018 §5.4, §1.5; NFPA 12-2018 §5, §4.3.
 */
import React, { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import { resolveLevel } from '../../engine/fireProtection/project/fireProjectModel'
import { findRoomType } from '../../engine/fireProtection/project/roomTypes'
import { designAgentRoom } from '../../engine/fireProtection/agent/agentDesign'
import type { AgentFireClass, AgentOverrides } from '../../engine/fireProtection/agent/agentTypes'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost, inputCls } from './Dialogs'
import { CommitInput, Field } from './propFields'

export const RoomAgentProps: React.FC<{ levelId: Id; roomId: Id; locked: boolean }> = ({
  levelId,
  roomId,
  locked
}) => {
  const { project, updateRoom, resetAgentLayout } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      updateRoom: s.updateRoom,
      resetAgentLayout: s.resetAgentLayout
    }))
  )
  const info = useMemo(() => {
    try {
      const rl = resolveLevel(project, levelId)
      const room = rl.rooms.find((r) => r.id === roomId)
      if (!room || (room.protection !== 'clean-agent-fm200' && room.protection !== 'co2'))
        return null
      let design = null as ReturnType<typeof designAgentRoom> | null
      let error: string | null = null
      try {
        design = designAgentRoom(project, levelId, roomId)
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
      }
      return { room, design, error }
    } catch {
      return null
    }
  }, [project, levelId, roomId])
  if (!info) return null
  const { room, design, error } = info
  const o: AgentOverrides = room.agentOverrides ?? {}
  const isFm = room.protection === 'clean-agent-fm200'
  const occupiedDefault = findRoomType(room.roomTypeId)?.normallyOccupied ?? false
  const save = (patch: Partial<AgentOverrides>, drop: (keyof AgentOverrides)[] = []): void => {
    const next: AgentOverrides = { ...o, ...patch }
    for (const k of drop) delete next[k]
    updateRoom(levelId, roomId, { agentOverrides: next })
  }
  const numField = (key: 'minTempC' | 'maxTempC' | 'designConcentrationPct', v: string): void => {
    if (v.trim() === '') return save({}, [key])
    const n = Number(v)
    if (Number.isFinite(n)) save({ [key]: n })
  }

  return (
    <div
      className="border-t border-neutral-850 pt-3 flex flex-col gap-3"
      data-testid="prop-agent-section"
    >
      <div className="text-[10px] font-bold text-neutral-500 uppercase">Agent design</div>
      <label className="flex items-center gap-2 text-[11px] text-neutral-300">
        <input
          type="checkbox"
          data-testid="prop-agent-occupied"
          disabled={locked}
          checked={o.normallyOccupied ?? occupiedDefault}
          onChange={(e) => save({ normallyOccupied: e.target.checked })}
        />
        Normally occupied
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Min temp °C">
          <CommitInput
            numeric
            value={o.minTempC ?? 20}
            disabled={locked}
            testId="prop-agent-mintemp"
            onCommit={(v) => numField('minTempC', v)}
          />
        </Field>
        <Field label="Max temp °C">
          <CommitInput
            numeric
            value={o.maxTempC ?? 30}
            disabled={locked}
            testId="prop-agent-maxtemp"
            onCommit={(v) => numField('maxTempC', v)}
          />
        </Field>
      </div>
      <Field label="Design concentration % (blank = NFPA minimum)">
        <CommitInput
          numeric
          value={o.designConcentrationPct ?? ''}
          disabled={locked}
          testId="prop-agent-conc"
          onCommit={(v) => numField('designConcentrationPct', v)}
        />
      </Field>
      {isFm && (
        <Field label="Fire class (blank = auto)">
          <select
            className={inputCls}
            value={o.fireClass ?? ''}
            disabled={locked}
            data-testid="prop-agent-class"
            onChange={(e) =>
              e.target.value === ''
                ? save({}, ['fireClass'])
                : save({ fireClass: e.target.value as AgentFireClass })
            }
          >
            <option value="">Auto</option>
            <option value="A">Class A</option>
            <option value="B">Class B</option>
            <option value="C">Class C</option>
          </select>
        </Field>
      )}
      <button
        type="button"
        data-testid="prop-agent-reset"
        disabled={locked || (!o.cylinderAt && !o.nozzleMoves)}
        title="Restore the automatic cylinder location and nozzle grid"
        onClick={() => resetAgentLayout(levelId, roomId)}
        className={`${btnGhost} disabled:opacity-40 disabled:cursor-default`}
      >
        Reset agent layout
      </button>
      <div className="text-[11px] text-neutral-400" data-testid="prop-agent-result">
        {design ? (
          <>
            Agent{' '}
            <strong className="font-mono text-neutral-200">
              {design.agentMassKg.toFixed(1)} kg
            </strong>
            , {design.cylinders.count} cylinder{design.cylinders.count === 1 ? '' : 's'}, design{' '}
            <strong className="font-mono text-neutral-200">
              {design.designConcentrationPct.toFixed(2)} %
            </strong>
          </>
        ) : (
          <span className="text-neutral-500">No design yet{error ? `: ${error}` : '.'}</span>
        )}
      </div>
    </div>
  )
}
