/**
 * Portable fire extinguisher properties (sub-project 10, NFPA 10-2022): the level summary + "reset to automatic", and the
 * selected unit (tag, unit type, delete).
 */
import React, { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import {
  extinguisherCoverage,
  levelExtinguishers
} from '../../engine/fireProtection/floor/extinguisherLayout'
import { FE_CATALOG } from '../../engine/fireProtection/standards/nfpa10'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost, inputCls } from './Dialogs'
import { Field } from './propFields'

/** Level section: the unit / gap summary and the reset of a hand-edited layout. */
export const LevelFeProps: React.FC<{ levelId: Id; locked: boolean }> = ({ levelId, locked }) => {
  const { project, resetExtinguishers } = useFireProjectStore(
    useShallow((s) => ({ project: s.project, resetExtinguishers: s.resetExtinguishers }))
  )
  const info = useMemo(() => {
    try {
      const level = project.levels.find((l) => l.id === levelId)
      const owner = level?.typicalOf ? project.levels.find((l) => l.id === level.typicalOf) : level
      const units = levelExtinguishers(project, levelId)
      const edited = !!owner?.extinguisherLayout
      const hasSystem = !!owner?.systems.some((s) => s.kind === 'extinguishers')
      if (!edited && !hasSystem) return null
      const gaps = units.length > 0 ? extinguisherCoverage(project, levelId).gaps.length : 0
      return { units: units.length, gaps, edited }
    } catch {
      return null
    }
  }, [project, levelId])
  if (!info) return null
  return (
    <div
      className="border-t border-neutral-850 pt-2 flex flex-col gap-2"
      data-testid="prop-fe-section"
    >
      <div className="text-[10px] font-bold text-neutral-500 uppercase">
        Portable extinguishers (NFPA 10)
      </div>
      <div className="text-[11px] text-neutral-300" data-testid="prop-fe-summary">
        {info.units} unit{info.units === 1 ? '' : 's'}, {info.gaps} gap{info.gaps === 1 ? '' : 's'}
      </div>
      <div className="text-[10px] text-neutral-500">
        {info.edited ? 'Layout edited by hand.' : 'Automatic layout.'}
      </div>
      <button
        type="button"
        data-testid="prop-fe-reset"
        disabled={locked || !info.edited}
        title={
          info.edited
            ? 'Drop the manual edits and lay the units out automatically'
            : 'The layout is already automatic'
        }
        onClick={() => resetExtinguishers(levelId)}
        className={`${btnGhost} disabled:opacity-40 disabled:cursor-default`}
      >
        Reset extinguishers to automatic
      </button>
    </div>
  )
}

/** The selected extinguisher unit. */
export const FeUnitProps: React.FC<{ levelId: Id; unitId: Id; locked: boolean }> = ({
  levelId,
  unitId,
  locked
}) => {
  const { project, setExtinguisherUnit, deleteExtinguisher } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      setExtinguisherUnit: s.setExtinguisherUnit,
      deleteExtinguisher: s.deleteExtinguisher
    }))
  )
  const unit = useMemo(() => {
    try {
      return levelExtinguishers(project, levelId).find((u) => u.id === unitId) ?? null
    } catch {
      return null
    }
  }, [project, levelId, unitId])
  if (!unit) return <div className="text-[11px] text-neutral-500">Extinguisher not found.</div>
  const sel = FE_CATALOG.find((u) => u.id === unit.unitId)
  const options = sel ? [sel, ...FE_CATALOG.filter((u) => u.id !== sel.id)] : FE_CATALOG
  return (
    <div className="flex flex-col gap-3" data-testid="props-fe">
      <div className="text-[11px] text-neutral-400">
        Tag:{' '}
        <strong className="font-mono text-neutral-200" data-testid="prop-fe-tag">
          {unit.tag}
        </strong>
        {unit.manual ? <span className="text-neutral-500"> (manual)</span> : null}
      </div>
      <Field label="Unit type">
        <select
          className={inputCls}
          data-testid="prop-fe-unit"
          disabled={locked}
          value={unit.unitId}
          onChange={(e) => setExtinguisherUnit(levelId, unit.id, e.target.value)}
        >
          {options.map((u) => (
            <option key={u.id} value={u.id}>
              {u.label} ({u.ratingText})
            </option>
          ))}
        </select>
      </Field>
      <button
        type="button"
        data-testid="prop-fe-delete"
        disabled={locked}
        onClick={() => deleteExtinguisher(levelId, unit.id)}
        className={`${btnGhost} disabled:opacity-40 disabled:cursor-default`}
      >
        Delete extinguisher
      </button>
    </div>
  )
}
