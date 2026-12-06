/** Pump room workspace (sub-project 9): toolbar and canvas, opened by the Pump Room node of the project tree. */
import React, { useMemo, useRef, useState } from 'react'
import {
  ArrowRightLeft,
  Container,
  Eye,
  Layers,
  Maximize,
  MousePointer2,
  RotateCw,
  Square,
  Undo2,
  Upload,
  Warehouse,
  X
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { pumpRoomLevelId, useFireProjectStore, type PrTool } from '../../store/fireProjectStore'
import { useFireProtectionStore } from '../../store/fireProtectionStore'
import { PumpRoomCanvas } from './PumpRoomCanvas'
import { modeText, nfpaText, pumpRoomStatus } from './pumpRoomUi'

const btn =
  'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default'
const btnIdle = 'bg-neutral-950 border border-neutral-800 text-neutral-300 hover:text-red-400'

const TOOLS: { id: PrTool; testId: string; label: string; icon: React.ReactNode; title: string }[] =
  [
    {
      id: 'select',
      testId: 'pr-tool-select',
      label: 'Select / move',
      icon: <MousePointer2 size={13} />,
      title: 'Select and drag equipment'
    },
    {
      id: 'align',
      testId: 'pr-tool-align',
      label: 'Align to level',
      icon: <ArrowRightLeft size={13} />,
      title: 'Pick 2 points here, then the same 2 points on the level drawing'
    },
    {
      id: 'room',
      testId: 'pr-tool-room',
      label: 'Room',
      icon: <Square size={13} />,
      title: 'Draw the pump room outline (polygon)'
    },
    {
      id: 'tank',
      testId: 'pr-tool-tank',
      label: 'Tank',
      icon: <Container size={13} />,
      title: 'Draw the fire water tank outline (polygon)'
    },
    {
      id: 'wall',
      testId: 'pr-tool-wall',
      label: 'Tank wall',
      icon: <Warehouse size={13} />,
      title: 'Pick the room edge shared with the tank'
    }
  ]

export const PumpRoomWorkspace: React.FC = () => {
  const {
    project,
    prTool,
    setPrTool,
    prSelected,
    prLevelChoice,
    overrideHistory,
    importPumpRoomDrawing,
    resetPrSelected,
    rotatePrSelected,
    resetEquipmentOverrides,
    refitPumpRoom,
    undoOverride
  } = useFireProjectStore(
    useShallow((s) => ({
      project: s.project,
      prTool: s.prTool,
      setPrTool: s.setPrTool,
      prSelected: s.prSelected,
      prLevelChoice: s.prLevelChoice,
      overrideHistory: s.overrideHistory,
      importPumpRoomDrawing: s.importPumpRoomDrawing,
      resetPrSelected: s.resetPrSelected,
      rotatePrSelected: s.rotatePrSelected,
      resetEquipmentOverrides: s.resetEquipmentOverrides,
      refitPumpRoom: s.refitPumpRoom,
      undoOverride: s.undoOverride
    }))
  )
  const result = useFireProtectionStore((s) => s.result)
  const fileRef = useRef<HTMLInputElement>(null)
  const [fitSignal, setFitSignal] = useState(0)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [layersOpen, setLayersOpen] = useState(false)
  const pr = project.pumpRoom
  const status = useMemo(() => pumpRoomStatus(project, result), [project, result])
  const finished = project.status === 'finished'
  const levelId = pumpRoomLevelId(project, prLevelChoice)
  const hasDrawing =
    !!pr.drawing || (!!levelId && !!project.levels.find((l) => l.id === levelId)?.drawing)
  const noEdit = finished ? 'Project finished: untick Project finished to edit.' : ''
  const noDraw =
    noEdit || (hasDrawing ? '' : 'Import a pump room drawing, or a drawing for the level, first.')
  const hasRoom = !!pr.roomPolygon
  const reasonFor = (t: PrTool): string => {
    if (t === 'select') return ''
    if (t === 'tank') return noDraw || (hasRoom ? '' : 'Draw the pump room first.')
    if (t === 'wall') return noEdit || (hasRoom ? '' : 'Draw the pump room first.')
    return noDraw
  }
  const layers = (pr.drawing ?? project.levels.find((l) => l.id === levelId)?.drawing)?.layers ?? []
  const selIsOverridable = !!prSelected
  const selHasOverride = !!prSelected && !!pr.overrides[prSelected]
  const isOpening = !!prSelected && /^(DOOR|LVR)-\d+$/.test(prSelected)
  const hasAnyOverride = Object.keys(pr.overrides).length > 0

  return (
    <div className="flex flex-col gap-3" data-testid="pumproom-view">
      <div className="flex items-center gap-3 text-sm font-bold text-neutral-200">
        <Warehouse size={16} className="text-neutral-400" />
        Pump Room
        <span
          className="text-[11px] font-normal text-neutral-400 font-mono"
          data-testid="pumproom-status-line"
        >
          {modeText(status)} · {nfpaText(status)}
        </span>
      </div>
      <div className="flex flex-col gap-2" data-testid="pumproom-toolbar">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="pr-import-drawing"
            disabled={finished}
            title={finished ? noEdit : "Import the architect's pump room plan (DXF or DWG)"}
            onClick={() => fileRef.current?.click()}
            className={`${btn} ${btnIdle}`}
          >
            <Upload size={13} /> Import drawing
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".dxf,.dwg"
            className="hidden"
            data-testid="pr-drawing-input"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void importPumpRoomDrawing(f)
              e.target.value = ''
            }}
          />
          <span className="w-px h-5 bg-neutral-800" />
          {TOOLS.map((t) => {
            const reason = reasonFor(t.id)
            return (
              <button
                key={t.id}
                type="button"
                data-testid={t.testId}
                disabled={reason !== ''}
                title={reason || t.title}
                aria-pressed={prTool === t.id}
                onClick={() => setPrTool(t.id)}
                className={`${btn} ${
                  prTool === t.id && reason === ''
                    ? 'bg-gradient-to-r from-red-600 to-orange-500 text-white'
                    : btnIdle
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
            data-testid="pr-rotate"
            disabled={finished || !selIsOverridable || isOpening}
            title="Rotate the selected equipment 90 degrees (R)"
            onClick={rotatePrSelected}
            className={`${btn} ${btnIdle}`}
          >
            <RotateCw size={13} /> Rotate 90
          </button>
          <button
            type="button"
            data-testid="pr-reset-item"
            disabled={finished || !selHasOverride}
            title="Put the selected item back where the layout placed it"
            onClick={resetPrSelected}
            className={`${btn} ${btnIdle}`}
          >
            <X size={13} /> Reset item
          </button>
          <button
            type="button"
            data-testid="pr-reset-all"
            disabled={finished || !hasAnyOverride}
            title="Remove every move and rotation (back to the automatic layout)"
            onClick={resetEquipmentOverrides}
            className={`${btn} ${btnIdle}`}
          >
            <X size={13} /> Reset all
          </button>
          <button
            type="button"
            data-testid="pr-refit"
            disabled={finished || !hasRoom}
            title="Fit the NFPA 20 layout into the room again (new tank wall / mirror / offset choice)"
            onClick={refitPumpRoom}
            className={`${btn} ${btnIdle}`}
          >
            <Eye size={13} /> Re-fit
          </button>
          <button
            type="button"
            data-testid="pr-undo"
            disabled={finished || overrideHistory.length === 0}
            title="Undo the last move (Ctrl+Z)"
            onClick={undoOverride}
            className={`${btn} ${btnIdle}`}
          >
            <Undo2 size={13} /> Undo
          </button>
          <span className="w-px h-5 bg-neutral-800" />
          <button
            type="button"
            data-testid="pr-fitview"
            title="Zoom to fit"
            onClick={() => setFitSignal((n) => n + 1)}
            className={`${btn} ${btnIdle}`}
          >
            <Maximize size={13} /> Fit view
          </button>
          <div className="relative">
            <button
              type="button"
              data-testid="pr-layers-btn"
              disabled={layers.length === 0}
              title="Show / hide drawing layers"
              onClick={() => setLayersOpen(!layersOpen)}
              className={`${btn} ${btnIdle}`}
            >
              <Layers size={13} /> Layers
            </button>
            {layersOpen && layers.length > 0 && (
              <div className="absolute right-0 top-[calc(100%+4px)] z-30 w-56 max-h-64 overflow-auto bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl p-2 flex flex-col gap-1">
                {layers.map((l) => (
                  <label
                    key={l.name}
                    className="flex items-center gap-2 text-[11px] text-neutral-300"
                  >
                    <input
                      type="checkbox"
                      className="accent-red-600"
                      checked={!hidden.has(l.name)}
                      onChange={() =>
                        setHidden((h) => {
                          const n = new Set(h)
                          if (n.has(l.name)) n.delete(l.name)
                          else n.add(l.name)
                          return n
                        })
                      }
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
        {noEdit && (
          <div className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1">
            {noEdit}
          </div>
        )}
      </div>
      <PumpRoomCanvas fitSignal={fitSignal} hiddenLayers={hidden} />
    </div>
  )
}
