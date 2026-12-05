import React, { useRef, useState } from 'react'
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
  Stamp,
  Droplet,
  Warehouse,
  Upload
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProjectStore, type FireTool } from '../../store/fireProjectStore'
import type { Id } from '../../engine/fireProtection/project/fireProjectTypes'
import { useLevelEditState } from './levelEditState'
import { FLOOR_OVERLAY_LAYERS } from './floorLayers'

const TOOLS: {
  id: FireTool
  label: string
  icon: React.ReactNode
  needsEdit: boolean
  /** Pump room / tank tools: need an owner level with a drawing and an open project (a finished floor is fine). */
  placement?: boolean
}[] = [
  { id: 'select', label: 'Select', icon: <MousePointer2 size={13} />, needsEdit: false },
  { id: 'pan', label: 'Pan', icon: <Hand size={13} />, needsEdit: false },
  { id: 'room', label: 'Room', icon: <Square size={13} />, needsEdit: true },
  { id: 'stair', label: 'Stair', icon: <Stamp size={13} />, needsEdit: true },
  { id: 'sprinkler', label: 'Sprinklers', icon: <Droplet size={13} />, needsEdit: true },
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
}> = ({ levelId, hiddenLayers, onToggleLayer, onFit, showOverlay, onToggleOverlay }) => {
  const { tool, setTool, importDrawing, projectFinished } = useFireProjectStore(
    useShallow((s) => ({
      tool: s.tool,
      setTool: s.setTool,
      importDrawing: s.importDrawing,
      projectFinished: s.project.status === 'finished'
    }))
  )
  const edit = useLevelEditState(levelId)
  const fileRef = useRef<HTMLInputElement>(null)
  const [layersOpen, setLayersOpen] = useState(false)

  const noDrawingReason = 'Import a DXF/DWG drawing for this level first.'
  const placementReason = (): string => {
    if (edit.covered) return edit.lockReason
    if (projectFinished)
      return 'Project finished: untick Project finished to place the pump room or tank.'
    if (!edit.hasDrawing) return noDrawingReason
    return ''
  }
  const reasonFor = (needsEdit: boolean, placement?: boolean): string => {
    if (placement) return placementReason()
    if (!needsEdit) return ''
    if (edit.locked) return edit.lockReason
    if (!edit.hasDrawing) return noDrawingReason
    return ''
  }
  const layers = edit.resolved?.drawing?.layers ?? []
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
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-200 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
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
        <span className="w-px h-5 bg-neutral-800" />
        {TOOLS.map((t) => {
          const reason = reasonFor(t.needsEdit, t.placement)
          const disabled = reason !== ''
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`tool-${t.id}`}
              disabled={disabled}
              title={disabled ? reason : t.label}
              onClick={() => setTool(t.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default ${
                tool === t.id && !disabled
                  ? 'bg-gradient-to-r from-red-600 to-orange-500 text-white'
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
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
            showOverlay
              ? 'bg-neutral-800 border border-neutral-600 text-neutral-100'
              : 'bg-neutral-950 border border-neutral-800 text-neutral-500'
          }`}
        >
          <Eye size={13} /> Pump room overlay
        </button>
        <button
          type="button"
          data-testid="fit-view"
          title="Zoom to fit"
          onClick={onFit}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-300 hover:text-red-400 cursor-pointer"
        >
          <Maximize size={13} /> Fit
        </button>
        <div className="relative">
          <button
            type="button"
            data-testid="layers-btn"
            disabled={!edit.hasDrawing}
            title="Show / hide drawing layers"
            onClick={() => setLayersOpen(!layersOpen)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-300 hover:text-red-400 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <Layers size={13} /> Layers
          </button>
          {layersOpen && edit.hasDrawing && (
            <div className="absolute right-0 top-[calc(100%+4px)] z-30 w-56 max-h-64 overflow-auto bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl p-2 flex flex-col gap-1">
              <div className="text-[9px] font-bold text-neutral-500 uppercase">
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
                <div className="text-[9px] font-bold text-neutral-500 uppercase pt-1">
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
      {anyReason && (
        <div
          className="flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1"
          data-testid="toolbar-reason"
        >
          <Crosshair size={11} className="shrink-0 mt-0.5" /> {anyReason}
        </div>
      )}
    </div>
  )
}
