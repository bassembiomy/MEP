/**
 * Sprinkler head properties of a sprinkler-protected room (sub-project 3): head count, K, temperature,
 * orientation, coverage / spacing overrides (only down from the NFPA 13 maximum), regenerate and the live
 * violation list. NFPA 13-2019 §10.2 (coverage / spacing), §10.3 (position of sprinklers).
 */
import React, { useMemo, useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import { resolveLevel } from '../../engine/fireProtection/project/fireProjectModel'
import type { Id, SprinklerSystemKind } from '../../engine/fireProtection/project/fireProjectTypes'
import type { HeadOrientation, HeadTempRating } from '../../engine/fireProtection/floor/floorTypes'
import { checkRoomHeads, headRulesFor } from '../../engine/fireProtection/floor/sprinklerLayout'
import { HAZARD_DESIGN } from '../../engine/fireProtection/standards/nfpa13'
import { btnGhost, ConfirmDialog, inputCls } from './Dialogs'
import { CommitInput, Field } from './propFields'

const K_OPTIONS = [5.6, 8.0, 11.2]
const FT2_M2 = 0.09290304
const FT_M = 0.3048
const TEMP_OPTIONS: { value: HeadTempRating; label: string }[] = [
  { value: 'ordinary', label: 'Ordinary (57-77 C)' },
  { value: 'intermediate', label: 'Intermediate (79-107 C)' }
]
const ORIENT_OPTIONS: { value: HeadOrientation; label: string }[] = [
  { value: 'pendent', label: 'Pendent' },
  { value: 'upright', label: 'Upright' },
  { value: 'dry-pendent', label: 'Dry pendent' },
  { value: 'open-upright', label: 'Open upright (deluge)' }
]

export const RoomHeadsProps: React.FC<{ levelId: Id; roomId: Id; locked: boolean }> = ({
  levelId,
  roomId,
  locked
}) => {
  const { project, setHeadOverrides, regenerateRoomHeads } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      setHeadOverrides: s.setHeadOverrides,
      regenerateRoomHeads: s.regenerateRoomHeads
    }))
  )
  const [confirm, setConfirm] = useState(false)

  const info = useMemo(() => {
    try {
      const rl = resolveLevel(project, levelId)
      const room = rl.rooms.find((r) => r.id === roomId)
      if (!room || room.protection !== 'sprinkler') return null
      const sys = room.systemId ? rl.systems.find((s) => s.id === room.systemId) : undefined
      const type: SprinklerSystemKind | null =
        sys && sys.kind === 'sprinkler' ? sys.systemType : null
      const rules = headRulesFor(room, type, project.settings)
      const mpu = rl.drawing?.metresPerUnit ?? 0.001
      return { room, rules, violations: checkRoomHeads(room, room.sprinklers, mpu, rules) }
    } catch {
      return null
    }
  }, [project, levelId, roomId])
  if (!info) return null
  const { room, rules, violations } = info
  const hz = HAZARD_DESIGN[room.hazard]
  const o = room.headOverrides ?? {}
  const manual = room.sprinklers.filter((h) => h.manual).length
  const set = (patch: Partial<NonNullable<typeof room.headOverrides>>): void =>
    setHeadOverrides(levelId, roomId, { ...o, ...patch })
  const clampNum = (v: string, max: number): number | null => {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return null
    return Math.min(n, max)
  }
  const kOptions = K_OPTIONS.includes(rules.k) ? K_OPTIONS : [...K_OPTIONS, rules.k].sort()

  return (
    <div
      className="border-t border-neutral-850 pt-3 flex flex-col gap-3"
      data-testid="props-room-heads"
    >
      <div className="text-[10px] font-bold text-neutral-500 uppercase">Sprinkler heads</div>
      {room.headsStale && (
        <div
          data-testid="heads-stale-banner"
          className="flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1"
        >
          <AlertTriangle size={11} className="shrink-0 mt-0.5" /> The room or its rules changed
          while it had manual heads. Regenerate the heads to apply them.
        </div>
      )}
      <div className="text-[11px] text-neutral-400">
        Heads:{' '}
        <strong className="font-mono text-neutral-200" data-testid="prop-head-count">
          {room.sprinklers.length}
        </strong>
        {manual > 0 && <span className="text-neutral-500"> ({manual} manual)</span>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="K-factor">
          <select
            className={inputCls}
            value={rules.k}
            disabled={locked}
            data-testid="prop-head-k"
            onChange={(e) => set({ k: Number(e.target.value) })}
          >
            {kOptions.map((k) => (
              <option key={k} value={k}>
                {k.toFixed(1)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Temperature">
          <select
            className={inputCls}
            value={rules.tempRating}
            disabled={locked}
            data-testid="prop-head-temp"
            onChange={(e) => set({ tempRating: e.target.value as HeadTempRating })}
          >
            {TEMP_OPTIONS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Orientation">
        <select
          className={inputCls}
          value={rules.orientation}
          disabled={locked}
          data-testid="prop-head-orient"
          onChange={(e) => set({ orientation: e.target.value as HeadOrientation })}
        >
          {ORIENT_OPTIONS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={`Coverage ft² (max ${hz.maxCoverageFt2})`}>
          <CommitInput
            numeric
            value={Number((rules.maxCoverageM2 / FT2_M2).toFixed(1))}
            disabled={locked}
            testId="prop-head-coverage"
            onCommit={(v) => {
              const n = clampNum(v, hz.maxCoverageFt2)
              if (n !== null) set({ coverageFt2: n })
            }}
          />
        </Field>
        <Field label={`Spacing ft (max ${hz.maxSpacingFt})`}>
          <CommitInput
            numeric
            value={Number((rules.maxSpacingM / FT_M).toFixed(1))}
            disabled={locked}
            testId="prop-head-spacing"
            onCommit={(v) => {
              const n = clampNum(v, hz.maxSpacingFt)
              if (n !== null) set({ spacingFt: n })
            }}
          />
        </Field>
      </div>
      <div className="text-[10px] text-neutral-500">
        Coverage and spacing can only be lowered below the NFPA 13-2019 §10.2.4 maximum.
      </div>
      <button
        type="button"
        data-testid="regenerate-heads"
        disabled={locked}
        onClick={() => (manual > 0 ? setConfirm(true) : regenerateRoomHeads(levelId, roomId))}
        className={`${btnGhost} flex items-center justify-center gap-1.5`}
      >
        <RefreshCw size={12} /> Regenerate heads
      </button>
      <div className="flex flex-col gap-1" data-testid="head-violations">
        <div className="text-[10px] font-bold text-neutral-500 uppercase">
          Head checks ({violations.length})
        </div>
        {violations.length === 0 ? (
          <div className="text-[11px] text-emerald-500">All head checks pass.</div>
        ) : (
          violations.map((v, i) => (
            <div
              key={`${v.code}-${i}`}
              data-testid={`head-violation-${v.code}`}
              className="text-[10px] text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2 py-1"
            >
              <div className="font-bold font-mono">{v.code}</div>
              <div>{v.detail}</div>
              <div className="text-orange-400/80 font-mono">{v.reference}</div>
            </div>
          ))
        )}
      </div>
      {confirm && (
        <ConfirmDialog
          title="Regenerate heads"
          message={`This replaces the ${manual} manually placed head${manual === 1 ? '' : 's'} of this room with a new automatic layout.`}
          confirmLabel="Regenerate"
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false)
            regenerateRoomHeads(levelId, roomId)
          }}
        />
      )}
    </div>
  )
}
