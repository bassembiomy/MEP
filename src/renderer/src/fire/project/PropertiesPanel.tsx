import React from 'react'
import { Lock, SlidersHorizontal } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import {
  resolveLevel,
  systemKindForProtection
} from '../../engine/fireProtection/project/fireProjectModel'
import { polygonAreaM2 } from '../../engine/fireProtection/project/levelGeometry'
import { ROOM_TYPES, findRoomType } from '../../engine/fireProtection/project/roomTypes'
import type { HazardClass } from '../../engine/fireProtection/fpTypes'
import type {
  FireSystem,
  Id,
  ProtectionKind,
  ResolvedLevel
} from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost, inputCls } from './Dialogs'
import { CommitInput, Field } from './propFields'
import { PumpRoomRectProps, TankProps } from './PumpRoomTankProps'
import { PumpRoomProps } from './PumpRoomProps'
import { RoomHeadsProps } from './RoomHeadsProps'
import { RoomAgentProps } from './RoomAgentProps'
import { LevelRiserProps } from './LevelRiserProps'
import { LevelFdcProps } from './LevelFdcProps'
import { FeUnitProps, LevelFeProps } from './FeProps'

const HAZARD_OPTIONS: { value: HazardClass; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'ordinary-1', label: 'Ordinary 1' },
  { value: 'ordinary-2', label: 'Ordinary 2' },
  { value: 'extra-1', label: 'Extra 1' },
  { value: 'extra-2', label: 'Extra 2' }
]
const PROTECTION_OPTIONS: { value: ProtectionKind; label: string }[] = [
  { value: 'sprinkler', label: 'Sprinkler' },
  { value: 'clean-agent-fm200', label: 'Clean agent (FM-200)' },
  { value: 'co2', label: 'CO2' },
  { value: 'none', label: 'None' }
]

const OverrideRow: React.FC<{
  label: string
  overridden: boolean
  disabled: boolean
  onToggle: (on: boolean) => void
  children: React.ReactNode
}> = ({ label, overridden, disabled, onToggle, children }) => (
  <div className="flex flex-col gap-1">
    <div className="flex items-center justify-between text-[10px] font-bold text-neutral-500 uppercase">
      {label}
      <label className="flex items-center gap-1 normal-case font-normal text-neutral-400">
        <input
          type="checkbox"
          className="accent-red-600"
          checked={overridden}
          disabled={disabled}
          onChange={(e) => onToggle(e.target.checked)}
        />
        override
      </label>
    </div>
    {children}
  </div>
)

export const PropertiesPanel: React.FC = () => {
  const {
    project,
    selection,
    updateLevel,
    updateRoom,
    updateStairArea,
    confirmScale,
    renameSystem,
    removeNoGoArea
  } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      selection: s.selection,
      updateLevel: s.updateLevel,
      updateRoom: s.updateRoom,
      updateStairArea: s.updateStairArea,
      confirmScale: s.confirmScale,
      renameSystem: s.renameSystem,
      removeNoGoArea: s.removeNoGoArea
    }))
  )

  const levelId: Id | undefined =
    selection.kind === 'level' ||
    selection.kind === 'room' ||
    selection.kind === 'stair' ||
    selection.kind === 'nogo' ||
    selection.kind === 'pumpRoomRect' ||
    selection.kind === 'tank' ||
    selection.kind === 'extinguisher' ||
    selection.kind === 'system'
      ? selection.levelId
      : undefined
  const level = levelId ? project.levels.find((l) => l.id === levelId) : undefined
  let resolved: ResolvedLevel | null = null
  if (level) {
    try {
      resolved = resolveLevel(project, level.id)
    } catch {
      resolved = null
    }
  }
  const covered = !!level && level.typicalOf !== null
  const finished = !!resolved && resolved.status === 'finished'
  const locked = covered || finished
  const lockReason = covered
    ? 'Covered by a typical floor: edit the typical owner level.'
    : finished
      ? 'Floor finished: untick Floor finished to edit.'
      : ''

  const header = (title: string): React.ReactNode => (
    <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-300 uppercase tracking-wider">
      <SlidersHorizontal size={13} className="text-red-500" /> {title}
    </div>
  )
  const lockNote = locked ? (
    <div className="flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1">
      <Lock size={11} className="shrink-0 mt-0.5" /> {lockReason}
    </div>
  ) : null

  let body: React.ReactNode = (
    <div className="text-[11px] text-neutral-500">
      Select a level, a room, a stair area or a system to see its properties.
    </div>
  )

  if (selection.kind === 'project') {
    body = (
      <div className="text-[11px] text-neutral-500">
        Project settings are on the Project tab in the centre pane.
      </div>
    )
  } else if (selection.kind === 'pumpRoom') {
    body = <PumpRoomProps />
  } else if (selection.kind === 'pumpRoomRect') {
    body = <PumpRoomRectProps />
  } else if (selection.kind === 'tank') {
    body = <TankProps />
  } else if (level && resolved && selection.kind === 'level') {
    const r = resolved
    body = (
      <div className="flex flex-col gap-3" data-testid="props-level">
        {lockNote}
        <Field label="Name">
          <CommitInput
            value={level.name}
            testId="prop-level-name"
            onCommit={(v) => v.trim() && updateLevel(level.id, { name: v.trim() })}
          />
        </Field>
        <Field label="Elevation (m)">
          <CommitInput
            numeric
            value={level.elevationM}
            disabled={locked}
            onCommit={(v) => v !== '' && updateLevel(level.id, { elevationM: Number(v) })}
          />
        </Field>
        <Field label="Floor-to-floor (m)">
          <CommitInput
            numeric
            value={level.floorToFloorM}
            disabled={locked || level.isRoof}
            onCommit={(v) => v !== '' && updateLevel(level.id, { floorToFloorM: Number(v) })}
          />
        </Field>
        <label className="flex items-center gap-2 text-xs text-neutral-300">
          <input
            type="checkbox"
            className="accent-red-600"
            checked={level.isRoof}
            disabled={locked}
            onChange={(e) =>
              updateLevel(level.id, {
                isRoof: e.target.checked,
                ...(e.target.checked ? { floorToFloorM: 0 } : { floorToFloorM: 3.5 })
              })
            }
          />
          Roof level
        </label>
        <div className="border-t border-neutral-850 pt-2 flex flex-col gap-1 text-[11px] text-neutral-400">
          <div className="text-[10px] font-bold text-neutral-500 uppercase">Drawing</div>
          {r.drawing ? (
            <>
              <div className="font-mono text-neutral-300 break-all" data-testid="prop-drawing-file">
                {r.drawing.fileName}
              </div>
              <div data-testid="prop-scale-source">
                Scale source: <strong>{r.drawing.scaleSource}</strong> (
                {r.drawing.metresPerUnit.toPrecision(4)} m / unit)
              </div>
              {r.drawing.scaleSource === 'assumed' ? (
                <>
                  <div className="text-amber-400">
                    The drawing has no units header; millimetres are assumed. Confirm it or
                    calibrate with two points.
                  </div>
                  <button
                    type="button"
                    data-testid="confirm-scale"
                    disabled={locked}
                    onClick={() => confirmScale(level.id)}
                    className={btnGhost}
                  >
                    Confirm scale
                  </button>
                </>
              ) : (
                <div className="text-emerald-500">Scale confirmed</div>
              )}
            </>
          ) : (
            <div className="text-neutral-500">No drawing imported yet.</div>
          )}
        </div>
        <LevelRiserProps levelId={level.id} locked={locked} />
        <LevelFdcProps levelId={level.id} />
        <LevelFeProps levelId={level.id} locked={locked} />
      </div>
    )
  } else if (level && resolved && selection.kind === 'room') {
    const room = resolved.rooms.find((x) => x.id === selection.id)
    if (!room) {
      body = <div className="text-[11px] text-neutral-500">Room not found.</div>
    } else {
      const mpu = resolved.drawing?.metresPerUnit ?? 0.001
      const kind = systemKindForProtection(room.protection)
      const systems = kind ? resolved.systems.filter((s) => s.kind === kind) : []
      const type = findRoomType(room.roomTypeId)
      body = (
        <div className="flex flex-col gap-3" data-testid="props-room">
          {lockNote}
          <Field label="Name">
            <CommitInput
              value={room.name}
              disabled={locked}
              testId="prop-room-name"
              onCommit={(v) => updateRoom(level.id, room.id, { name: v })}
            />
          </Field>
          <Field label="Room type">
            <select
              className={inputCls}
              value={room.roomTypeId}
              disabled={locked}
              data-testid="prop-room-type"
              onChange={(e) => updateRoom(level.id, room.id, { roomTypeId: e.target.value })}
            >
              {ROOM_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
              {!type && <option value={room.roomTypeId}>{room.roomTypeId} (unknown)</option>}
            </select>
          </Field>
          <OverrideRow
            label="Hazard"
            overridden={room.hazardOverridden}
            disabled={locked}
            onToggle={(on) =>
              on
                ? updateRoom(level.id, room.id, { hazard: room.hazard })
                : updateRoom(level.id, room.id, { resetOverrides: ['hazard'] })
            }
          >
            <select
              className={inputCls}
              value={room.hazard}
              disabled={locked || !room.hazardOverridden}
              onChange={(e) =>
                updateRoom(level.id, room.id, { hazard: e.target.value as HazardClass })
              }
            >
              {HAZARD_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </OverrideRow>
          <OverrideRow
            label="Protection"
            overridden={room.protectionOverridden}
            disabled={locked}
            onToggle={(on) =>
              on
                ? updateRoom(level.id, room.id, { protection: room.protection })
                : updateRoom(level.id, room.id, { resetOverrides: ['protection'] })
            }
          >
            <select
              className={inputCls}
              value={room.protection}
              disabled={locked || !room.protectionOverridden}
              onChange={(e) =>
                updateRoom(level.id, room.id, { protection: e.target.value as ProtectionKind })
              }
            >
              {PROTECTION_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </OverrideRow>
          <OverrideRow
            label="Ceiling height (m)"
            overridden={room.ceilingOverridden}
            disabled={locked}
            onToggle={(on) =>
              on
                ? updateRoom(level.id, room.id, { ceilingHeightM: room.ceilingHeightM })
                : updateRoom(level.id, room.id, { resetOverrides: ['ceiling'] })
            }
          >
            <CommitInput
              numeric
              value={room.ceilingHeightM}
              disabled={locked || !room.ceilingOverridden}
              onCommit={(v) =>
                v !== '' && updateRoom(level.id, room.id, { ceilingHeightM: Number(v) })
              }
            />
          </OverrideRow>
          <Field label="Protecting system">
            <select
              className={inputCls}
              value={room.systemId ?? ''}
              disabled={locked || room.protection === 'none'}
              data-testid="prop-room-system"
              onChange={(e) =>
                updateRoom(level.id, room.id, {
                  systemId: e.target.value === '' ? null : e.target.value
                })
              }
            >
              <option value="">
                {room.protection === 'none' ? 'Not required' : '- none assigned -'}
              </option>
              {systems.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="text-[11px] text-neutral-400">
            Area:{' '}
            <strong className="font-mono text-neutral-200" data-testid="prop-room-area">
              {polygonAreaM2(room.polygon, mpu).toFixed(1)} m²
            </strong>
          </div>
          {room.protection === 'sprinkler' && (
            <RoomHeadsProps levelId={level.id} roomId={room.id} locked={locked} />
          )}
          {(room.protection === 'clean-agent-fm200' || room.protection === 'co2') && (
            <RoomAgentProps levelId={level.id} roomId={room.id} locked={locked} />
          )}
        </div>
      )
    }
  } else if (level && selection.kind === 'extinguisher' && selection.id) {
    body = (
      <div className="flex flex-col gap-3">
        {lockNote}
        <FeUnitProps levelId={level.id} unitId={selection.id} locked={locked} />
      </div>
    )
  } else if (level && resolved && selection.kind === 'stair') {
    const st = resolved.stairAreas.find((x) => x.id === selection.id)
    if (!st) {
      body = <div className="text-[11px] text-neutral-500">Stair area not found.</div>
    } else {
      body = (
        <div className="flex flex-col gap-3" data-testid="props-stair">
          {lockNote}
          <Field label="Stair tag">
            <CommitInput
              value={st.tag}
              disabled={locked}
              testId="prop-stair-tag"
              onCommit={(v) => v.trim() && updateStairArea(level.id, st.id, { tag: v.trim() })}
            />
          </Field>
          <label className="flex items-center gap-2 text-xs text-neutral-300">
            <input
              type="checkbox"
              className="accent-red-600"
              checked={st.servesRoof}
              disabled={locked}
              onChange={(e) => updateStairArea(level.id, st.id, { servesRoof: e.target.checked })}
            />
            Serves the roof
          </label>
          <div className="text-[10px] text-neutral-500">
            The same tag on several levels is one stair / standpipe riser.
          </div>
        </div>
      )
    }
  } else if (level && resolved && selection.kind === 'nogo') {
    const ng = resolved.noGoAreas.find((x) => x.id === selection.id)
    if (!ng) {
      body = <div className="text-[11px] text-neutral-500">No-go area not found.</div>
    } else {
      body = (
        <div className="flex flex-col gap-3" data-testid="props-nogo">
          {lockNote}
          <div className="text-[11px] text-neutral-400">
            <strong className="text-neutral-200">{ng.label}</strong> -{' '}
            {polygonAreaM2(ng.polygon, resolved.drawing?.metresPerUnit ?? 0.001).toFixed(1)} m²
          </div>
          <div className="text-[10px] text-neutral-500">
            Piping is routed around this area (plus the routing clearance).
          </div>
          <button
            type="button"
            data-testid="nogo-delete"
            disabled={locked}
            title={locked ? lockReason : 'Delete this no-go area'}
            onClick={() => removeNoGoArea(level.id, ng.id)}
            className={`${btnGhost} disabled:opacity-40 disabled:cursor-default`}
          >
            Delete no-go area
          </button>
        </div>
      )
    }
  } else if (selection.kind === 'system') {
    const list: FireSystem[] = level ? (resolved?.systems ?? []) : project.pumpRoom.systems
    const sys = list.find((x) => x.id === selection.id)
    if (!sys) {
      body = <div className="text-[11px] text-neutral-500">System not found.</div>
    } else {
      const rooms = resolved ? resolved.rooms.filter((r) => r.systemId === sys.id).length : 0
      body = (
        <div className="flex flex-col gap-3" data-testid="props-system">
          {level ? lockNote : null}
          <Field label="Name">
            <CommitInput
              value={sys.name}
              disabled={level ? locked : false}
              onCommit={(v) =>
                v.trim() && renameSystem(level ? level.id : 'pumpRoom', sys.id, v.trim())
              }
            />
          </Field>
          <div className="text-[11px] text-neutral-400 flex flex-col gap-0.5">
            <div>
              Kind: <strong className="text-neutral-200">{sys.kind}</strong>
            </div>
            {sys.kind === 'sprinkler' && (
              <div>
                Type: <strong className="text-neutral-200">{sys.systemType}</strong>
              </div>
            )}
            {sys.kind === 'standpipe' && (
              <>
                <div>
                  Class: <strong className="text-neutral-200">{sys.standpipeClass}</strong>
                </div>
                <div>
                  Type: <strong className="text-neutral-200">{sys.systemType}</strong>
                </div>
              </>
            )}
            {level && <div>Rooms protected: {rooms}</div>}
          </div>
        </div>
      )
    }
  }

  const title =
    selection.kind === 'level'
      ? `Level ${level?.name ?? ''}`
      : selection.kind === 'room'
        ? 'Room'
        : selection.kind === 'stair'
          ? 'Stair area'
          : selection.kind === 'nogo'
            ? 'No-go area'
            : selection.kind === 'system'
              ? 'System'
              : selection.kind === 'pumpRoom' || selection.kind === 'pumpRoomRect'
                ? 'Pump room'
                : selection.kind === 'tank'
                  ? 'Fire water tank'
                  : 'Properties'

  return (
    <div
      className="bg-neutral-900 border border-neutral-850 rounded-2xl p-4 flex flex-col gap-3"
      data-testid="properties-panel"
    >
      {header(title)}
      {body}
    </div>
  )
}
