import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore } from '../../store/fireProjectStore'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { btnGhost } from './Dialogs'

/** Fire department connection of the project: automatic, or a manual point placed with the FDC tool. */
export const LevelFdcProps: React.FC<{ levelId: Id }> = ({ levelId }) => {
  const { fdc, setFdc, levelName } = useFireProjectStore(
    useShallow((s) => ({
      fdc: s.project.fdc,
      setFdc: s.setFdc,
      levelName: s.project.levels.find((l) => l.id === s.project.fdc?.levelId)?.name ?? ''
    }))
  )
  if (!fdc || !fdc.manual) return null
  return (
    <div
      className="border-t border-neutral-850 pt-2 flex flex-col gap-1 text-[11px] text-neutral-400"
      data-testid="props-level-fdc"
    >
      <div className="text-[10px] font-bold text-neutral-500 uppercase">
        Fire department connection
      </div>
      <div>
        Manual FDC point on <strong className="text-neutral-200">{levelName}</strong>
        {fdc.levelId === levelId ? ' (this level).' : '.'}
      </div>
      <button
        type="button"
        data-testid="fdc-auto"
        onClick={() => setFdc(fdc.levelId, null)}
        className={btnGhost}
      >
        Reset FDC to automatic
      </button>
    </div>
  )
}
