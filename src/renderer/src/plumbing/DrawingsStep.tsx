import React, { useState } from 'react'
import { useDrawing } from '../components/useDrawing'
import { Working } from '../components/Working'
import { makeZip } from '../engine/fireProtection/export/zipWriter'
import { buildPlumbingPackage } from '../engine/plumbing/drawing/plPackage'
import { generatePlumbingDrawings } from '../engine/plumbing/drawing/plSheets'
import { safeFileName } from '../fire/download'
import { SheetViewer } from '../fire/SheetViewer'
import { usePlumbingStore } from '../store/plumbingStore'
import { card } from './plUi'

export const DrawingsStep: React.FC = () => {
  const project = usePlumbingStore((s) => s.project)
  const design = usePlumbingStore((s) => s.design)
  const [activeSheet, setActiveSheet] = useState(0)
  const { drawing, busy } = useDrawing(() => (design.water.totalUnits > 0 ? generatePlumbingDrawings(project, design) : null), [project, design])
  if (!drawing && busy) return <Working text="Making the drawings..." />
  if (!drawing) return <div className={`${card} text-sm text-neutral-400 text-center`}>Enter fixtures as numbers in Project data, or place them on the plans.</div>
  const fails = design.checks.filter((c) => c.status === 'FAIL')
  return (
    <div className="flex flex-col gap-3">
      {fails.length > 0 && <div className="text-xs rounded-lg px-3 py-2 border border-red-800 text-red-200 bg-red-950/40">Correct these before issuing the drawings: {fails.map((c) => c.title).join(', ')}. The details are under Design and checks.</div>}
      {project.levels.every((l) => l.fixtures.length === 0) && <div className="text-xs rounded-lg px-3 py-2 border border-amber-800 text-amber-200 bg-amber-950/30">The fixtures are entered as numbers, so the set has no floor plans. Place them on the plans to get P-100 and P-200 sheets.</div>}
      <SheetViewer drawing={drawing} activeSheet={Math.min(activeSheet, drawing.sheets.length - 1)} setActiveSheet={setActiveSheet} projectName={project.name} prefix="P" packageTitle="Sheet set DXF, calculation report, plot style table and README in one zip"
        buildPackage={() => ({ name: `P_${safeFileName(project.name)}_package.zip`, data: makeZip(buildPlumbingPackage(drawing, project, design)) })} />
    </div>
  )
}
