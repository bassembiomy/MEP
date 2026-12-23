/**
 * Moving parts on the level canvas: the project is made again at every step of the drag, so the pipes, sizes, checks and
 * coverage follow the part; the release stores one step in the undo history.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useFireProjectStore } from '../../store/fireProjectStore'
import {
  headClearance,
  moveFirePart,
  withLivePiping,
  type FirePart
} from '../../engine/fireProtection/project/moveParts'
import type { FireProject, Id } from '../../engine/fireProtection/project/fireProjectTypes'

type Vec = { x: number; y: number }
interface MoveState {
  part: FirePart
  base: FireProject
  /** The project shown now (the last valid place). */
  live: FireProject
  at: Vec
  moved: boolean
  problem?: string
  guides: { x?: number; y?: number }
}
interface Grab {
  part: FirePart
  base: FireProject
  start: Vec
  origin: Vec
  align: Vec[]
}

export interface FireMoveApi {
  state: MoveState | null
  /** `origin`: place of the part; `align`: parts it lines up with. */
  begin: (part: FirePart, pointer: Vec, origin: Vec, align?: Vec[]) => void
  /** Returns true while a part is being moved. */
  move: (pointer: Vec, snapUnits: number, free: boolean) => boolean
  end: () => void
  cancel: () => void
  nudge: (part: FirePart, origin: Vec, d: Vec) => string | undefined
}

export function useFireMove(levelId: Id, mpu: number): FireMoveApi {
  const [state, setState] = useState<MoveState | null>(null)
  const grab = useRef<Grab | null>(null)
  const last = useRef<MoveState | null>(null)
  const frame = useRef(0)
  const next = useRef<(() => void) | null>(null)

  const show = (s: MoveState | null): void => {
    last.current = s
    setState(s)
  }
  const flush = useCallback((): void => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const f = next.current
    next.current = null
    f?.()
  }, [])
  const cancel = useCallback((): void => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    next.current = null
    grab.current = null
    show(null)
  }, [])
  useEffect(() => cancel, [levelId, cancel])

  const step = useCallback(
    (g: Grab, pointer: Vec, snapUnits: number, free: boolean): void => {
      const d = { x: pointer.x - g.start.x, y: pointer.y - g.start.y }
      if (!last.current && Math.hypot(d.x, d.y) < snapUnits / 2) return
      const grid = 0.05 / mpu
      const round = (v: number): number => (free ? v : Math.round(v / grid) * grid)
      const to = { x: g.origin.x + round(d.x), y: g.origin.y + round(d.y) }
      const guides: MoveState['guides'] = {}
      if (!free)
        for (const k of ['x', 'y'] as const) {
          let best = snapUnits
          for (const q of g.align) {
            const off = Math.abs(q[k] - g.origin[k] - d[k])
            if (off < best) {
              best = off
              to[k] = q[k]
              guides[k] = q[k]
            }
          }
        }
      const r = moveFirePart(g.base, levelId, g.part, to)
      const before = last.current
      show({
        part: g.part,
        base: g.base,
        live: r.moved ? r.project : (before?.live ?? g.base),
        at: r.moved ? to : (before?.at ?? g.origin),
        moved: r.moved || !!before?.moved,
        problem: r.problem,
        guides: r.problem ? {} : guides
      })
    },
    [levelId, mpu]
  )

  return {
    state,
    begin: (part, pointer, origin, align = []) => {
      grab.current = {
        part,
        base: useFireProjectStore.getState().project,
        start: pointer,
        origin,
        align
      }
      last.current = null
    },
    move: (pointer, snapUnits, free) => {
      const g = grab.current
      if (!g) return false
      next.current = () => step(g, pointer, snapUnits, free)
      if (!frame.current) frame.current = requestAnimationFrame(flush)
      return true
    },
    end: () => {
      if (!grab.current) return
      flush()
      const s = last.current
      grab.current = null
      show(null)
      if (s?.moved && s.live !== s.base) useFireProjectStore.getState().commitProject(s.live)
      if (s?.problem && !s.moved) useFireProjectStore.getState().setError(s.problem)
    },
    cancel,
    nudge: (part, origin, d) => {
      const st = useFireProjectStore.getState()
      const r = moveFirePart(st.project, levelId, part, { x: origin.x + d.x, y: origin.y + d.y })
      // a nudge goes to the exact place or nowhere
      if (r.moved && !r.problem) st.commitProject(r.project)
      return r.problem
    }
  }
}

/** Text under a head that is being moved. */
export function headText(p: FireProject, levelId: Id, part: FirePart): string {
  if (part.kind !== 'head') return ''
  const c = headClearance(p, levelId, part.roomId, part.headId)
  if (!c) return ''
  return `Wall ${c.wallM.toFixed(2)} m${Number.isFinite(c.headM) ? `, nearest head ${c.headM.toFixed(2)} m` : ''}. `
}

/** Above this time the pipes are made after the pointer rests, not at every step. */
const FAST_MS = 60

/** The project with the piping of an open floor made from the present heads; the parts themselves are never late. */
export function useLivePiping(project: FireProject, levelId: Id): FireProject {
  const cost = useRef(0)
  const [made, setMade] = useState<{ from: FireProject; levelId: Id; out: FireProject } | null>(
    null
  )
  const latest = useRef(project)
  useLayoutEffect(() => {
    latest.current = project
  })
  useEffect(() => {
    const t = setTimeout(
      () => {
        const t0 = performance.now()
        const out = withLivePiping(project, levelId)
        cost.current = performance.now() - t0
        if (latest.current === project) setMade({ from: project, levelId, out })
      },
      cost.current > FAST_MS ? 160 : 0
    )
    return () => clearTimeout(t)
  }, [project, levelId])
  if (!made || made.levelId !== levelId || made.out === made.from) return project
  if (made.from === project) return made.out
  const generated = made.out.levels.find((l) => l.id === levelId)?.generated
  const now = project.levels.find((l) => l.id === levelId)
  if (!generated || !now || now.status === 'finished') return project
  return {
    ...project,
    levels: project.levels.map((l) => (l.id === levelId ? { ...l, generated } : l))
  }
}
