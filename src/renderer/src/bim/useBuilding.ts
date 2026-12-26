/** The building model that follows the three projects. It is made in the background, and the last one stays on the page until the new one is ready. */
import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import type { BimSettings, BimSources } from '../engine/bim/bimLevels'
import { bimSources, effectiveSettings, useBimStore } from '../store/bimStore'
import { useFireProjectStore } from '../store/fireProjectStore'
import { usePlumbingStore } from '../store/plumbingStore'
import { useProjectStore } from '../store/projectStore'
import { JobStopped, bimJob, stopBimJob } from './bimClient'
import type { Built } from './bimJobs'

type Kind = 'full' | 'parts'
interface State { key: readonly unknown[]; built: Built | null; error: string | null; busy: boolean }
const EMPTY: State = { key: [], built: null, error: null, busy: false }
const useModels = create<Record<Kind, State>>(() => ({ full: EMPTY, parts: EMPTY }))
const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i])

function ask(kind: Kind, key: readonly unknown[], src: BimSources, settings: BimSettings): void {
  if (same(useModels.getState()[kind].key, key)) return
  const put = (v: Partial<State>): void => useModels.setState((s) => (same(s[kind].key, key) ? { [kind]: { ...s[kind], ...v } } : s))
  useModels.setState((s) => ({ [kind]: { ...s[kind], key, busy: true } }))
  // drawings of the older model are not wanted any more
  if (kind === 'full') stopBimJob('drawings')
  bimJob('build', { settings: kind === 'full' ? settings : { ...settings, supports: false }, clashes: kind === 'full' }, src, { key: `build-${kind}` })
    .then((built) => put({ built, error: null, busy: false }))
    .catch((e: Error) => put(e instanceof JobStopped ? { key: [], busy: false } : { built: null, error: e.message, busy: false }))
}

export interface Building { src: BimSources; settings: BimSettings; built: Built | null; error: string | null; /** A newer model is on its way. */ busy: boolean }

/** `full`: with supports and clash test. `parts`: quantities only. Prices are not part of what the model is made from, so typing a rate does not make it again. */
export function useBuilding(kind: Kind): Building {
  const project = useProjectStore((s) => s.project)
  const levels = useProjectStore((s) => s.levels)
  const zones = useProjectStore((s) => s.zones)
  const active = useProjectStore((s) => s.activeLevelId)
  const dxf = useProjectStore((s) => s.dxfEntities)
  const f = useFireProjectStore((s) => s.project)
  const design = usePlumbingStore((s) => s.design)
  const own = useBimStore((s) => s.settings)
  const hvac = useMemo(() => JSON.stringify({ ...project, pricing: undefined }), [project])
  const key = [hvac, levels, zones, active, dxf, f.info, f.levels, f.pumpRoom, f.tank, f.settings, f.building, f.generated, f.routing, f.fdc, design, own.levels, own.shift, own.clearance, own.supports, own.offsets]
  const src = useMemo(bimSources, [project, levels, zones, active, dxf, f, design]) // eslint-disable-line react-hooks/exhaustive-deps
  const settings = useMemo(() => effectiveSettings(own, src), [own, src])
  const state = useModels((s) => s[kind])
  useEffect(() => ask(kind, key, src, settings), [kind, ...key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { src, settings, built: state.built, error: state.error, busy: state.busy || !same(state.key, key) }
}
