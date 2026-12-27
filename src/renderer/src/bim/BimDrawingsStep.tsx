import React, { useEffect, useState } from 'react'
import { Box, FileSpreadsheet, FileText, MessageSquareWarning } from 'lucide-react'
import { Working } from '../components/Working'
import type { Drawing } from '../engine/fireProtection/drawing/drawingTypes'
import { SheetViewer } from '../fire/SheetViewer'
import { downloadBytes, downloadText, safeFileName } from '../fire/download'
import { btn, card } from '../plumbing/plUi'
import { JobStopped, bimJob, stopBimJob } from './bimClient'
import type { BimFile } from './bimJobs'
import type { BimData } from './BimWorkspace'

export const BimDrawingsStep: React.FC<{ data: BimData }> = ({ data }) => {
  const { model, clashes, settings, src, busy } = data
  const [active, setActive] = useState(0)
  const [made, setMade] = useState<{ of: BimData['clashes']; drawing: Drawing | null; error?: string } | null>(null)
  const [writing, setWriting] = useState<BimFile | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (busy) return
    let live = true
    bimJob('drawings', { settings }, src, { key: 'drawings' })
      .then((drawing) => live && setMade({ of: clashes, drawing }))
      .catch((e: Error) => live && !(e instanceof JobStopped) && setMade({ of: clashes, drawing: null, error: e.message }))
    return () => { live = false; stopBimJob('drawings') }
    // the clash groups change with the model, the reviews and the free gap
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clashes, busy])
  const ready = made?.of === clashes && !busy ? made : null
  const make = async (file: BimFile): Promise<string | Uint8Array | null> => {
    setWriting(file)
    setFailed(null)
    try { return await bimJob('file', { settings, file }, src) } catch (e) { setFailed(e instanceof Error ? e.message : String(e)); return null } finally { setWriting(null) }
  }
  const save = async (file: BimFile, fileName: string, type: string): Promise<void> => {
    const v = await make(file)
    if (typeof v === 'string') downloadText(fileName, v, type)
    else if (v) downloadBytes(fileName, v)
  }
  const name = safeFileName(model.name || 'building')
  const fails = model.notes.filter((n) => n.status === 'FAIL')
  const open = clashes.filter((c) => c.status !== 'approved' && c.status !== 'resolved').length
  const files: [BimFile, React.ReactNode, string, string, string][] = [
    ['ifc', <Box key="i" size={14} />, 'IFC model (Revit, Navisworks)', `${name}.ifc`, 'application/x-step'],
    ['dxf3d', <Box key="i" size={14} />, '3D DXF (AutoCAD)', `${name}_3D.dxf`, 'application/dxf'],
    ['report', <FileText key="i" size={14} />, 'Clash report', `${name}_clash_report.html`, 'text/html'],
    ['bcf', <MessageSquareWarning key="i" size={14} />, 'Clashes as BCF', `${name}_clashes.bcfzip`, ''],
    ['csv', <FileSpreadsheet key="i" size={14} />, 'Clash table', `${name}_clashes.csv`, 'text/csv'],
    ['openings', <FileSpreadsheet key="i" size={14} />, 'Openings table', `${name}_openings.csv`, 'text/csv']
  ]
  return (
    <div className="flex flex-col gap-3">
      {(fails.length > 0 || open > 0) && <div className="text-xs rounded-lg px-3 py-2 border border-red-800 text-red-200 bg-red-950/40">Not ready to issue: {[fails.length && `${fails.length} level${fails.length > 1 ? 's' : ''} without enough height for the services`, open && `${open} open clash${open > 1 ? 'es' : ''}`].filter(Boolean).join(', ')}.</div>}
      <div className={`${card} flex flex-wrap items-center gap-2`}>
        <span className="text-xs text-neutral-400 mr-1">Export</span>
        {files.map(([id, icon, label, fileName, type]) => <button key={id} disabled={busy || writing !== null} className={btn} data-testid={`bim-export-${id}`} onClick={() => void save(id, fileName, type)}>{icon} {label}</button>)}
        {writing && <Working small text="Writing the file" />}
      </div>
      {failed && <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">The file could not be written: {failed}</div>}
      {ready?.error ? <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">The drawings could not be made: {ready.error}</div>
        : !ready?.drawing ? <Working text="Making the drawings..." />
        : <SheetViewer drawing={ready.drawing} activeSheet={Math.min(active, ready.drawing.sheets.length - 1)} setActiveSheet={setActive} projectName={model.name} prefix="B" packageTitle="Sheet set DXF, IFC, 3D DXF, clash report, BCF, tables and plot style table"
            buildDxf={async () => (await make('sheets')) as string | null}
            buildPackage={async () => { const data = await make('package'); return data ? { name: `B_${name}_package.zip`, data: data as Uint8Array } : null }} />}
    </div>
  )
}
