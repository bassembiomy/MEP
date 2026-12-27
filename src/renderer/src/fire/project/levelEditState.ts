import { useFireProjectStore } from '../../store/fireProjectStore'
import { resolveLevel } from '../../engine/fireProtection/project/fireProjectModel'
import type {
  FireProject,
  Id,
  Level,
  ResolvedLevel
} from '../../engine/fireProtection/project/fireProjectTypes'

export interface LevelEditState {
  level: Level | undefined
  resolved: ResolvedLevel | null
  covered: boolean
  finished: boolean
  hasDrawing: boolean
  /** Editing tools are disabled (finished or covered level). */
  locked: boolean
  lockReason: string
}

/** What may be done on a level right now (shared by the toolbar, canvas and level view). */
/** `shown`: a project in the middle of a drag, in place of the stored one. */
export function useLevelEditState(levelId: Id, shown?: FireProject | null): LevelEditState {
  const stored = useFireProjectStore((s) => s.project)
  const project = shown ?? stored
  const level = project.levels.find((l) => l.id === levelId)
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
  const owner = level?.typicalOf ? project.levels.find((l) => l.id === level.typicalOf) : undefined
  const lockReason = covered
    ? `Typical level: it shares the drawing of ${owner?.name ?? 'its owner level'} and is read-only. Edit the owner level, or use "Remove from typical".`
    : finished
      ? 'Floor finished: untick "Floor finished" to edit this level.'
      : ''
  return {
    level,
    resolved,
    covered,
    finished,
    hasDrawing: !!resolved?.drawing,
    locked: covered || finished,
    lockReason
  }
}
