import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import { autoRiserPoint } from '../../engine/fireProtection/floor/riserPlacement'
import { resolveLevel } from '../../engine/fireProtection/project/fireProjectModel'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost } from './Dialogs'

/** Riser (floor valve) point of a level: automatic next to the stair, or a manual point dragged on the canvas. */
export const LevelRiserProps: React.FC<{ levelId: Id; locked: boolean }> = ({
  levelId,
  locked
}) => {
  const { project, setRiserPoint } = useFireProjectStore(
    useShallow((s) => ({ project: s.project, setRiserPoint: s.setRiserPoint }))
  )
  let riser: ReturnType<typeof autoRiserPoint> = null
  let tag = ''
  try {
    riser = autoRiserPoint(project, levelId)
    if (riser)
      tag =
        resolveLevel(project, levelId).stairAreas.find((s) => s.id === riser?.stairId)?.tag ?? ''
  } catch {
    riser = null
  }
  return (
    <div
      className="border-t border-neutral-850 pt-2 flex flex-col gap-1 text-[11px] text-neutral-400"
      data-testid="props-level-riser"
    >
      <div className="text-[10px] font-bold text-neutral-500 uppercase">Riser (floor valve)</div>
      {riser ? (
        <>
          <div>
            In stair <strong className="text-neutral-200">{tag || riser.stairId}</strong> (
            {riser.manual ? 'manual point' : 'automatic point'}). Drag the magenta handle on the
            level drawing to move it.
          </div>
          {riser.manual && (
            <button
              type="button"
              data-testid="riser-auto"
              disabled={locked}
              onClick={() => setRiserPoint(levelId, null)}
              className={btnGhost}
            >
              Back to automatic point
            </button>
          )}
        </>
      ) : (
        <div className="text-neutral-500">
          Needs a stair area and at least one sprinkler-protected room.
        </div>
      )}
    </div>
  )
}
