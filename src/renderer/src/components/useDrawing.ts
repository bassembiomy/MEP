import { type DependencyList, useEffect, useState } from 'react'
import type { Drawing } from '../engine/fireProtection/drawing/drawingTypes'

/** Makes the sheets after the page has shown its state. The last set stays until the new one is ready. */
export function useDrawing(make: () => Drawing | null, deps: DependencyList): { drawing: Drawing | null; busy: boolean } {
  const [made, setMade] = useState<{ of: DependencyList; drawing: Drawing | null; error?: unknown } | null>(null)
  useEffect(() => {
    const t = setTimeout(() => {
      try { setMade({ of: deps, drawing: make() }) } catch (error) { setMade({ of: deps, drawing: null, error }) }
    }, 30)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  // shown by the error page of the tab, as before
  if (made?.error) throw made.error
  return { drawing: made?.drawing ?? null, busy: !made || made.of.some((v, i) => v !== deps[i]) }
}
