import { useMemo } from 'react'
import { buildBimModel } from '../engine/bim/buildModel'
import type { BimSources } from '../engine/bim/bimLevels'
import type { BimModel } from '../engine/bim/bimTypes'
import { bimSources, effectiveSettings, useBimStore } from '../store/bimStore'
import { useFireProjectStore } from '../store/fireProjectStore'
import { usePlumbingStore } from '../store/plumbingStore'
import { useProjectStore } from '../store/projectStore'

/** The building model for quantities. Prices are not part of what it is made from, so typing a rate does not make it again. */
export function useBuildingModel(): { src: BimSources; model: BimModel } | null {
  const h = useProjectStore()
  const fire = useFireProjectStore((s) => s.project)
  const design = usePlumbingStore((s) => s.design)
  const bim = useBimStore((s) => s.settings)
  const hvac = JSON.stringify({ ...h.project, pricing: undefined })
  return useMemo(() => {
    try {
      const src = bimSources()
      return { src, model: buildBimModel(src, { ...effectiveSettings(bim, src), supports: false }) }
    } catch {
      return null
    }
    // the sources are read from the stores
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hvac, h.levels, h.zones, h.activeLevelId, h.dxfEntities, fire.info, fire.levels, fire.pumpRoom, fire.tank, fire.settings, fire.building, fire.generated, fire.routing, fire.fdc, design, bim])
}
