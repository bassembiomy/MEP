import React, { useEffect, useState } from 'react'
import { Box, FileSpreadsheet, FileText, MessageSquareWarning } from 'lucide-react'
import { bimPackage } from '../engine/bim/bimPackage'
import { generateBimDrawings } from '../engine/bim/bimSheets'
import { writeDxf3d } from '../engine/bim/dxf3d'
import { writeBimIfc } from '../engine/bim/ifc'
import { clashBcf, clashCsv, clashReportHtml, openingsCsv } from '../engine/bim/report'
import type { Drawing } from '../engine/fireProtection/drawing/drawingTypes'
import { makeZip } from '../engine/fireProtection/export/zipWriter'
import { SheetViewer } from '../fire/SheetViewer'
import { downloadBytes, downloadText, safeFileName } from '../fire/download'
import { btn, card } from '../plumbing/plUi'
import type { BimData } from './BimWorkspace'

export const BimDrawingsStep: React.FC<{ data: BimData }> = ({ data }) => {
  const { model, clashes, settings } = data
  const [active, setActive] = useState(0)
  const [made, setMade] = useState<{ of: BimData['model']; clashes: BimData['clashes']; drawing: Drawing | null; error?: string } | null>(null)
  useEffect(() => {
    // the page shows its state first: a large building takes some seconds
    const t = setTimeout(() => {
      try { setMade({ of: model, clashes, drawing: generateBimDrawings(model, clashes) }) } catch (e) { setMade({ of: model, clashes, drawing: null, error: e instanceof Error ? e.message : String(e) }) }
    }, 30)
    return () => clearTimeout(t)
  }, [model, clashes])
  const ready = made && made.of === model && made.clashes === clashes ? made : null
  const name = safeFileName(model.name || 'building')
  const fails = model.notes.filter((n) => n.status === 'FAIL')
  const open = clashes.filter((c) => c.status !== 'approved' && c.status !== 'resolved').length
  const files: [string, React.ReactNode, string, () => void][] = [
    ['ifc', <Box key="i" size={14} />, 'IFC model (Revit, Navisworks)', () => downloadText(`${name}.ifc`, writeBimIfc(model), 'application/x-step')],
    ['dxf3d', <Box key="i" size={14} />, '3D DXF (AutoCAD)', () => downloadText(`${name}_3D.dxf`, writeDxf3d(model), 'application/dxf')],
    ['report', <FileText key="i" size={14} />, 'Clash report', () => downloadText(`${name}_clash_report.html`, clashReportHtml(model, clashes, settings), 'text/html')],
    ['bcf', <MessageSquareWarning key="i" size={14} />, 'Clashes as BCF', () => downloadBytes(`${name}_clashes.bcfzip`, makeZip(clashBcf(model, clashes)))],
    ['csv', <FileSpreadsheet key="i" size={14} />, 'Clash table', () => downloadText(`${name}_clashes.csv`, clashCsv(model, clashes), 'text/csv')],
    ['openings', <FileSpreadsheet key="i" size={14} />, 'Openings table', () => downloadText(`${name}_openings.csv`, openingsCsv(model), 'text/csv')]
  ]
  return (
    <div className="flex flex-col gap-3">
      {(fails.length > 0 || open > 0) && <div className="text-xs rounded-lg px-3 py-2 border border-red-800 text-red-200 bg-red-950/40">Not ready to issue: {[fails.length && `${fails.length} level${fails.length > 1 ? 's' : ''} without enough height for the services`, open && `${open} open clash${open > 1 ? 'es' : ''}`].filter(Boolean).join(', ')}.</div>}
      <div className={`${card} flex flex-wrap items-center gap-2`}>
        <span className="text-xs text-neutral-400 mr-1">Export</span>
        {files.map(([id, icon, label, run]) => <button key={id} className={btn} data-testid={`bim-export-${id}`} onClick={run}>{icon} {label}</button>)}
      </div>
      {ready?.error ? <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">The drawings could not be made: {ready.error}</div>
        : !ready?.drawing ? <div className={`${card} text-sm text-neutral-400 text-center`}>Making the drawings...</div>
        : <SheetViewer drawing={ready.drawing} activeSheet={Math.min(active, ready.drawing.sheets.length - 1)} setActiveSheet={setActive} projectName={model.name} prefix="B" packageTitle="Sheet set DXF, IFC, 3D DXF, clash report, BCF, tables and plot style table"
            buildPackage={() => ({ name: `B_${name}_package.zip`, data: makeZip(bimPackage(ready.drawing!, model, clashes, settings)) })} />}
    </div>
  )
}
