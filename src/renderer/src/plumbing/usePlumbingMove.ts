/** Moving parts on the plumbing plan: the pipes, sizes and slopes are made again at every step; the release is one undo step. */
import { useEffect, useRef, useState } from 'react'
import { usePlumbingStore } from '../store/plumbingStore'
import { designPlumbing } from '../engine/plumbing/design'
import { movePlumbing, withOwnChambers, type PlumbingMove } from '../engine/plumbing/moveParts'
import type { Seg } from '../engine/plumbing/wallSnap'
import type { PlumbingDesign, PlumbingProject, Point } from '../engine/plumbing/plTypes'

interface MoveState {
  project: PlumbingProject
  design: PlumbingDesign
  problem?: string
  guides: PlumbingMove['guides']
}
interface Grab {
  base: PlumbingProject
  ids: string[]
  from: Point
  design: PlumbingDesign
}
/** Above this time a large building is designed when the pointer rests, not at every step. */
const FAST_MS = 60

export interface PlumbingMoveApi {
  state: MoveState | null
  active: () => boolean
  begin: (ids: string[], from: Point) => void
  move: (to: Point, tolerance: number, free: boolean) => void
  end: () => void
  cancel: () => void
  nudge: (ids: string[], d: Point) => string | undefined
}

export function usePlumbingMove(levelId: string, walls: readonly Seg[]): PlumbingMoveApi {
  const [state, setState] = useState<MoveState | null>(null)
  const last = useRef<MoveState | null>(null)
  const grab = useRef<Grab | null>(null)
  const frame = useRef(0)
  const rest = useRef(0)
  const next = useRef<(() => void) | null>(null)
  const cost = useRef(0)

  const show = (s: MoveState | null): void => {
    last.current = s
    setState(s)
  }
  const drop = (): void => {
    cancelAnimationFrame(frame.current)
    clearTimeout(rest.current)
    frame.current = 0
    next.current = null
  }
  const design = (p: PlumbingProject): PlumbingDesign => {
    const t = performance.now()
    const d = designPlumbing(p)
    cost.current = performance.now() - t
    return d
  }
  const step = (g: Grab, to: Point, tolerance: number, free: boolean): void => {
    const d = { x: to.x - g.from.x, y: to.y - g.from.y }
    const before = last.current
    if (!before && Math.hypot(d.x, d.y) < tolerance / 2) return
    const r = movePlumbing(g.base, levelId, g.ids, d, { walls, pull: free ? 0 : tolerance, design: g.design })
    const shownDesign = before?.design ?? usePlumbingStore.getState().design
    if (r.problem) {
      show({
        project: before?.project ?? g.base,
        design: shownDesign,
        problem: r.problem,
        guides: {}
      })
      return
    }
    clearTimeout(rest.current)
    try {
      const slow = cost.current > FAST_MS
      show({
        project: r.project,
        design: slow ? shownDesign : design(r.project),
        guides: r.guides
      })
      if (slow)
        rest.current = window.setTimeout(() => {
          const s = last.current
          if (s?.project === r.project) show({ ...s, design: design(r.project) })
        }, 160)
    } catch (e) {
      show({
        project: before?.project ?? g.base,
        design: shownDesign,
        problem: e instanceof Error ? e.message : String(e),
        guides: {}
      })
    }
  }
  const cancel = (): void => {
    drop()
    grab.current = null
    show(null)
  }
  useEffect(
    () => () => {
      drop()
      grab.current = null
      last.current = null
      setState(null)
    },
    [levelId]
  )

  return {
    state,
    active: () => !!grab.current,
    begin: (list, from) => {
      const own = withOwnChambers(usePlumbingStore.getState().project, list)
      grab.current = { base: own.project, ids: own.ids, from, design: usePlumbingStore.getState().design }
      last.current = null
    },
    move: (to, tolerance, free) => {
      const g = grab.current
      if (!g) return
      next.current = () => step(g, to, tolerance, free)
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0
          const f = next.current
          next.current = null
          f?.()
        })
    },
    end: () => {
      const g = grab.current
      const f = next.current
      drop()
      f?.()
      clearTimeout(rest.current)
      const s = last.current
      grab.current = null
      show(null)
      if (g && s && s.project !== g.base) {
        const st = usePlumbingStore.getState()
        st.change(() => s.project)
        st.setSelection(g.ids)
      }
    },
    cancel,
    nudge: (list, d) => {
      const st = usePlumbingStore.getState()
      const own = withOwnChambers(st.project, list)
      const r = movePlumbing(own.project, levelId, own.ids, d, { walls: [], pull: 0, design: st.design })
      if (!r.problem) {
        st.change(() => r.project)
        st.setSelection(own.ids)
      }
      return r.problem
    }
  }
}
