import React, { useMemo, useRef, useState } from 'react'
import {
  Container,
  Crosshair,
  Eye,
  Hand,
  Layers,
  MousePointer2,
  Maximize,
  Ruler,
  Square,
  Ban,
  MapPin,
  Stamp,
  Droplet,
  Wind,
  Flame,
  FireExtinguisher,
  Warehouse,
  Upload,
  Download,
  ScanSearch
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { RecognizeDialog } from '../../recognition/RecognizeDialog'
import { toFire } from '../../engine/recognition/apply'
import { useFireProjectStore, type FireTool } from '../../store/fireProjectStore'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import { writeDxf } from '../../engine/fireProtection/drawing/dxfWriter'
import { levelModelDrawing } from '../../engine/fireProtection/export/levelModelDxf'
import { cleanFileName } from '../../engine/fireProtection/export/exportPackage'
import { resolveLevel } from '../../engine/fireProtection/project/fireProjectModel'
import { downloadText } from '../download'
import { exportDwgFromApp, type DwgExportStatus } from '../dwgExport'
import { useLevelEditState } from './levelEditState'
import { FLOOR_OVERLAY_LAYERS } from './floorLayers'

const TOOLS: {
  id: FireTool
  label: string
  icon: React.ReactNode
  needsEdit: boolean
  /** Pump room / tank tools: need an owner level with a drawing and an open project (a finished floor is fine). */
  placement?: boolean
  /** FDC point: owner level with a drawing, on the pump-room level (any level while there is no pump room). */
  fdc?: boolean
}[] = [
  { id: 'select', label: 'Select', icon: <MousePointer2 size={13} />, needsEdit: false },
  { id: 'pan', label: 'Pan', icon: <Hand size={13} />, needsEdit: false },
  { id: 'room', label: 'Room', icon: <Square size={13} />, needsEdit: true },
  { id: 'stair', label: 'Stair', icon: <Stamp size={13} />, needsEdit: true },
  { id: 'nogo', label: 'No-go area', icon: <Ban size={13} />, needsEdit: true },
  {
    id: 'fdc',
    label: 'FDC',
    icon: <MapPin size={13} />,
    needsEdit: false,
    placement: true,
    fdc: true
  },
  { id: 'sprinkler', label: 'Sprinklers', icon: <Droplet size={13} />, needsEdit: true },
  { id: 'fm200', label: 'FM-200', icon: <Wind size={13} />, needsEdit: true },
  { id: 'co2', label: 'CO2', icon: <Flame size={13} />, needsEdit: true },
  {
    id: 'extinguisher',
    label: 'Extinguisher',
    icon: <FireExtinguisher size={13} />,
    needsEdit: true
  },
  { id: 'calibrate', label: 'Calibrate', icon: <Ruler size={13} />, needsEdit: true },
  {
    id: 'pumproom',
    label: 'Pump room',
    icon: <Warehouse size={13} />,
    needsEdit: false,
    placement: true
  },
  { id: 'tank', label: 'Tank', icon: <Container size={13} />, needsEdit: false, placement: true }
]

export const LevelToolbar: React.FC<{
  levelId: Id
  hiddenLayers: Set<string>
  onToggleLayer: (name: string) => void
  onFit: () => void
  showOverlay: boolean
  onToggleOverlay: () => void
  showCoverage?: boolean
  onToggleCoverage?: () => void
}> = ({
  levelId,
  hiddenLayers,
  onToggleLayer,
  onFit,
  showOverlay,
  onToggleOverlay,
  showCoverage = true,
  onToggleCoverage
}) => {
  const { tool, setTool, importDrawing, projectFinished, pumpLevelId } = useFireProjectStore(
    useShallow((s) => ({
      tool: s.tool,
      setTool: s.setTool,
      importDrawing: s.importDrawing,
      projectFinished: s.project.status === 'finished',
      pumpLevelId: s.project.pumpRoom.rect ? s.project.pumpRoom.levelId : null
    }))
  )
  const edit = useLevelEditState(levelId)
  const fileRef = useRef<HTMLInputElement>(null)
  const [layersOpen, setLayersOpen] = useState(false)
  const [exportBg, setExportBg] = useState(true)
  const [dwg, setDwg] = useState<DwgExportStatus | null>(null)
  const [dwgBusy, setDwgBusy] = useState(false)

  /** Build the level DXF and its clean file name (NN_<level>, NN = order by ascending elevation). */
  const buildLevelDxf = (): { dxf: string; base: string } => {
    const project = useFireProjectStore.getState().project
    const fireResult = useFireProtectionStore.getState().result
    const levels = [...project.levels].sort((a, b) => a.elevationM - b.elevationM)
    const idx = levels.findIndex((l) => l.id === levelId)
    const level = levels[idx]
    const mpu = resolveLevel(project, levelId).drawing?.metresPerUnit ?? 0.001
    const d = levelModelDrawing(project, levelId, { background: exportBg, fireResult })
    return {
      dxf: writeDxf(d, { ltScale: 0.001 / mpu }),
      base: `${String(idx + 1).padStart(2, '0')}_${cleanFileName(level?.name ?? 'level')}`
    }
  }

  const noDrawingReason = 'Import a DXF/DWG drawing for this level first.'
  const placementReason = (): string => {
    if (edit.covered) return edit.lockReason
    if (projectFinished)
      return 'Project finished: untick Project finished to place the pump room or tank.'
    if (!edit.hasDrawing) return noDrawingReason
    return ''
  }
  const reasonFor = (needsEdit: boolean, placement?: boolean, fdc?: boolean): string => {
    if (fdc) {
      const base = placementReason()
      if (base) return base
      if (pumpLevelId && pumpLevelId !== levelId) return 'The FDC is placed on the pump-room level.'
      return ''
    }
    if (placement) return placementReason()
    if (!needsEdit) return ''
    if (edit.locked) return edit.lockReason
    if (!edit.hasDrawing) return noDrawingReason
    return ''
  }
  const layers = edit.resolved?.drawing?.layers ?? []
  const [reading, setReading] = useState(false)
  const source = edit.resolved?.drawing
  const plan = useMemo(() => (source ? { entities: source.entities, blocks: source.blocks, metresPerUnit: source.metresPerUnit, hidden: hiddenLayers, yUp: true } : null), [source, hiddenLayers])
  const anyReason = edit.locked
    ? edit.lockReason
    : !edit.hasDrawing
      ? noDrawingReason
      : projectFinished
        ? 'Project finished: untick Project finished to place the pump room or tank.'
        : ''

  return (
    <div className="flex flex-col gap-2" data-testid="level-toolbar">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="import-drawing"
          disabled={edit.locked}
          title={edit.locked ? edit.lockReason : 'Import a DXF or DWG drawing for this level'}
          onClick={() => fileRef.current?.click()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-semibold text-neutral-200 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <Upload size={13} /> Import DXF/DWG
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".dxf,.dwg"
          className="hidden"
          data-testid="drawing-file-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void importDrawing(levelId, f)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          data-testid="find-rooms"
          disabled={edit.locked || !edit.hasDrawing}
          title={edit.locked ? edit.lockReason : edit.hasDrawing ? 'Read the rooms and stairs from the drawing' : noDrawingReason}
          onClick={() => setReading(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-xs font-semibold text-white cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <ScanSearch size={13} /> Find the rooms
        </button>
        {reading && plan && (
          <RecognizeDialog
            plan={plan}
            mode="fire"
            existing={[...(edit.resolved?.rooms ?? []), ...(edit.resolved?.stairAreas ?? [])].map((r) => r.polygon)}
            onClose={() => setReading(false)}
            onRooms={(found) => {
              const f = toFire(found)
              useFireProjectStore.getState().addFoundRooms(levelId, f.rooms, f.stairs)
            }}
          />
        )}
        <span className="w-px h-5 bg-neutral-800" />
        {TOOLS.map((t) => {
          const reason = reasonFor(t.needsEdit, t.placement, t.fdc)
          const disabled = reason !== ''
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`tool-${t.id}`}
              disabled={disabled}
              title={disabled ? reason : t.label}
              onClick={() => setTool(t.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default ${
                tool === t.id && !disabled
                  ? 'bg-blue-600 hover:bg-blue-500 text-white'
                  : 'bg-neutral-950 border border-neutral-800 text-neutral-300 hover:text-red-400'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          )
        })}
        <span className="w-px h-5 bg-neutral-800" />
        <button
          type="button"
          data-testid="toggle-overlay"
          aria-pressed={showOverlay}
          title="Show / hide the pump room and tank overlay"
          onClick={onToggleOverlay}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
            showOverlay
              ? 'bg-neutral-800 border border-neutral-600 text-neutral-100'
              : 'bg-neutral-950 border border-neutral-800 text-neutral-500'
          }`}
        >
          <Eye size={13} /> Pump room overlay
        </button>
        <button
          type="button"
          data-testid="toggle-fe-coverage"
          aria-pressed={showCoverage}
          title="Show / hide the extinguisher coverage gaps (red)"
          onClick={onToggleCoverage}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
            showCoverage
              ? 'bg-neutral-800 border border-neutral-600 text-neutral-100'
              : 'bg-neutral-950 border border-neutral-800 text-neutral-500'
          }`}
        >
          <Eye size={13} /> Coverage
        </button>
        <button
          type="button"
          data-testid="fit-view"
          title="Zoom to fit"
          onClick={onFit}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-semibold text-neutral-300 hover:text-red-400 cursor-pointer"
        >
          <Maximize size={13} /> Fit
        </button>
        <span className="w-px h-5 bg-neutral-800" />
        <label
          className="flex items-center gap-1.5 text-[11px] text-neutral-300"
          title="Include the architectural drawing as a grey background layer"
        >
          <input
            type="checkbox"
            data-testid="export-level-bg"
            className="accent-red-600"
            checked={exportBg}
            onChange={(e) => setExportBg(e.target.checked)}
          />
          with background
        </label>
        <button
          type="button"
          data-testid="export-level-dxf"
          disabled={!edit.hasDrawing}
          title={edit.hasDrawing ? 'Export this level as a DXF model' : noDrawingReason}
          onClick={() => {
            const { dxf, base } = buildLevelDxf()
            downloadText(`${base}.dxf`, dxf, 'application/dxf')
          }}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-semibold text-neutral-300 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <Download size={13} /> Export level DXF
        </button>
        <button
          type="button"
          data-testid="export-level-dwg"
          disabled={!edit.hasDrawing || dwgBusy}
          title={edit.hasDrawing ? 'Export this level as a DWG (desktop app)' : noDrawingReason}
          onClick={async () => {
            const { dxf, base } = buildLevelDxf()
            setDwgBusy(true)
            setDwg({ ok: true, message: 'Converting to DWG...' })
            setDwg(await exportDwgFromApp(dxf, `${base}.dwg`))
            setDwgBusy(false)
          }}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-semibold text-neutral-300 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <Download size={13} /> Export level DWG
        </button>
        <div className="relative">
          <button
            type="button"
            data-testid="layers-btn"
            disabled={!edit.hasDrawing}
            title="Show / hide drawing layers"
            onClick={() => setLayersOpen(!layersOpen)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-semibold text-neutral-300 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <Layers size={13} /> Layers
          </button>
          {layersOpen && edit.hasDrawing && (
            <div className="absolute right-0 top-[calc(100%+4px)] z-30 w-56 max-h-64 overflow-auto bg-neutral-900 border border-neutral-800 rounded-xl p-2 flex flex-col gap-1">
              <div className="text-[11px] font-semibold text-neutral-500">
                Sprinkler layout and piping
              </div>
              {FLOOR_OVERLAY_LAYERS.map((l) => (
                <label
                  key={l.id}
                  className="flex items-center gap-2 text-[11px] text-neutral-300"
                  data-testid={`overlay-layer-${l.id}`}
                >
                  <input
                    type="checkbox"
                    className="accent-red-600"
                    checked={!hiddenLayers.has(l.id)}
                    onChange={() => onToggleLayer(l.id)}
                  />
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ background: l.color }}
                  />
                  <span className="truncate">{l.label}</span>
                </label>
              ))}
              {layers.length > 0 && (
                <div className="text-[11px] font-semibold text-neutral-500 pt-1">
                  Drawing layers
                </div>
              )}
              {layers.map((l) => (
                <label
                  key={l.name}
                  className="flex items-center gap-2 text-[11px] text-neutral-300"
                >
                  <input
                    type="checkbox"
                    className="accent-red-600"
                    checked={!hiddenLayers.has(l.name)}
                    onChange={() => onToggleLayer(l.name)}
                  />
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ background: l.color ?? '#94a3b8' }}
                  />
                  <span className="truncate">{l.name}</span>
                  <span className="flex-1" />
                  <span className="text-neutral-600">{l.count}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
      {dwg && (
        <div
          data-testid="export-level-dwg-status"
          className={`text-[11px] rounded-lg px-3 py-2 border ${dwg.ok ? 'border-emerald-800 text-emerald-300 bg-emerald-950/30' : 'border-amber-800 text-amber-200 bg-amber-950/30'}`}
        >
          {dwg.message}
        </div>
      )}
      {anyReason && (
        <div
          className="flex items-start gap-1.5 text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1"
          data-testid="toolbar-reason"
        >
          <Crosshair size={11} className="shrink-0 mt-0.5" /> {anyReason}
        </div>
      )}
    </div>
  )
}
