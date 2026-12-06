/** Properties of the drawn pump room rectangle and fire water tank (sub-project 2). */
import React from 'react'
import { Lock, Trash2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import {
  resolveTankPlacement,
  resolveTankWall,
  suctionRoute
} from '../../engine/fireProtection/project/pumpRoomPlacement'
import type { RectEdge, RectPlacement } from '../../engine/fireProtection/project/fireProjectTypes'
import type { TankMaterial, TankPlacement } from '../../engine/fireProtection/fpTypes'
import { btnGhost, inputCls } from './Dialogs'
import { CommitInput, Field } from './propFields'

const PLACEMENT_LABEL: Record<TankPlacement, string> = {
  underground: 'Underground',
  ground: 'On ground',
  'elevated-roof': 'Elevated / roof'
}
const MATERIAL_LABEL: Record<TankMaterial, string> = {
  'reinforced-concrete': 'Reinforced concrete',
  'grp-sectional': 'GRP sectional',
  'steel-bolted': 'Steel bolted'
}

const num = (v: string): number | null =>
  v !== '' && Number.isFinite(Number(v)) ? Number(v) : null
const deg = (rad: number): number => Math.round(((rad * 180) / Math.PI) * 100) / 100
const r3 = (v: number): number => Math.round(v * 1000) / 1000

const Locked: React.FC<{ reason: string }> = ({ reason }) => (
  <div className="flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1">
    <Lock size={11} className="shrink-0 mt-0.5" /> {reason}
  </div>
)

const FitStatus: React.FC<{
  testId: string
  fits: boolean
  okText: string
  failText: string
}> = ({ testId, fits, okText, failText }) => (
  <div
    data-testid={testId}
    data-fits={fits ? 'pass' : 'fail'}
    className={`text-[11px] rounded-lg border px-2 py-1 ${
      fits
        ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
        : 'text-red-400 bg-red-500/10 border-red-500/30'
    }`}
  >
    {fits ? okText : failText}
  </div>
)

/** Length / width / angle fields shared by both rectangles. */
const RectFields: React.FC<{
  rect: RectPlacement
  disabled: boolean
  prefix: 'pr' | 'tank'
  onChange: (rect: RectPlacement) => void
}> = ({ rect, disabled, prefix, onChange }) => (
  <>
    <Field label="Length (m)">
      <CommitInput
        numeric
        value={r3(rect.lengthM)}
        disabled={disabled}
        testId={`prop-${prefix}-length`}
        onCommit={(v) => {
          const n = num(v)
          if (n !== null && n > 0) onChange({ ...rect, lengthM: n })
        }}
      />
    </Field>
    <Field label="Width (m)">
      <CommitInput
        numeric
        value={r3(rect.widthM)}
        disabled={disabled}
        testId={`prop-${prefix}-width`}
        onCommit={(v) => {
          const n = num(v)
          if (n !== null && n > 0) onChange({ ...rect, widthM: n })
        }}
      />
    </Field>
    <Field label="Angle (°)">
      <CommitInput
        numeric
        value={deg(rect.angleRad)}
        disabled={disabled}
        testId={`prop-${prefix}-angle`}
        onCommit={(v) => {
          const n = num(v)
          if (n !== null) onChange({ ...rect, angleRad: (n * Math.PI) / 180 })
        }}
      />
    </Field>
  </>
)

export const PumpRoomRectProps: React.FC = () => {
  const { project, updatePumpRoom, removePumpRoom } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      updatePumpRoom: s.updatePumpRoom,
      removePumpRoom: s.removePumpRoom
    }))
  )
  const result = useFireProtectionStore((s) => s.result)
  const pr = project.pumpRoom
  if (!pr.rect || !pr.levelId) {
    return <div className="text-[11px] text-neutral-500">The pump room is not drawn.</div>
  }
  const level = project.levels.find((l) => l.id === pr.levelId)
  const disabled = project.status === 'finished'
  const autoClear = level ? level.floorToFloorM - 0.5 : 3
  const fit = result?.room.fit
  const resolvedWall = resolveTankWall(project)
  return (
    <div className="flex flex-col gap-3" data-testid="props-pumproom">
      {disabled && <Locked reason="Project finished: untick Project finished to edit." />}
      <div className="text-[11px] text-neutral-400">
        Level: <strong className="text-neutral-200">{level?.name ?? '-'}</strong>
      </div>
      <RectFields
        rect={pr.rect}
        disabled={disabled}
        prefix="pr"
        onChange={(rect) => updatePumpRoom({ rect })}
      />
      <Field label="Clear height (m)">
        <CommitInput
          numeric
          value={pr.clearHeightM ?? ''}
          disabled={disabled}
          testId="prop-pr-clear"
          onCommit={(v) => updatePumpRoom({ clearHeightM: num(v) })}
        />
        {pr.clearHeightM === null && (
          <span className="normal-case font-normal text-neutral-500">
            Auto: {autoClear.toFixed(2)} m (floor-to-floor - 0.5 m)
          </span>
        )}
      </Field>
      <Field label="Tank wall">
        <select
          className={inputCls}
          value={String(pr.tankWall)}
          disabled={disabled}
          data-testid="prop-pr-tankwall"
          onChange={(e) =>
            updatePumpRoom({
              tankWall: e.target.value === 'auto' ? 'auto' : (Number(e.target.value) as RectEdge)
            })
          }
        >
          <option value="auto">Auto (edge {resolvedWall + 1})</option>
          {[0, 1, 2, 3].map((k) => (
            <option key={k} value={k}>
              Edge {k + 1}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-xs text-neutral-300">
        <input
          type="checkbox"
          className="accent-red-600"
          checked={pr.mirror}
          disabled={disabled}
          data-testid="prop-pr-mirror"
          onChange={(e) => updatePumpRoom({ mirror: e.target.checked })}
        />
        Mirror layout (door at the other end)
      </label>
      {fit && fit.given ? (
        <>
          <FitStatus
            testId="pr-fit-status"
            fits={fit.fits}
            okText={`Fits - NFPA 20 layout needs ${(fit.minLengthMm / 1000).toFixed(2)} x ${(fit.minWidthMm / 1000).toFixed(2)} m`}
            failText={`Too small - minimum ${(fit.minLengthMm / 1000).toFixed(2)} x ${(fit.minWidthMm / 1000).toFixed(2)} m, clear height ${(fit.minClearHeightMm / 1000).toFixed(2)} m`}
          />
          {!fit.fits && (
            <ul className="text-[10px] text-neutral-400 flex flex-col gap-1 list-disc pl-4">
              {fit.governing.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <div className="text-[10px] text-neutral-500" data-testid="pr-fit-status">
          Fit status appears once the design is calculated.
        </div>
      )}
      <button
        type="button"
        className={`${btnGhost} flex items-center justify-center gap-1.5`}
        disabled={disabled}
        data-testid="pr-remove"
        onClick={removePumpRoom}
      >
        <Trash2 size={12} /> Remove pump room
      </button>
    </div>
  )
}

export const TankProps: React.FC = () => {
  const { project, updateTank, removeTank } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      updateTank: s.updateTank,
      removeTank: s.removeTank
    }))
  )
  const result = useFireProtectionStore((s) => s.result)
  const tank = project.tank
  if (!tank) return <div className="text-[11px] text-neutral-500">The tank is not drawn.</div>
  const level = project.levels.find((l) => l.id === tank.levelId)
  const disabled = project.status === 'finished'
  const t = result?.tank
  const route = suctionRoute(project)
  const resolvedPlacement = resolveTankPlacement(project)
  return (
    <div className="flex flex-col gap-3" data-testid="props-tank">
      {disabled && <Locked reason="Project finished: untick Project finished to edit." />}
      <div className="text-[11px] text-neutral-400">
        Level: <strong className="text-neutral-200">{level?.name ?? '-'}</strong>
      </div>
      <RectFields
        rect={tank.rect}
        disabled={disabled}
        prefix="tank"
        onChange={(rect) => updateTank({ rect })}
      />
      <Field label="Available height (m)">
        <CommitInput
          numeric
          value={tank.availableHeightM ?? ''}
          disabled={disabled}
          testId="prop-tank-height"
          onCommit={(v) => updateTank({ availableHeightM: num(v) })}
        />
        {tank.availableHeightM === null && (
          <span className="normal-case font-normal text-neutral-500">
            Auto: {(level ? level.floorToFloorM - 0.3 : 3.2).toFixed(2)} m (floor-to-floor - 0.3 m)
          </span>
        )}
      </Field>
      <Field label="Placement">
        <select
          className={inputCls}
          value={tank.placement}
          disabled={disabled}
          data-testid="prop-tank-placement"
          onChange={(e) => updateTank({ placement: e.target.value as 'auto' | TankPlacement })}
        >
          <option value="auto">Auto ({PLACEMENT_LABEL[resolvedPlacement]})</option>
          {(Object.keys(PLACEMENT_LABEL) as TankPlacement[]).map((k) => (
            <option key={k} value={k}>
              {PLACEMENT_LABEL[k]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Floor offset from level FFL (m)">
        <CommitInput
          numeric
          value={tank.floorOffsetM}
          disabled={disabled}
          testId="prop-tank-offset"
          onCommit={(v) => {
            const n = num(v)
            if (n !== null) updateTank({ floorOffsetM: n })
          }}
        />
      </Field>
      <Field label="Compartments">
        <select
          className={inputCls}
          value={tank.compartments}
          disabled={disabled}
          data-testid="prop-tank-compartments"
          onChange={(e) => updateTank({ compartments: Number(e.target.value) === 1 ? 1 : 2 })}
        >
          <option value={1}>1</option>
          <option value={2}>2 (NFPA 22 maintenance)</option>
        </select>
      </Field>
      <Field label="Material">
        <select
          className={inputCls}
          value={tank.materialOverride ?? 'auto'}
          disabled={disabled}
          data-testid="prop-tank-material"
          onChange={(e) =>
            updateTank({
              materialOverride: e.target.value === 'auto' ? null : (e.target.value as TankMaterial)
            })
          }
        >
          <option value="auto">Auto{t ? ` (${MATERIAL_LABEL[t.material]})` : ''}</option>
          {(Object.keys(MATERIAL_LABEL) as TankMaterial[]).map((k) => (
            <option key={k} value={k}>
              {MATERIAL_LABEL[k]}
            </option>
          ))}
        </select>
      </Field>
      {t && t.fit.given ? (
        <>
          <div className="text-[11px] text-neutral-400" data-testid="tank-material-reason">
            {t.materialReason}
          </div>
          <FitStatus
            testId="tank-fit-status"
            fits={t.fit.fits}
            okText={`Fits - effective depth ${t.fit.requiredEffectiveDepthM.toFixed(2)} m of max ${t.fit.maxEffectiveDepthM.toFixed(2)} m`}
            failText={`Too small - needs at least ${t.fit.minFootprintM2.toFixed(1)} m² at ${t.fit.maxEffectiveDepthM.toFixed(2)} m effective depth`}
          />
          <div className="text-[11px] text-neutral-400 flex flex-col gap-0.5">
            <div>
              Required:{' '}
              <strong className="text-neutral-200">{t.requiredEffectiveM3.toFixed(1)} m³</strong>
            </div>
            <div>
              Provided:{' '}
              <strong className="text-neutral-200">{t.providedEffectiveM3.toFixed(1)} m³</strong>
            </div>
            <div>
              Effective depth:{' '}
              <strong className="text-neutral-200">{t.effectiveDepthM.toFixed(2)} m</strong>
            </div>
          </div>
        </>
      ) : (
        <div className="text-[10px] text-neutral-500" data-testid="tank-fit-status">
          Fit status appears once the design is calculated.
        </div>
      )}
      <div className="text-[11px] text-neutral-400" data-testid="tank-suction-route">
        Suction route:{' '}
        {!route ? (
          <span className="text-neutral-500">draw the pump room to route the suction.</span>
        ) : route.adjacent ? (
          <strong className="text-neutral-200">adjacent - straight through the shared wall</strong>
        ) : (
          <strong className="text-neutral-200">
            {route.lengthM.toFixed(2)} m, {route.elbows90} elbows
          </strong>
        )}
      </div>
      <button
        type="button"
        className={`${btnGhost} flex items-center justify-center gap-1.5`}
        disabled={disabled}
        data-testid="tank-remove"
        onClick={removeTank}
      >
        <Trash2 size={12} /> Remove tank
      </button>
    </div>
  )
}
