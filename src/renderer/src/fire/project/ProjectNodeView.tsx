import React, { useState } from 'react'
import { AlertTriangle, Box, Cylinder } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import {
  validateLevelForFinish,
  validateProjectForFinish
} from '../../engine/fireProtection/project/fireProjectModel'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import { writeIfc } from '../../engine/fireProtection/export/ifcWriter'
import { cleanFileName } from '../../engine/fireProtection/export/exportPackage'
import { downloadText } from '../download'
import { FireInputPanel } from '../FireInputPanel'
import { FireLevelCanvas } from './FireLevelCanvas'
import { LevelToolbar } from './LevelToolbar'
import { defaultRoutingSettings } from '../../engine/fireProtection/project/fireProjectModel'
import { useLevelEditState } from './levelEditState'
import { ConfirmDialog, inputCls } from './Dialogs'
import { StatusGlyph } from './ProjectTree'
import { PumpRoomWorkspace } from './PumpRoomWorkspace'

const Card: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="bg-neutral-900 border border-neutral-850 rounded-2xl p-4 flex flex-col gap-3">
    <span className="text-xs font-bold text-neutral-300 uppercase tracking-wider">{title}</span>
    {children}
  </div>
)

const IssueList: React.FC<{ messages: string[]; testId: string }> = ({ messages, testId }) =>
  messages.length === 0 ? null : (
    <ul data-testid={testId} className="flex flex-col gap-1">
      {messages.map((m, i) => (
        <li key={i} className="flex items-start gap-1.5 text-[11px] text-amber-400">
          <AlertTriangle size={12} className="shrink-0 mt-0.5" /> {m}
        </li>
      ))}
    </ul>
  )

const FinishCheck: React.FC<{
  testId: string
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
}> = ({ testId, label, checked, disabled, onChange }) => (
  <label
    className={`flex items-center gap-2 text-sm font-bold ${disabled ? 'text-neutral-600' : 'text-neutral-200 cursor-pointer'}`}
  >
    <input
      type="checkbox"
      data-testid={testId}
      className="accent-emerald-600 w-4 h-4"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
    {label}
  </label>
)

const BField: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="flex flex-col gap-1 text-[10px] font-bold text-neutral-500 uppercase">
    {label}
    {children}
  </label>
)

const MIN_CLEARANCE = 0.05
const MAX_CLEARANCE = 1.0

/** Routing obstacles: DXF layers treated as obstacles and the clearance around every obstacle. */
const RoutingCard: React.FC = () => {
  const { project, setRoutingSettings } = useFireProjectStore(
    useShallow((s) => ({ project: s.project, setRoutingSettings: s.setRoutingSettings }))
  )
  const routing = project.routing ?? defaultRoutingSettings()
  const names = new Set<string>()
  for (const l of project.levels) for (const ly of l.drawing?.layers ?? []) names.add(ly.name)
  for (const n of routing.obstacleLayers) names.add(n)
  const sorted = [...names].sort((a, b) => a.localeCompare(b))
  const [draft, setDraft] = useState<{ base: number; text: string } | null>(null)
  const text = draft && draft.base === routing.clearanceM ? draft.text : String(routing.clearanceM)
  const commit = (): void => {
    if (!draft) return
    const v = Number(draft.text)
    setDraft(null)
    if (draft.text.trim() === '' || !Number.isFinite(v)) return
    setRoutingSettings({ clearanceM: Math.min(MAX_CLEARANCE, Math.max(MIN_CLEARANCE, v)) })
  }
  return (
    <Card title="Routing">
      <div className="text-[10px] text-neutral-500" data-testid="routing-hint">
        Stairs, shafts, lifts, electrical rooms and similar spaces are avoided automatically. Piping
        also avoids the layers ticked below and any no-go areas drawn on a level. Changing these
        reopens finished levels.
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-neutral-500 uppercase">Obstacle layers</span>
        {sorted.length === 0 ? (
          <span className="text-[11px] text-neutral-600">
            Import a drawing on a level to list its layers.
          </span>
        ) : (
          <div className="max-h-48 overflow-auto flex flex-col gap-1" data-testid="routing-layers">
            {sorted.map((name) => (
              <label key={name} className="flex items-center gap-2 text-xs text-neutral-300">
                <input
                  type="checkbox"
                  data-testid={`routing-layer-${name}`}
                  className="accent-red-600"
                  checked={routing.obstacleLayers.includes(name)}
                  onChange={(e) =>
                    setRoutingSettings({
                      obstacleLayers: e.target.checked
                        ? [...routing.obstacleLayers, name]
                        : routing.obstacleLayers.filter((n) => n !== name)
                    })
                  }
                />
                <span className="truncate">{name}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <BField label="Clearance around obstacles (m)">
        <input
          type="number"
          data-testid="routing-clearance"
          className={inputCls}
          min={MIN_CLEARANCE}
          max={MAX_CLEARANCE}
          step={0.05}
          value={text}
          onChange={(e) => setDraft({ base: routing.clearanceM, text: e.target.value })}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
      </BField>
    </Card>
  )
}

export const ProjectNodeView: React.FC = () => {
  const { project, updateInfo, updateBuilding, setProjectFinished } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      updateInfo: s.updateInfo,
      updateBuilding: s.updateBuilding,
      setProjectFinished: s.setProjectFinished
    }))
  )
  const b = project.building
  const issues = validateProjectForFinish(project)
  const finished = project.status === 'finished'
  const num = (v: string): number | undefined =>
    v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v)
  return (
    <div className="flex flex-col gap-4" data-testid="project-node-view">
      <Card title="Project finish">
        <div className="flex items-center gap-2 text-[11px] text-neutral-400">
          <StatusGlyph status={project.status} />
          Status: <strong className="text-neutral-200">{project.status}</strong>
          {project.status === 'stale' && (
            <span className="text-amber-400">
              - a floor was reopened; tick Project finished again.
            </span>
          )}
        </div>
        <FinishCheck
          testId="project-finished"
          label="Project finished"
          checked={finished}
          onChange={(v) => setProjectFinished(v)}
        />
        {!finished && <IssueList testId="project-issues" messages={issues.map((i) => i.message)} />}
      </Card>

      <RoutingCard />

      <Card title="Export">
        <button
          type="button"
          data-testid="export-ifc"
          onClick={() =>
            downloadText(
              `${cleanFileName(project.info.number || project.info.name || 'PROJECT')}.ifc`,
              writeIfc(project, useFireProtectionStore.getState().result),
              'application/x-step'
            )
          }
          className="self-start flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-200 hover:text-red-400 cursor-pointer"
        >
          <Box size={13} /> Export IFC
        </button>
        <span className="text-[10px] text-neutral-500">
          IFC4 for Revit (Link IFC), ArchiCAD, Navisworks
        </span>
      </Card>

      <Card title="Project & building">
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <BField label="Project name">
              <input
                className={inputCls}
                value={project.info.name}
                onChange={(e) => updateInfo({ name: e.target.value })}
              />
            </BField>
          </div>
          <BField label="Project no.">
            <input
              className={inputCls}
              value={project.info.number}
              onChange={(e) => updateInfo({ number: e.target.value })}
            />
          </BField>
          <BField label="Designer">
            <input
              className={inputCls}
              value={project.info.designer}
              onChange={(e) => updateInfo({ designer: e.target.value })}
            />
          </BField>
          <BField label="Occupancy">
            <input
              className={inputCls}
              value={b.occupancy}
              onChange={(e) => updateBuilding({ occupancy: e.target.value })}
            />
          </BField>
          <BField label="Building height (m)">
            <input
              type="number"
              step="any"
              className={inputCls}
              value={b.heightM}
              onChange={(e) => updateBuilding({ heightM: num(e.target.value) ?? 0 })}
            />
          </BField>
          <BField label="Fire dept access level (m)">
            <input
              type="number"
              step="any"
              className={inputCls}
              value={b.fireDeptAccessElevationM}
              onChange={(e) =>
                updateBuilding({ fireDeptAccessElevationM: num(e.target.value) ?? 0 })
              }
            />
          </BField>
          <BField label="Pump room FFL (m)">
            <input
              type="number"
              step="any"
              placeholder="Lowest level"
              className={inputCls}
              value={b.pumpRoomFloorElevationM ?? ''}
              onChange={(e) => updateBuilding({ pumpRoomFloorElevationM: num(e.target.value) })}
            />
          </BField>
          {(
            [
              ['highRise', 'High-rise building'],
              ['sprinklered', 'Building fully sprinklered'],
              ['roofSlopeLessThan4in12', 'Roof slope < 4:12']
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center gap-2 text-xs text-neutral-300 col-span-2"
            >
              <input
                type="checkbox"
                className="accent-red-600"
                checked={b[key]}
                onChange={(e) => updateBuilding({ [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
      </Card>

      <FireInputPanel />
    </div>
  )
}

export const PumpRoomView: React.FC = () => {
  const systems = useFireProjectStore((s) => s.project.pumpRoom.systems)
  return (
    <div
      className="bg-neutral-900 border border-neutral-850 rounded-2xl p-6 flex flex-col gap-3"
      data-testid="pumproom-view"
    >
      <div className="flex items-center gap-3">
        <Cylinder size={20} className="text-neutral-500 shrink-0" />
        <span className="text-sm text-neutral-400">
          Select a level and use the Pump room tool to draw the pump room; the NFPA 20 layout is
          fitted inside it.
        </span>
      </div>
      {systems.length > 0 && (
        <ul
          className="text-[11px] text-neutral-400 flex flex-col gap-1"
          data-testid="pumproom-systems"
        >
          {systems.map((s) => (
            <li key={s.id}>
              {s.name}
              {s.kind === 'sprinkler' && s.autoAdded
                ? ' (added automatically, NFPA 20 pump room protection)'
                : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export const LevelView: React.FC<{ levelId: Id }> = ({ levelId }) => {
  const { setFloorFinished, project } = useFireProjectStore(
    useShallow((s) => ({ setFloorFinished: s.setFloorFinished, project: s.project }))
  )
  const edit = useLevelEditState(levelId)
  const [hidden, setHidden] = useState<Set<string>>(new Set(['FP-OBST']))
  const [fitSignal, setFitSignal] = useState(0)
  const [showOverlay, setShowOverlay] = useState(true)
  const [showCoverage, setShowCoverage] = useState(true)
  const [confirmReopen, setConfirmReopen] = useState(false)
  if (!edit.level || !edit.resolved) return null
  const issues = edit.covered ? [] : validateLevelForFinish(project, levelId)
  return (
    <div className="flex flex-col gap-3" data-testid="level-view">
      <div className="flex items-center gap-2 text-sm font-bold text-neutral-200">
        <StatusGlyph status={edit.resolved.status} />
        {edit.level.name}
        <span className="text-[11px] font-normal text-neutral-500 font-mono">
          {edit.level.elevationM} m
        </span>
      </div>
      <LevelToolbar
        levelId={levelId}
        hiddenLayers={hidden}
        onToggleLayer={(name) =>
          setHidden((h) => {
            const n = new Set(h)
            if (n.has(name)) n.delete(name)
            else n.add(name)
            return n
          })
        }
        onFit={() => setFitSignal((n) => n + 1)}
        showOverlay={showOverlay}
        onToggleOverlay={() => setShowOverlay((v) => !v)}
        showCoverage={showCoverage}
        onToggleCoverage={() => setShowCoverage((v) => !v)}
      />
      <FireLevelCanvas
        levelId={levelId}
        hiddenLayers={hidden}
        fitSignal={fitSignal}
        showOverlay={showOverlay}
        showCoverage={showCoverage}
      />
      <div className="bg-neutral-900 border border-neutral-850 rounded-2xl p-4 flex flex-col gap-2">
        {edit.covered ? (
          <div className="text-[11px] text-neutral-400" data-testid="floor-covered-note">
            {edit.lockReason}
          </div>
        ) : (
          <>
            <FinishCheck
              testId="floor-finished"
              label="Floor finished"
              checked={edit.finished}
              onChange={(v) => {
                if (v) setFloorFinished(levelId, true)
                else setConfirmReopen(true)
              }}
            />
            {!edit.finished && (
              <IssueList testId="floor-issues" messages={issues.map((i) => i.message)} />
            )}
            {edit.level.status === 'stale' && (
              <div className="text-[11px] text-amber-400">
                This floor was reopened; its generated piping is out of date until it is finished
                again.
              </div>
            )}
          </>
        )}
      </div>
      {confirmReopen && (
        <ConfirmDialog
          title="Reopen floor"
          message="Reopening this floor marks its generated piping (and the project riser) as out of date. Continue?"
          confirmLabel="Reopen"
          onCancel={() => setConfirmReopen(false)}
          onConfirm={() => {
            setConfirmReopen(false)
            setFloorFinished(levelId, false)
          }}
        />
      )}
    </div>
  )
}

/** Centre pane of the Project tab: switches on the tree selection. */
export const ProjectPane: React.FC = () => {
  const { selection, project } = useFireProjectStore(
    useShallow((s) => ({ selection: s.selection, project: s.project }))
  )
  if (selection.kind === 'pumpRoom') return <PumpRoomWorkspace />
  if (selection.kind === 'system' && !selection.levelId) return <PumpRoomView />
  if (
    selection.kind !== 'project' &&
    selection.levelId &&
    project.levels.some((l) => l.id === selection.levelId)
  ) {
    return <LevelView key={selection.levelId} levelId={selection.levelId} />
  }
  return <ProjectNodeView />
}
