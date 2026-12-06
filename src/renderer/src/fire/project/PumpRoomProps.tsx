/** Properties of the Pump Room node (sub-project 9): drawing, alignment, tank wall, status, violations; plus the tank props. */
import React, { useMemo } from 'react'
import { Lock, Trash2, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { pumpRoomLevelId, useFireProjectStore } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import {
  alignAngleDeg,
  alignMap,
  alignScale
} from '../../engine/fireProtection/project/pumpRoomGeometry'
import type { DrawingAlignment } from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost, inputCls } from './Dialogs'
import { CommitInput, Field } from './propFields'
import { TankProps } from './PumpRoomTankProps'
import { modeText, nfpaText, pumpRoomStatus, pumpRoomViolations } from './pumpRoomUi'

const num = (v: string): number | null =>
  v !== '' && Number.isFinite(Number(v)) ? Number(v) : null
const r3 = (v: number): number => Math.round(v * 1000) / 1000

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="flex flex-col gap-2 border-t border-neutral-850 pt-2">
    <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider">{title}</span>
    {children}
  </div>
)

/** Alignment of unit length 1000 along x: translation (tx, ty), rotation and scale. */
function alignmentFrom(tx: number, ty: number, rotDeg: number, scale: number): DrawingAlignment {
  const a = (rotDeg * Math.PI) / 180
  const L = 1000
  return {
    from: [
      { x: 0, y: 0 },
      { x: L, y: 0 }
    ],
    to: [
      { x: tx, y: ty },
      { x: tx + L * scale * Math.cos(a), y: ty + L * scale * Math.sin(a) }
    ]
  }
}

export const PumpRoomProps: React.FC = () => {
  const {
    project,
    prLevelChoice,
    setPrLevelChoice,
    setPumpRoomPolygon,
    removePumpRoomDrawing,
    setPumpRoomAlignment,
    setTankWallEdge,
    updatePumpRoom,
    removePumpRoom,
    resetEquipmentOverrides,
    refitPumpRoom,
    showPumpRoomAt,
    setPrTool,
    undoable
  } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      prLevelChoice: s.prLevelChoice,
      setPrLevelChoice: s.setPrLevelChoice,
      setPumpRoomPolygon: s.setPumpRoomPolygon,
      removePumpRoomDrawing: s.removePumpRoomDrawing,
      setPumpRoomAlignment: s.setPumpRoomAlignment,
      setTankWallEdge: s.setTankWallEdge,
      updatePumpRoom: s.updatePumpRoom,
      removePumpRoom: s.removePumpRoom,
      resetEquipmentOverrides: s.resetEquipmentOverrides,
      refitPumpRoom: s.refitPumpRoom,
      showPumpRoomAt: s.showPumpRoomAt,
      setPrTool: s.setPrTool,
      undoable: s.overrideHistory.length
    }))
  )
  const result = useFireProtectionStore((s) => s.result)
  const pr = project.pumpRoom
  const disabled = project.status === 'finished'
  const status = useMemo(() => pumpRoomStatus(project, result), [project, result])
  const violations = useMemo(() => pumpRoomViolations(result), [result])
  const levelId = pumpRoomLevelId(project, prLevelChoice)
  const owners = project.levels.filter((l) => l.typicalOf === null)
  const level = project.levels.find((l) => l.id === levelId)
  const drawing = pr.drawing
  const nPts = pr.roomPolygon ? pr.roomPolygon.length / 2 : 0
  const al = pr.alignment
  const t0 = alignMap(al)([0, 0])
  const rot = al ? alignAngleDeg(al) : 0
  const scale = al ? alignScale(al) : 1
  const setAlign = (tx: number, ty: number, r: number, s: number): void =>
    setPumpRoomAlignment(alignmentFrom(tx, ty, r, s))
  const changeLevel = (id: string): void => {
    if (!pr.roomPolygon) {
      setPrLevelChoice(id)
      return
    }
    if (id === pr.levelId) return
    if (
      Object.keys(pr.overrides).length > 0 &&
      !window.confirm(
        'Moving the pump room to another level clears the equipment moves and rotations. Continue?'
      )
    )
      return
    setPumpRoomPolygon(pr.roomPolygon, id)
  }

  return (
    <div className="flex flex-col gap-3" data-testid="props-pumproom-editor">
      {disabled && (
        <div className="flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1">
          <Lock size={11} className="shrink-0 mt-0.5" /> Project finished: untick Project finished
          to edit.
        </div>
      )}
      <div
        data-testid="pr-status"
        data-mode={status.customized > 0 ? 'customized' : 'auto'}
        data-customized={status.customized}
        data-violations={status.violations}
        className={`text-[11px] rounded-lg border px-2 py-1.5 flex flex-col gap-0.5 ${
          !status.designed
            ? 'text-neutral-400 bg-neutral-950 border-neutral-800'
            : status.violations === 0
              ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
              : 'text-red-400 bg-red-500/10 border-red-500/30'
        }`}
      >
        <span>
          Layout: <strong>{modeText(status)}</strong>
        </span>
        <span>
          NFPA: <strong>{nfpaText(status)}</strong>
        </span>
      </div>

      <Section title="Room">
        <Field label="Pump room level">
          <select
            className={inputCls}
            value={levelId ?? ''}
            disabled={disabled || owners.length === 0}
            data-testid="pr-level"
            onChange={(e) => changeLevel(e.target.value)}
          >
            {owners.length === 0 && <option value="">No levels</option>}
            {owners.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.elevationM} m)
              </option>
            ))}
          </select>
        </Field>
        <div className="text-[11px] text-neutral-400" data-testid="pr-room-info">
          {nPts > 0 ? (
            <>
              Outline: <strong className="text-neutral-200">{nPts} points</strong>
              {level ? ` on ${level.name}` : ''}
            </>
          ) : (
            'Not drawn - use the Room tool.'
          )}
        </div>
        <Field label="Clear height (m)">
          <CommitInput
            numeric
            value={pr.clearHeightM ?? ''}
            disabled={disabled}
            testId="prop-pr-clear"
            onCommit={(v) => updatePumpRoom({ clearHeightM: num(v) })}
          />
          {pr.clearHeightM === null && level && (
            <span className="normal-case font-normal text-neutral-500">
              Auto: {(level.floorToFloorM - 0.5).toFixed(2)} m (floor-to-floor - 0.5 m)
            </span>
          )}
        </Field>
        <Field label="Tank wall edge">
          <select
            className={inputCls}
            value={String(pr.tankWallEdge)}
            disabled={disabled || nPts === 0}
            data-testid="pr-wall-select"
            onChange={(e) =>
              setTankWallEdge(e.target.value === 'auto' ? 'auto' : Number(e.target.value))
            }
          >
            <option value="auto">
              Auto{result?.room.pose ? ` (edge ${result.room.pose.edge + 1})` : ''}
            </option>
            {Array.from({ length: nPts }, (_, i) => (
              <option key={i} value={i}>
                Edge {i + 1} (point {i + 1} to {((i + 1) % nPts) + 1})
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          className={btnGhost}
          disabled={disabled || nPts === 0}
          data-testid="pr-pick-wall"
          onClick={() => setPrTool('wall')}
        >
          Pick the tank wall on the drawing
        </button>
      </Section>

      <Section title="Drawing">
        <div className="text-[11px] text-neutral-400" data-testid="pr-drawing-info">
          {drawing ? (
            <>
              <strong className="text-neutral-200">{drawing.fileName}</strong> (
              {drawing.sourceFormat.toUpperCase()}, {drawing.metresPerUnit} m / unit)
            </>
          ) : (
            'No pump room drawing: the room is drawn on the level drawing. Use Import drawing in the toolbar.'
          )}
        </div>
        {drawing && (
          <button
            type="button"
            className={`${btnGhost} flex items-center justify-center gap-1.5`}
            disabled={disabled}
            data-testid="pr-drawing-remove"
            onClick={removePumpRoomDrawing}
          >
            <X size={12} /> Remove the pump room drawing
          </button>
        )}
      </Section>

      <Section title="Alignment to the level drawing">
        <div className="text-[11px] text-neutral-400" data-testid="pr-align-info">
          {al
            ? `Aligned: rotation ${r3(rot)} deg, offset (${r3(t0[0])}, ${r3(t0[1])}), scale ${r3(scale)}.`
            : 'Not aligned: both drawings use the same coordinates.'}
        </div>
        <div className="text-[10px] text-neutral-500">
          Use the Align to level tool (2 points here, then the same 2 points on the level), or enter
          the offset and rotation.
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Offset X">
            <CommitInput
              numeric
              value={r3(t0[0])}
              disabled={disabled}
              testId="pr-align-x"
              onCommit={(v) => {
                const n = num(v)
                if (n !== null) setAlign(n, t0[1], rot, scale)
              }}
            />
          </Field>
          <Field label="Offset Y">
            <CommitInput
              numeric
              value={r3(t0[1])}
              disabled={disabled}
              testId="pr-align-y"
              onCommit={(v) => {
                const n = num(v)
                if (n !== null) setAlign(t0[0], n, rot, scale)
              }}
            />
          </Field>
          <Field label="Rotation">
            <CommitInput
              numeric
              value={r3(rot)}
              disabled={disabled}
              testId="pr-align-rot"
              onCommit={(v) => {
                const n = num(v)
                if (n !== null) setAlign(t0[0], t0[1], n, scale)
              }}
            />
          </Field>
        </div>
        {al && (
          <button
            type="button"
            className={btnGhost}
            disabled={disabled}
            data-testid="pr-align-clear"
            onClick={() => setPumpRoomAlignment(null)}
          >
            Clear the alignment
          </button>
        )}
      </Section>

      <Section title={`Violations (${violations.length})`}>
        {!status.designed ? (
          <div className="text-[11px] text-neutral-500">
            Draw the pump room to design and check the layout.
          </div>
        ) : violations.length === 0 ? (
          <div className="text-[11px] text-emerald-400" data-testid="pr-violations-none">
            No NFPA violations in the layout.
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5 max-h-72 overflow-auto" data-testid="pr-violations">
            {violations.map((v) => {
              const loc = v.check.location
              return (
                <li key={`${v.n}-${v.check.id}`}>
                  <button
                    type="button"
                    data-testid="pr-violation"
                    data-id={v.check.id}
                    data-n={v.n}
                    title={loc ? 'Zoom to the violation' : 'No location'}
                    onClick={() => loc && showPumpRoomAt(loc.x, loc.y)}
                    className="w-full text-left flex gap-2 items-start rounded-lg border border-red-500/30 bg-red-500/5 px-2 py-1.5 cursor-pointer hover:bg-red-500/10"
                  >
                    <span className="shrink-0 w-5 h-5 rounded-full border-2 border-red-500 text-[10px] font-bold text-red-300 flex items-center justify-center">
                      {v.n}
                    </span>
                    <span className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[11px] font-semibold text-neutral-200">
                        {v.check.title}
                      </span>
                      <span className="text-[9px] text-orange-400/80 font-mono">
                        {v.check.reference}
                      </span>
                      <span className="text-[10px] text-neutral-400 leading-snug">
                        {v.check.detail}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      <Section title="Layout">
        <div className="flex gap-2">
          <button
            type="button"
            className={`${btnGhost} flex-1`}
            disabled={disabled || status.customized === 0}
            data-testid="pr-props-reset-all"
            onClick={resetEquipmentOverrides}
          >
            Reset all
          </button>
          <button
            type="button"
            className={`${btnGhost} flex-1`}
            disabled={disabled || nPts === 0}
            data-testid="pr-props-refit"
            onClick={refitPumpRoom}
          >
            Re-fit
          </button>
        </div>
        <div className="text-[10px] text-neutral-500">
          Drag equipment on the canvas; R rotates; Ctrl+Z undoes ({undoable} step
          {undoable === 1 ? '' : 's'}).
        </div>
        {pr.rect && (
          <button
            type="button"
            className={`${btnGhost} flex items-center justify-center gap-1.5`}
            disabled={disabled}
            data-testid="pr-remove"
            onClick={removePumpRoom}
          >
            <Trash2 size={12} /> Remove pump room
          </button>
        )}
      </Section>

      {project.tank && (
        <Section title="Fire water tank">
          <TankProps />
        </Section>
      )}
    </div>
  )
}
