import React, { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useProjectStore } from '../store/projectStore'
import { generateHvacDrawings } from '../engine/hvacDrawing/hvacSheets'
import { buildHvacPackage } from '../engine/hvacDrawing/hvacPackage'
import { makeZip } from '../engine/fireProtection/export/zipWriter'
import { SheetViewer } from '../fire/SheetViewer'
import { safeFileName } from '../fire/download'

export const HvacDrawingsPanel: React.FC = () => {
  const { project, zones, dxfEntities, dxfLayers } = useProjectStore(
    useShallow((s) => ({
      project: s.project,
      zones: s.zones,
      dxfEntities: s.dxfEntities,
      dxfLayers: s.dxfLayers
    }))
  )
  const [activeSheet, setActiveSheet] = useState(0)
  const hasRooms = zones.some((z) => z.points.length >= 6)
  const undesigned = zones.filter((z) => z.diffusers.length === 0 && z.ducts.length === 0 && z.systemType !== 'high-wall')
  const drawing = useMemo(
    () =>
      hasRooms
        ? generateHvacDrawings({
            project,
            zones,
            background: dxfEntities.filter((e) => dxfLayers[e.layer || '0']?.visible !== false)
          })
        : null,
    [project, zones, dxfEntities, dxfLayers, hasRooms]
  )

  if (!drawing) {
    return (
      <div className="bg-neutral-900 border border-neutral-800 p-8 rounded-2xl text-center text-neutral-400 text-xs">
        Draw a room or load the demo systems to see the drawing sheets.
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {undesigned.length > 0 && (
        <div className="text-[11px] rounded-lg px-3 py-2 border border-amber-800 text-amber-200 bg-amber-950/30">
          No air distribution yet: {undesigned.map((z) => z.name).join(', ')}. Design these rooms
          in Air Distribution, then come back.
        </div>
      )}
      <SheetViewer
        drawing={drawing}
        activeSheet={activeSheet}
        setActiveSheet={setActiveSheet}
        projectName={project.name}
        prefix="M"
        packageTitle="Sheet set DXF, plot style table and README in one zip"
        buildPackage={() => ({
          name: `M_${safeFileName(project.name)}_package.zip`,
          data: makeZip(buildHvacPackage(drawing, project.name))
        })}
      />
    </div>
  )
}
