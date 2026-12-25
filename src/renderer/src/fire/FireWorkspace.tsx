import React from 'react'
import {
  AlertTriangle,
  BarChart3,
  ClipboardCheck,
  Coins,
  Cylinder,
  DraftingCompass,
  FileText,
  FlameKindling,
  Building2,
  Flame,
  Droplets,
  Network,
  GraduationCap,
  FolderTree,
  X,
  Warehouse,
  Gauge
} from 'lucide-react'
import { useFireProtectionStore, type FireView } from '../store/fireProtectionStore'
import { useShallow } from 'zustand/react/shallow'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { useFireProjectStore } from '../store/fireProjectStore'
import { ProjectTree } from './project/ProjectTree'
import { PropertiesPanel } from './project/PropertiesPanel'
import { ProjectPane } from './project/ProjectNodeView'
import { DrawingPreview } from './DrawingPreview'
import { LearningPanel } from './LearningPanel'
import {
  ChecksPanel,
  HydraulicCalcPanel,
  PumpRoomPanel,
  PumpsPanel,
  StandpipePanel,
  ReportPanel,
  StatusChip,
  TankPanel
} from './FireResultsPanels'
import { ExtinguisherPanel } from './ExtinguisherPanel'
import { FloorChecksSection, FloorPipingPanel } from './FloorPipingPanel'
import { SystemCheckPanel } from './SystemCheckPanel'
import { ServiceCostPanel } from '../panels/ServiceCostPanel'
import { AgentPanel } from './AgentPanel'
import { gpmToLpm, psiToBar } from '../engine/fireProtection/hydraulics'

const FireCost: React.FC = () => {
  const project = useFireProjectStore((s) => s.project)
  const save = useFireProjectStore((s) => s.setPricing)
  return <ServiceCostPanel disc="FIRE" name={project.info.name} pricing={project.pricing} save={save} />
}

const TABS: { id: FireView; label: string; icon: React.ReactNode }[] = [
  { id: 'project', label: 'Project', icon: <FolderTree size={14} /> },
  { id: 'learning', label: 'Learning', icon: <GraduationCap size={14} /> },
  { id: 'drawings', label: 'Drawings', icon: <DraftingCompass size={14} /> },
  { id: 'calc', label: 'Hydraulic Calc', icon: <Droplets size={14} /> },
  { id: 'floorpiping', label: 'Floor Piping', icon: <Network size={14} /> },
  { id: 'systemcheck', label: 'System Check', icon: <Gauge size={14} /> },
  { id: 'agents', label: 'Agents', icon: <FlameKindling size={14} /> },
  { id: 'standpipe', label: 'Standpipe', icon: <Building2 size={14} /> },
  { id: 'extinguishers', label: 'Extinguishers', icon: <FlameKindling size={14} /> },
  { id: 'pumps', label: 'Pumps', icon: <Cylinder size={14} /> },
  { id: 'tank', label: 'Tank & Sump', icon: <Warehouse size={14} /> },
  { id: 'room', label: 'Pump Room', icon: <BarChart3 size={14} /> },
  { id: 'checks', label: 'Checks', icon: <ClipboardCheck size={14} /> },
  { id: 'report', label: 'Report', icon: <FileText size={14} /> },
  { id: 'cost', label: 'Cost and Prices', icon: <Coins size={14} /> }
]

const XL_COLS: Record<number, string> = {
  7: 'xl:grid-cols-7',
  8: 'xl:grid-cols-8',
  9: 'xl:grid-cols-9'
}

const Stat: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode }> = ({
  label,
  value,
  sub
}) => (
  <div className="flex flex-col min-w-0">
    <span className="text-[9px] font-bold text-neutral-500 uppercase">{label}</span>
    <span className="text-sm font-bold text-neutral-100 font-mono">{value}</span>
    {sub && <span className="text-[10px] text-neutral-500 font-mono">{sub}</span>}
  </div>
)

export const FireWorkspace: React.FC = () => {
  const { result, error, activeView, setActiveView, pending, reset } = useFireProtectionStore(
    useShallow((s) => ({
      result: s.result,
      error: s.error,
      activeView: s.activeView,
      setActiveView: s.setActiveView,
      pending: s.pending,
      reset: s.reset
    }))
  )

  const { lastError, clearError } = useFireProjectStore(
    useShallow((s) => ({ lastError: s.lastError, clearError: s.clearError }))
  )

  const header =
    result &&
    (() => {
      const main = result.pumps.mainPumps[0]
      const failing = result.checks.filter((c) => c.status === 'fail').length
      const warns = result.checks.filter((c) => c.status === 'warn').length
      const overall = failing > 0 ? 'fail' : warns > 0 ? 'warn' : 'pass'
      const t = result.tank
      return (
        <div
          className={`bg-neutral-900 border border-neutral-850 rounded-2xl p-5 grid grid-cols-2 md:grid-cols-4 ${XL_COLS[7 + (result.standpipe ? 1 : 0) + (result.extinguishers ? 1 : 0)]} gap-4 shadow-xl`}
        >
          <Stat
            label="Pump rated"
            value={`${main.ratedFlowGpm.toFixed(0)} gpm @ ${main.ratedNetPressurePsi.toFixed(0)} psi`}
            sub={`${gpmToLpm(main.ratedFlowGpm).toFixed(0)} L/min @ ${psiToBar(main.ratedNetPressurePsi).toFixed(1)} bar`}
          />
          <Stat
            label="Driver HP"
            value={result.pumps.mainPumps.map((p) => `${p.driverHp.toFixed(0)} HP`).join(' + ')}
            sub={result.pumps.mainPumps.map((p) => p.driver).join(' + ')}
          />
          <Stat
            label="Jockey"
            value={`${result.pumps.jockey.motorHp.toFixed(1)} HP`}
            sub={`${result.pumps.jockey.ratedFlowGpm.toFixed(0)} gpm`}
          />
          <Stat
            label="Tank"
            value={`${t.providedEffectiveM3.toFixed(0)} m³`}
            sub={`${t.internalLengthM.toFixed(1)} x ${t.internalWidthM.toFixed(1)} x ${t.totalInternalHeightM.toFixed(1)} m`}
          />
          <Stat
            label="Pump room"
            value={`${(result.room.lengthMm / 1000).toFixed(1)} x ${(result.room.widthMm / 1000).toFixed(1)} m`}
            sub={`H ${(result.room.clearHeightMm / 1000).toFixed(1)} m`}
          />
          {result.standpipe &&
            (() => {
              const sp = result.standpipe
              const gov = sp.risers.find((r) => r.tag === sp.governingRiserTag)
              const prv = gov ? gov.outlets.filter((o) => o.prvRequired).length : 0
              return (
                <Stat
                  label="Standpipe"
                  value={`${sp.governingRiserTag} governs`}
                  sub={`${prv} PRV/riser${sp.highRise ? ' · high-rise' : ''}`}
                />
              )
            })()}
          {result.extinguishers && (
            <Stat
              label="Extinguishers"
              value={result.extinguishers.totalCount}
              sub={`${result.extinguishers.zones.length} zones`}
            />
          )}
          <Stat label="Overall" value={<StatusChip status={overall} />} />
          <Stat
            label="Failing / warnings"
            value={`${failing} / ${warns}`}
            sub={`of ${result.checks.length} checks`}
          />
        </div>
      )
    })()

  return (
    <main className="relative z-10 flex-1 grid grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)_300px] gap-6 p-6">
      <aside className="flex flex-col gap-3 min-w-0 xl:sticky xl:top-6 xl:self-start">
        <ProjectTree />
      </aside>
      <div className="flex flex-col gap-5 min-w-0">
        <div className="flex items-center gap-2 text-xs text-neutral-400">
          <Flame size={16} className="text-red-500" />
          <span className="font-bold uppercase tracking-wider text-neutral-300">
            Fire Pump Room & Water Tank Design
          </span>
          {pending && (
            <span className="text-[10px] text-orange-400 animate-pulse">Recalculating...</span>
          )}
        </div>
        {lastError && (
          <div
            data-testid="project-error"
            className="flex items-start gap-2 bg-amber-950/40 border border-amber-800/60 text-amber-200 text-xs rounded-2xl px-4 py-3"
          >
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span className="flex-1">{lastError}</span>
            <button
              type="button"
              aria-label="Dismiss"
              data-testid="project-error-dismiss"
              onClick={clearError}
              className="text-amber-300 hover:text-white cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 bg-red-950/40 border border-red-800/60 text-red-300 text-xs rounded-2xl px-4 py-3">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>
              <strong>Design error:</strong> {error}
              {result && ' - showing the last valid design.'}
            </span>
          </div>
        )}
        {header}
        {(result || activeView === 'project' || activeView === 'cost') && (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-neutral-850 pb-2">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveView(t.id)}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeView === t.id
                      ? 'bg-gradient-to-r from-red-600 to-orange-500 text-white shadow-lg shadow-red-500/20'
                      : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
                  }`}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </div>
            <ErrorBoundary
              key={activeView}
              area={`The ${activeView} tab`}
              onReset={reset}
              resetLabel="Reset design to default"
            >
              {activeView === 'project' && <ProjectPane />}
              {result && activeView === 'learning' && <LearningPanel />}
              {result && activeView === 'drawings' && <DrawingPreview />}
              {result && activeView === 'calc' && <HydraulicCalcPanel result={result} />}
              {result && activeView === 'floorpiping' && <FloorPipingPanel />}
              {result && activeView === 'systemcheck' && <SystemCheckPanel />}
              {result && activeView === 'agents' && <AgentPanel />}
              {result && activeView === 'standpipe' && <StandpipePanel result={result} />}
              {result && activeView === 'extinguishers' && <ExtinguisherPanel result={result} />}
              {result && activeView === 'pumps' && <PumpsPanel result={result} />}
              {result && activeView === 'tank' && <TankPanel result={result} />}
              {result && activeView === 'room' && <PumpRoomPanel result={result} />}
              {result && activeView === 'checks' && (
                <>
                  <ChecksPanel result={result} />
                  <FloorChecksSection />
                </>
              )}
              {activeView === 'cost' && <FireCost />}
              {result && activeView === 'report' && <ReportPanel result={result} />}
            </ErrorBoundary>
          </>
        )}
        {!result && !error && activeView !== 'project' && (
          <div className="text-xs text-neutral-500">Computing...</div>
        )}
      </div>
      <aside className="flex flex-col gap-3 min-w-0 xl:sticky xl:top-6 xl:self-start">
        <PropertiesPanel />
      </aside>
    </main>
  )
}
