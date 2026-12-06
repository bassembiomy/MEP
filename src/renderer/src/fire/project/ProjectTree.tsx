import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Building2,
  Check,
  Circle,
  Container,
  Cylinder,
  Flame,
  Layers,
  Plus,
  Wind,
  Zap,
  FlameKindling,
  Droplets,
  Pipette
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import { modeText, nfpaText, pumpRoomStatus } from './pumpRoomUi'
import { resolveLevel } from '../../engine/fireProtection/project/fireProjectModel'
import type {
  FireProject,
  FireSystem,
  Id,
  Level,
  LevelStatus,
  NewFireSystem,
  ProjectStatus,
  RectPlacement
} from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost, btnPrimary, ConfirmDialog, inputCls, Modal, ValueDialog } from './Dialogs'

export const StatusGlyph: React.FC<{ status: LevelStatus | ProjectStatus }> = ({ status }) => {
  if (status === 'finished')
    return (
      <span title="Finished" className="text-emerald-500 shrink-0">
        <Check size={12} />
      </span>
    )
  if (status === 'stale')
    return (
      <span title="Out of date (reopened)" className="text-amber-400 shrink-0">
        <AlertTriangle size={12} />
      </span>
    )
  return (
    <span title="Draft" className="text-neutral-500 shrink-0">
      <Circle size={11} />
    </span>
  )
}

export const SystemIcon: React.FC<{ system: FireSystem }> = ({ system }) => {
  switch (system.kind) {
    case 'sprinkler':
      return <Droplets size={11} className="text-sky-400" />
    case 'standpipe':
      return <Pipette size={11} className="text-red-400" />
    case 'extinguishers':
      return <FlameKindling size={11} className="text-orange-400" />
    case 'fm200':
      return <Wind size={11} className="text-violet-400" />
    default:
      return <Zap size={11} className="text-purple-400" />
  }
}

interface AddSystemItem {
  testId: string
  label: string
  spec: NewFireSystem
}
const ADD_SYSTEM_ITEMS: AddSystemItem[] = [
  {
    testId: 'add-system-sprinkler-wet',
    label: 'Sprinkler - wet',
    spec: { kind: 'sprinkler', systemType: 'wet' }
  },
  {
    testId: 'add-system-sprinkler-dry',
    label: 'Sprinkler - dry',
    spec: { kind: 'sprinkler', systemType: 'dry' }
  },
  {
    testId: 'add-system-sprinkler-preaction',
    label: 'Sprinkler - preaction',
    spec: { kind: 'sprinkler', systemType: 'preaction' }
  },
  {
    testId: 'add-system-sprinkler-deluge',
    label: 'Sprinkler - deluge',
    spec: { kind: 'sprinkler', systemType: 'deluge' }
  },
  { testId: 'add-system-standpipe', label: 'Standpipe', spec: { kind: 'standpipe' } },
  { testId: 'add-system-extinguishers', label: 'Extinguishers', spec: { kind: 'extinguishers' } },
  { testId: 'add-system-fm200', label: 'FM-200', spec: { kind: 'fm200' } },
  { testId: 'add-system-co2', label: 'CO2', spec: { kind: 'co2' } }
]

type MenuTarget =
  | { kind: 'project' }
  | { kind: 'pumpRoom' }
  | { kind: 'level'; levelId: Id }
  | { kind: 'system'; levelId: Id | 'pumpRoom'; systemId: Id }

interface MenuState {
  x: number
  y: number
  target: MenuTarget
}

type DialogState =
  | { type: 'addLevel' }
  | { type: 'typical'; ownerId: Id }
  | { type: 'rename'; target: MenuTarget }
  | { type: 'delete'; target: MenuTarget }
  | null

function isEmptyLevel(l: Level): boolean {
  return !l.drawing && l.rooms.length === 0 && l.stairAreas.length === 0 && l.systems.length === 0
}

const NodeRow: React.FC<{
  testId: string
  selected: boolean
  depth?: number
  onSelect: () => void
  onMenu: (e: React.MouseEvent) => void
  onAdd?: (e: React.MouseEvent) => void
  addTitle?: string
  addTestId?: string
  children: React.ReactNode
}> = ({ testId, selected, depth = 0, onSelect, onMenu, onAdd, addTitle, addTestId, children }) => (
  <div
    data-testid={testId}
    onClick={onSelect}
    onContextMenu={(e) => {
      e.preventDefault()
      onSelect()
      onMenu(e)
    }}
    style={{ paddingLeft: 8 + depth * 14 }}
    className={`group flex items-center gap-1.5 pr-1.5 py-1 rounded-lg cursor-pointer text-xs ${
      selected ? 'bg-red-600/20 text-neutral-100' : 'text-neutral-300 hover:bg-neutral-850'
    }`}
  >
    {children}
    {onAdd && <span className="flex-1" />}
    {onAdd && (
      <button
        type="button"
        title={addTitle}
        data-testid={addTestId}
        onClick={(e) => {
          e.stopPropagation()
          onAdd(e)
        }}
        className="opacity-60 group-hover:opacity-100 text-neutral-400 hover:text-red-400 cursor-pointer"
      >
        <Plus size={13} />
      </button>
    )}
  </div>
)

const AddLevelDialog: React.FC<{ project: FireProject; onClose: () => void }> = ({
  project,
  onClose
}) => {
  const addLevel = useFireProjectStore((s) => s.addLevel)
  const top = [...project.levels].filter((l) => !l.isRoof).pop()
  const [name, setName] = useState(project.levels.length === 0 ? 'GF' : `L${project.levels.length}`)
  const [elev, setElev] = useState(
    top ? String(Math.round((top.elevationM + top.floorToFloorM) * 100) / 100) : '0'
  )
  const [ftf, setFtf] = useState('3.5')
  const [roof, setRoof] = useState(false)
  const valid = name.trim() !== '' && Number.isFinite(Number(elev)) && elev !== ''
  const submit = (): void => {
    if (!valid) return
    const id = addLevel({
      name: name.trim(),
      elevationM: Number(elev),
      floorToFloorM: roof ? 0 : Number(ftf) || 3.5,
      isRoof: roof
    })
    if (id) onClose()
  }
  const field = (label: string, node: React.ReactNode): React.ReactNode => (
    <label className="flex flex-col gap-1 text-[10px] font-bold text-neutral-500 uppercase">
      {label}
      {node}
    </label>
  )
  return (
    <Modal title="Add level" onClose={onClose} testId="add-level-dialog">
      {field(
        'Name',
        <input
          autoFocus
          data-testid="level-name"
          className={inputCls}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
      )}
      {field(
        'Elevation (m)',
        <input
          data-testid="level-elevation"
          type="number"
          step="any"
          className={inputCls}
          value={elev}
          onChange={(e) => setElev(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
      )}
      {field(
        'Floor-to-floor (m)',
        <input
          data-testid="level-ftf"
          type="number"
          step="any"
          className={inputCls}
          value={roof ? '0' : ftf}
          disabled={roof}
          onChange={(e) => setFtf(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
      )}
      <label className="flex items-center gap-2 text-xs text-neutral-300">
        <input
          data-testid="level-roof"
          type="checkbox"
          className="accent-red-600"
          checked={roof}
          onChange={(e) => setRoof(e.target.checked)}
        />
        This level is the roof
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhost} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={btnPrimary}
          disabled={!valid}
          data-testid="level-submit"
          onClick={submit}
        >
          Add level
        </button>
      </div>
    </Modal>
  )
}

const TypicalDialog: React.FC<{ project: FireProject; ownerId: Id; onClose: () => void }> = ({
  project,
  ownerId,
  onClose
}) => {
  const makeTypical = useFireProjectStore((s) => s.makeTypical)
  const owner = project.levels.find((l) => l.id === ownerId)
  const candidates = project.levels.filter(
    (l) => l.id !== ownerId && !l.isRoof && l.typicalOf === null && isEmptyLevel(l)
  )
  const [picked, setPicked] = useState<Set<Id>>(new Set())
  if (!owner) return null
  return (
    <Modal title={`Make typical - ${owner.name}`} onClose={onClose} testId="typical-dialog">
      <p className="text-[11px] text-neutral-400">
        Choose the empty levels that repeat <strong>{owner.name}</strong>. They share its drawing,
        rooms and systems and become read-only.
      </p>
      {candidates.length === 0 ? (
        <div className="text-xs text-neutral-500">No empty levels are available.</div>
      ) : (
        <div className="flex flex-col gap-1 max-h-56 overflow-auto">
          {candidates.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-xs text-neutral-300">
              <input
                type="checkbox"
                className="accent-red-600"
                data-testid={`typical-level-${l.name}`}
                checked={picked.has(l.id)}
                onChange={(e) => {
                  const n = new Set(picked)
                  if (e.target.checked) n.add(l.id)
                  else n.delete(l.id)
                  setPicked(n)
                }}
              />
              {l.name} <span className="text-neutral-500">({l.elevationM} m)</span>
            </label>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhost} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={btnPrimary}
          data-testid="typical-submit"
          disabled={picked.size === 0}
          onClick={() => {
            makeTypical(ownerId, [...picked])
            onClose()
          }}
        >
          Make typical
        </button>
      </div>
    </Modal>
  )
}

export const ProjectTree: React.FC = () => {
  const {
    project,
    selection,
    select,
    removeLevel,
    updateLevel,
    removeSystem,
    renameSystem,
    removeFromTypical,
    addSystem,
    updateInfo
  } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      selection: s.selection,
      select: s.select,
      removeLevel: s.removeLevel,
      updateLevel: s.updateLevel,
      removeSystem: s.removeSystem,
      renameSystem: s.renameSystem,
      removeFromTypical: s.removeFromTypical,
      addSystem: s.addSystem,
      updateInfo: s.updateInfo
    }))
  )
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)

  const levelsDesc = useMemo(() => [...project.levels].reverse(), [project.levels])
  const levelById = (id: Id): Level | undefined => project.levels.find((l) => l.id === id)

  const openMenu = (e: React.MouseEvent, target: MenuTarget): void => {
    setMenu({
      x: Math.min(e.clientX, window.innerWidth - 220),
      y: Math.min(e.clientY, window.innerHeight - 340),
      target
    })
  }
  const openAddMenu = (e: React.MouseEvent, target: MenuTarget): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({
      x: Math.min(r.right, window.innerWidth - 220),
      y: Math.min(r.bottom, window.innerHeight - 340),
      target
    })
  }

  const prResult = useFireProtectionStore((s) => s.result)
  const prStatus = useMemo(() => pumpRoomStatus(project, prResult), [project, prResult])
  const tankMaterial = useFireProtectionStore((s) =>
    project.tank && s.result ? s.result.tank.material : null
  )
  const rectLabel = (levelId: Id | null, rect: RectPlacement | null): string =>
    rect && levelId
      ? `${levelById(levelId)?.name ?? '?'} · ${rect.lengthM.toFixed(1)} × ${rect.widthM.toFixed(1)} m`
      : 'not drawn'

  const selectedTarget: MenuTarget | null =
    selection.kind === 'pumpRoom' ||
    selection.kind === 'pumpRoomRect' ||
    selection.kind === 'tank' ||
    (selection.kind === 'system' && !selection.levelId)
      ? { kind: 'pumpRoom' }
      : selection.kind !== 'project' && selection.levelId
        ? { kind: 'level', levelId: selection.levelId }
        : null

  const nameOfTarget = (t: MenuTarget): string => {
    if (t.kind === 'project') return project.info.name
    if (t.kind === 'pumpRoom') return 'Pump Room'
    if (t.kind === 'level') return levelById(t.levelId)?.name ?? ''
    const list =
      t.levelId === 'pumpRoom' ? project.pumpRoom.systems : (levelById(t.levelId)?.systems ?? [])
    return list.find((s) => s.id === t.systemId)?.name ?? ''
  }

  const renderSystems = (
    systems: FireSystem[],
    owner: Id | 'pumpRoom',
    depth: number
  ): React.ReactNode =>
    systems.map((s) => (
      <NodeRow
        key={s.id}
        testId={`tree-system-${s.name}`}
        depth={depth}
        selected={selection.kind === 'system' && selection.id === s.id}
        onSelect={() =>
          select({ kind: 'system', levelId: owner === 'pumpRoom' ? undefined : owner, id: s.id })
        }
        onMenu={(e) => openMenu(e, { kind: 'system', levelId: owner, systemId: s.id })}
      >
        <SystemIcon system={s} />
        <span className="truncate">{s.name}</span>
      </NodeRow>
    ))

  const menuItem = (
    label: string,
    testId: string,
    onClick: () => void,
    danger?: boolean
  ): React.ReactNode => (
    <button
      key={testId}
      type="button"
      data-testid={testId}
      onClick={() => {
        setMenu(null)
        onClick()
      }}
      className={`text-left px-3 py-1.5 text-xs cursor-pointer hover:bg-neutral-850 ${danger ? 'text-red-400' : 'text-neutral-200'}`}
    >
      {label}
    </button>
  )

  const addSystemItems = (target: Id | 'pumpRoom'): React.ReactNode => (
    <>
      <div className="px-3 pt-1.5 pb-0.5 text-[9px] font-bold text-neutral-500 uppercase">
        Add system
      </div>
      {ADD_SYSTEM_ITEMS.map((it) => (
        <button
          key={it.testId}
          type="button"
          data-testid={it.testId}
          onClick={() => {
            setMenu(null)
            addSystem(target, it.spec)
          }}
          className="text-left pl-6 pr-3 py-1.5 text-xs text-neutral-200 cursor-pointer hover:bg-neutral-850"
        >
          {it.label}
        </button>
      ))}
    </>
  )

  const renderMenu = (): React.ReactNode => {
    if (!menu) return null
    const t = menu.target
    const items: React.ReactNode[] = []
    if (t.kind === 'project') {
      items.push(menuItem('Add level...', 'menu-add-level', () => setDialog({ type: 'addLevel' })))
      items.push(
        menuItem('Rename project...', 'menu-rename', () => setDialog({ type: 'rename', target: t }))
      )
    } else if (t.kind === 'pumpRoom') {
      items.push(addSystemItems('pumpRoom'))
    } else if (t.kind === 'level') {
      const l = levelById(t.levelId)
      if (l) {
        items.push(addSystemItems(l.id))
        if (l.typicalOf === null && !l.isRoof) {
          items.push(
            menuItem('Make typical for levels...', 'menu-make-typical', () =>
              setDialog({ type: 'typical', ownerId: l.id })
            )
          )
        }
        if (l.typicalOf !== null) {
          items.push(
            menuItem('Remove from typical', 'menu-remove-typical', () => removeFromTypical(l.id))
          )
        }
        items.push(
          menuItem('Rename...', 'menu-rename', () => setDialog({ type: 'rename', target: t }))
        )
        items.push(
          menuItem('Delete...', 'menu-delete', () => setDialog({ type: 'delete', target: t }), true)
        )
      }
    } else {
      items.push(
        menuItem('Rename...', 'menu-rename', () => setDialog({ type: 'rename', target: t }))
      )
      items.push(
        menuItem('Delete...', 'menu-delete', () => setDialog({ type: 'delete', target: t }), true)
      )
    }
    return createPortal(
      <>
        <div
          className="fixed inset-0 z-40"
          onClick={() => setMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu(null)
          }}
        />
        <div
          data-testid="tree-menu"
          style={{ left: menu.x, top: menu.y }}
          className="fixed z-50 w-52 bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl py-1 flex flex-col"
        >
          {items}
        </div>
      </>,
      document.body
    )
  }

  const renderDialog = (): React.ReactNode => {
    if (!dialog) return null
    const close = (): void => setDialog(null)
    if (dialog.type === 'addLevel') return <AddLevelDialog project={project} onClose={close} />
    if (dialog.type === 'typical')
      return <TypicalDialog project={project} ownerId={dialog.ownerId} onClose={close} />
    if (dialog.type === 'rename') {
      const t = dialog.target
      return (
        <ValueDialog
          title="Rename"
          label="New name"
          initial={nameOfTarget(t)}
          testIdPrefix="rename"
          validate={(v) => (v.trim() === '' ? 'The name cannot be empty.' : null)}
          onCancel={close}
          onSubmit={(v) => {
            const name = v.trim()
            if (t.kind === 'project') updateInfo({ name })
            else if (t.kind === 'level') updateLevel(t.levelId, { name })
            else if (t.kind === 'system') renameSystem(t.levelId, t.systemId, name)
            close()
          }}
        />
      )
    }
    const t = dialog.target
    const what =
      t.kind === 'level'
        ? `level "${nameOfTarget(t)}" with its drawing, rooms and systems`
        : `system "${nameOfTarget(t)}"`
    return (
      <ConfirmDialog
        title="Delete"
        message={`Delete ${what}? This cannot be undone.`}
        confirmLabel="Delete"
        onCancel={close}
        onConfirm={() => {
          if (t.kind === 'level') removeLevel(t.levelId)
          else if (t.kind === 'system') removeSystem(t.levelId, t.systemId)
          close()
        }}
      />
    )
  }

  return (
    <div
      className="bg-neutral-900 border border-neutral-850 rounded-2xl p-3 flex flex-col gap-2"
      data-testid="project-tree"
    >
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center gap-1.5">
          <Layers size={13} className="text-red-500" /> Project tree
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="add-system"
            disabled={!selectedTarget}
            title={
              selectedTarget
                ? 'Add a fire system to the selected level / pump room'
                : 'Select a level or the pump room first'
            }
            onClick={(e) => selectedTarget && openAddMenu(e, selectedTarget)}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-neutral-950 border border-neutral-800 text-[10px] font-bold text-neutral-300 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <Flame size={11} /> System
          </button>
          <button
            type="button"
            data-testid="add-level"
            title="Add level"
            onClick={() => setDialog({ type: 'addLevel' })}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-neutral-950 border border-neutral-800 text-[10px] font-bold text-neutral-300 hover:text-red-400 cursor-pointer"
          >
            <Plus size={11} /> Level
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-0.5">
        <NodeRow
          testId="tree-project"
          selected={selection.kind === 'project'}
          onSelect={() => select({ kind: 'project' })}
          onMenu={(e) => openMenu(e, { kind: 'project' })}
        >
          <StatusGlyph status={project.status} />
          <Building2 size={12} className="text-neutral-400 shrink-0" />
          <span className="truncate font-bold">{project.info.name || 'Project'}</span>
        </NodeRow>

        <NodeRow
          testId="tree-pumproom"
          depth={1}
          selected={selection.kind === 'pumpRoom' || selection.kind === 'pumpRoomRect'}
          onSelect={() => select({ kind: 'pumpRoom' })}
          onMenu={(e) => openMenu(e, { kind: 'pumpRoom' })}
          onAdd={(e) => openAddMenu(e, { kind: 'pumpRoom' })}
          addTitle="Add system to the pump room"
          addTestId="add-system-pumproom"
        >
          <Cylinder size={12} className="text-neutral-400 shrink-0" />
          <span>Pump Room</span>
          <span
            className="text-[10px] text-neutral-500 font-mono truncate"
            data-testid="tree-pumproom-dims"
          >
            {rectLabel(project.pumpRoom.levelId, project.pumpRoom.rect)}
          </span>
          {prStatus.designed && (
            <span
              className={`text-[10px] font-mono truncate ${prStatus.violations === 0 ? 'text-emerald-500' : 'text-red-400'}`}
              data-testid="tree-pumproom-status"
            >
              {modeText(prStatus)} · {nfpaText(prStatus)}
            </span>
          )}
        </NodeRow>
        {project.tank && (
          <NodeRow
            testId="tree-tank"
            depth={2}
            selected={selection.kind === 'tank'}
            onSelect={() => select({ kind: 'tank', levelId: project.tank!.levelId })}
            onMenu={(e) => openMenu(e, { kind: 'pumpRoom' })}
          >
            <Container size={12} className="text-sky-400 shrink-0" />
            <span className="truncate">Fire water tank</span>
            <span className="text-[10px] text-neutral-500 font-mono truncate">
              {rectLabel(project.tank.levelId, project.tank.rect)}
              {tankMaterial ? ` · ${tankMaterial}` : ''}
            </span>
          </NodeRow>
        )}
        {renderSystems(project.pumpRoom.systems, 'pumpRoom', 2)}

        {levelsDesc.length === 0 && (
          <div className="px-3 py-2 text-[11px] text-neutral-500">
            No levels yet. Add the building levels (ground floor, upper floors, roof) to start the
            drawing-driven design.
          </div>
        )}
        {levelsDesc.map((l) => {
          let rooms = l.rooms.length
          let ownerName: string | null = null
          let status: LevelStatus = l.status
          try {
            const r = resolveLevel(project, l.id)
            rooms = r.rooms.length
            status = r.status
            if (l.typicalOf) ownerName = levelById(l.typicalOf)?.name ?? null
          } catch {
            /* unresolved level: show raw counts */
          }
          return (
            <React.Fragment key={l.id}>
              <NodeRow
                testId={`tree-level-${l.name}`}
                depth={1}
                selected={
                  selection.kind !== 'project' &&
                  selection.kind !== 'pumpRoom' &&
                  selection.kind !== 'pumpRoomRect' &&
                  selection.kind !== 'tank' &&
                  selection.levelId === l.id
                }
                onSelect={() => select({ kind: 'level', levelId: l.id })}
                onMenu={(e) => openMenu(e, { kind: 'level', levelId: l.id })}
                onAdd={
                  l.typicalOf === null
                    ? (e) => openAddMenu(e, { kind: 'level', levelId: l.id })
                    : undefined
                }
                addTitle={`Add system to ${l.name}`}
                addTestId={`add-system-btn-${l.name}`}
              >
                <StatusGlyph status={status} />
                <span className="font-semibold truncate">{l.name}</span>
                <span className="text-[10px] text-neutral-500 font-mono shrink-0">
                  {l.elevationM >= 0 ? '+' : ''}
                  {l.elevationM} m{l.isRoof ? ' roof' : ''}
                </span>
                {rooms > 0 && (
                  <span className="text-[10px] text-neutral-500 shrink-0">{rooms} rm</span>
                )}
              </NodeRow>
              {ownerName && (
                <div
                  style={{ paddingLeft: 8 + 2 * 14 }}
                  className="text-[10px] text-neutral-500 italic pr-2"
                  data-testid={`tree-typical-${l.name}`}
                >
                  Typical of {ownerName}
                </div>
              )}
              {renderSystems(l.systems, l.id, 2)}
            </React.Fragment>
          )
        })}
      </div>
      {renderMenu()}
      {renderDialog()}
    </div>
  )
}
