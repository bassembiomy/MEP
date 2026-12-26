import React, { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useDrawing } from '../components/useDrawing'
import { Working } from '../components/Working'
import { allLevels, useProjectStore } from '../store/projectStore'
import { generateHvacDrawings } from '../engine/hvacDrawing/hvacSheets'
import { unitsOf } from '../engine/hvacDrawing/tags'
import { buildHvacPackage } from '../engine/hvacDrawing/hvacPackage'
import { hvacCalcReport, hvacWorkbook, workbookBytes } from '../engine/report/hvacReport'
import { makeZip } from '../engine/fireProtection/export/zipWriter'
import { SheetViewer } from '../fire/SheetViewer'
import { safeFileName } from '../fire/download'

export const HvacDrawingsPanel: React.FC = () => {
  const state = useProjectStore(
    useShallow((s) => ({
      project: s.project,
      levels: s.levels,
      activeLevelId: s.activeLevelId,
      zones: s.zones,
      dxfEntities: s.dxfEntities,
      dxfBoundingBox: s.dxfBoundingBox,
      dxfLayers: s.dxfLayers,
      underlay: s.underlay
    }))
  )
  const { project } = state
  const [activeSheet, setActiveSheet] = useState(0)
  const levels = useMemo(() => allLevels(state), [state])
  const undesigned = levels.flatMap((l) => l.zones).filter((z) => unitsOf(z).length === 0)
  const { drawing, busy } = useDrawing(
    () =>
      levels.some((l) => l.zones.some((z) => z.points.length >= 6))
        ? generateHvacDrawings({
            project,
            levels: levels.map((l) => ({
              name: l.name,
              elevation: l.elevation,
              zones: l.zones,
              background: l.dxfEntities.filter((e) => l.dxfLayers[e.layer || '0']?.visible !== false)
            }))
          })
        : null,
    [project, levels]
  )

  if (!drawing && busy) return <Working text="Making the drawings..." />
  if (!drawing) {
    return (
      <div className="bg-neutral-900 border border-neutral-800 p-8 rounded-2xl text-center text-neutral-400 text-xs">
        Draw a room or load the demo systems to see the drawing sheets.
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {busy && <Working small text="Updating the drawings" />}
      {undesigned.length > 0 && (
        <div className="text-[11px] rounded-lg px-3 py-2 border border-amber-800 text-amber-200 bg-amber-950/30">
          No air system yet: {undesigned.map((z) => z.name).join(', ')}. Design them in
          the Rooms tab, then come back.
        </div>
      )}
      <SheetViewer
        drawing={drawing}
        activeSheet={activeSheet}
        setActiveSheet={setActiveSheet}
        projectName={project.name}
        prefix="M"
        packageTitle="Sheet set DXF, calculation report, Excel workbook, plot style table and README in one zip"
        buildPackage={async () => ({
          name: `M_${safeFileName(project.name)}_package.zip`,
          data: makeZip(buildHvacPackage(drawing, project.name, [
            { name: 'calculations/hvac_calculations.html', data: hvacCalcReport(project, levels) },
            { name: 'calculations/hvac_calculations.xlsx', data: await workbookBytes(hvacWorkbook(project, levels)) }
          ]))
        })}
      />
    </div>
  )
}
