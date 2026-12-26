import React, { useCallback, useEffect } from 'react';
import { Toolbar } from './components/Toolbar';
import { FloorPlanCanvas } from './canvas/FloorPlanCanvas';
import { ZonePropertiesPanel } from './panels/ZonePropertiesPanel';
import { OptimizerStudioPanel } from './panels/OptimizerStudioPanel';
import { StaticPressurePanel } from './panels/StaticPressurePanel';
import { SystemComparisonTable } from './panels/SystemComparisonTable';
import { LoadSummaryPanel } from './panels/LoadSummaryPanel';
import { RoomsPanel } from './panels/RoomsPanel';
import { HvacProjectBar } from './components/HvacProjectBar';
import { CostPanel } from './panels/CostPanel';
import { HvacDrawingsPanel } from './panels/HvacDrawingsPanel';
import { AirDistributionSchedulePanel } from './panels/AirDistributionSchedulePanel';
import { useProjectStore } from './store/projectStore';
import Versions from './components/Versions';
import { useFireProtectionStore } from './store/fireProtectionStore';
import { useFireProjectStore } from './store/fireProjectStore';
import { FireWorkspace } from './fire/FireWorkspace';
import { usePlumbingStore } from './store/plumbingStore';
import { BimWorkspace } from './bim/BimWorkspace';
import { useShallow } from 'zustand/react/shallow';
import { useBimStore } from './store/bimStore';
import { PlumbingWorkspace } from './plumbing/PlumbingWorkspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Boxes, Droplets, Flame, Wind, LayoutGrid, Info, Sparkles, Gauge, Award, Table, FileSpreadsheet, Save, FolderOpen, Ruler, FilePlus, LayoutList, Coins } from 'lucide-react';

function App(): React.JSX.Element {
  const { project, setProject, activeTab, setActiveTab, hvacDirty, hvacError, saveHvac, openProject, newProject } = useProjectStore(useShallow((s) => ({
    project: s.project, setProject: s.setProject, activeTab: s.activeTab, setActiveTab: s.setActiveTab, hvacDirty: s.dirty, hvacError: s.fileError, saveHvac: s.saveProject, openProject: s.openProject, newProject: s.newProject
  })));
  const discardOk = (): boolean => !useProjectStore.getState().dirty || window.confirm('The project has unsaved changes. Continue without saving?');
  const openHvac = useCallback(async (): Promise<void> => {
    if (discardOk()) await openProject();
  }, [openProject]);
  const discipline = useFireProtectionStore((s) => s.discipline);
  const setDiscipline = useFireProtectionStore((s) => s.setDiscipline);
  const isFire = discipline === 'fire';
  const isPlumbing = discipline === 'plumbing';
  const isBim = discipline === 'bim';
  const fireName = useFireProjectStore((s) => s.project.info.name);
  const fireDirty = useFireProjectStore((s) => s.dirty);
  const saveFireProject = useFireProjectStore((s) => s.saveProject);
  const openFireProject = useFireProjectStore((s) => s.openProject);

  const plName = usePlumbingStore((s) => s.project.name);
  const plDirty = usePlumbingStore((s) => s.dirty);
  const savePlumbing = usePlumbingStore((s) => s.saveProject);
  const openPlumbingFile = usePlumbingStore((s) => s.openProject);
  const newPlumbing = usePlumbingStore((s) => s.newProject);
  const plDiscardOk = (): boolean => !usePlumbingStore.getState().dirty || window.confirm('The project has unsaved changes. Continue without saving?');
  const openPlumbing = useCallback(async (): Promise<void> => {
    if (plDiscardOk()) await openPlumbingFile();
  }, [openPlumbingFile]);
  const bimDirty = useBimStore((s) => s.dirty);
  const saveBim = useBimStore((s) => s.save);
  const openBimFile = useBimStore((s) => s.open);
  const openBim = useCallback(async (): Promise<void> => {
    const unsaved = useBimStore.getState().dirty || useProjectStore.getState().dirty || useFireProjectStore.getState().dirty || usePlumbingStore.getState().dirty;
    if (!unsaved || window.confirm('Opening a building replaces the HVAC, fire and plumbing projects. There are unsaved changes. Continue without saving?')) await openBimFile();
  }, [openBimFile]);
  const name = isPlumbing ? plName : isFire ? fireName : project.name;
  const dirty = isBim ? bimDirty : isPlumbing ? plDirty : isFire ? fireDirty : hvacDirty;
  const save = isBim ? saveBim : isPlumbing ? savePlumbing : isFire ? saveFireProject : saveHvac;
  const open = isBim ? openBim : isPlumbing ? openPlumbing : isFire ? openFireProject : openHvac;

  // Ctrl+S / Ctrl+O (Ctrl+Shift+S = save as) act on the discipline that is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        void save(e.shiftKey);
      } else if (k === 'o') {
        e.preventDefault();
        void open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, open]);

  useEffect(() => {
    document.title = `${name || 'Untitled project'}${dirty ? ' •' : ''} - MEP ${isBim ? 'BIM' : isPlumbing ? 'Plumbing' : isFire ? 'Fire Fighting' : 'HVAC'} Designer`;
  }, [isBim, isFire, isPlumbing, name, dirty]);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans selection:bg-blue-600/30 selection:text-blue-200">
      {/* Background Decorative Glows */}
      <div className="absolute top-0 right-1/4 w-96 h-96 bg-blue-500/5 rounded-full blur-[150px] pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-96 h-96 bg-teal-500/5 rounded-full blur-[150px] pointer-events-none" />

      {/* Main Header */}
      <header className="relative z-10 bg-neutral-900/60 backdrop-blur-md border-b border-neutral-850 px-8 py-4 flex flex-wrap justify-between items-center gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`bg-gradient-to-tr ${isBim ? 'from-violet-700 to-indigo-500 shadow-violet-500/10' : isPlumbing ? 'from-cyan-700 to-cyan-500 shadow-cyan-500/10' : isFire ? 'from-red-600 to-orange-500 shadow-red-500/10' : 'from-blue-600 to-teal-500 shadow-blue-500/10'} p-2 rounded-xl shadow-lg`}
          >
            {isBim ? <Boxes size={20} className="text-white" /> : isPlumbing ? <Droplets size={20} className="text-white" /> : isFire ? <Flame size={20} className="text-white" /> : <Wind size={20} className="text-white" />}
          </div>
          <div>
            <h1 className="text-base font-bold tracking-wider text-neutral-100 uppercase">
              {isBim ? 'MEP Building Model' : isPlumbing ? 'MEP Plumbing Designer' : isFire ? 'MEP Fire Fighting Designer' : 'MEP HVAC Designer'}
            </h1>
            <div className="text-xs font-semibold text-neutral-300 flex items-center gap-1" data-testid="project-title">
              <span>{name || 'Untitled project'}</span>
              {dirty && (
                <span className="text-orange-400" title="Unsaved changes" data-testid="dirty-dot">
                  •
                </span>
              )}
            </div>
            <p className="text-[10px] text-neutral-500 font-medium">
              {isBim
                ? 'One 3D model of all systems, clash test, 2D and 3D drawings'
                : isPlumbing
                ? 'Water supply, hot water, drainage, garages, sumps and inspection chambers'
                : isFire
                ? 'NFPA 13 / 14 / 20 / 22 Fire Pump Room & Water Tank Design'
                : 'Deterministic System Optimizer & Aerodynamic Static Pressure Solver'}
            </p>
          </div>
        </div>

        {/* Discipline switch */}
        <div className="flex bg-neutral-950 border border-neutral-800 rounded-xl p-1 gap-1">
          <button
            onClick={() => setDiscipline('hvac')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              discipline === 'hvac' ? 'bg-blue-600 text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Wind size={14} /> HVAC
          </button>
          <button
            onClick={() => setDiscipline('fire')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              isFire ? 'bg-gradient-to-r from-red-600 to-orange-500 text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Flame size={14} /> Fire Fighting
          </button>
          <button
            data-testid="discipline-plumbing"
            onClick={() => setDiscipline('plumbing')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              isPlumbing ? 'bg-cyan-700 text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Droplets size={14} /> Plumbing
          </button>
          <button
            data-testid="discipline-bim"
            onClick={() => setDiscipline('bim')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              isBim ? 'bg-violet-700 text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Boxes size={14} /> BIM 3D
          </button>
        </div>

        <div className="flex items-center gap-2">
          {!isFire && !isBim && (
            <button
              type="button"
              data-testid="new-project"
              onClick={() => (isPlumbing ? plDiscardOk() && newPlumbing() : discardOk() && newProject())}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-300 hover:text-blue-400 cursor-pointer"
            >
              <FilePlus size={14} /> New
            </button>
          )}
          <button
            type="button"
            data-testid="save-project"
            title="Save project (Ctrl+S, Ctrl+Shift+S = Save as)"
            onClick={() => void save()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-300 hover:text-red-400 cursor-pointer"
          >
            <Save size={14} /> Save
          </button>
          <button
            type="button"
            data-testid="open-project"
            title="Open project (Ctrl+O)"
            onClick={() => void open()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-300 hover:text-red-400 cursor-pointer"
          >
            <FolderOpen size={14} /> Open
          </button>
        </div>

        {/* Global Design Conditions */}
        {discipline === 'hvac' && (
        <div className="flex flex-wrap gap-4 text-xs">
          <div className="flex flex-col">
            <span className="text-[9px] font-bold text-neutral-500 uppercase">Project Name</span>
            <input
              type="text"
              value={project.name}
              onChange={(e) => setProject({ name: e.target.value })}
              className="bg-transparent border-b border-transparent hover:border-neutral-800 focus:border-blue-600 focus:outline-none text-neutral-200 font-semibold py-0.5"
            />
          </div>

          <div className="flex flex-col">
            <span className="text-[9px] font-bold text-neutral-500 uppercase">Design Outdoor DB</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={project.outdoorDb}
                onChange={(e) => setProject({ outdoorDb: parseFloat(e.target.value) || 0 })}
                className="bg-transparent border-b border-transparent hover:border-neutral-800 focus:border-blue-600 focus:outline-none text-neutral-200 font-mono font-bold w-12 py-0.5"
              />
              <span className="text-neutral-500">{project.units === 'imperial' ? '°F' : '°C'}</span>
            </div>
          </div>

          <div className="flex flex-col">
            <span className="text-[9px] font-bold text-neutral-500 uppercase">Design Indoor DB</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={project.indoorDb}
                onChange={(e) => setProject({ indoorDb: parseFloat(e.target.value) || 0 })}
                className="bg-transparent border-b border-transparent hover:border-neutral-800 focus:border-blue-600 focus:outline-none text-neutral-200 font-mono font-bold w-12 py-0.5"
              />
              <span className="text-neutral-500">{project.units === 'imperial' ? '°F' : '°C'}</span>
            </div>
          </div>
          <div className="flex flex-col">
            <span className="text-[9px] font-bold text-neutral-500 uppercase">Design Outdoor WB</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={project.outdoorWb ?? ''}
                placeholder="-"
                aria-label="Design outdoor wet bulb"
                onChange={(e) => setProject({ outdoorWb: e.target.value === '' ? undefined : parseFloat(e.target.value) })}
                className="bg-transparent border-b border-neutral-800 focus:border-blue-600 focus:outline-none text-neutral-200 font-mono font-bold w-12 py-0.5"
              />
              <span className="text-neutral-500">{project.units === 'imperial' ? '°F' : '°C'}</span>
            </div>
          </div>
          <div className="flex flex-col">
            <span className="text-[9px] font-bold text-neutral-500 uppercase">Design Indoor RH</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                value={project.indoorRh ?? ''}
                placeholder="50"
                aria-label="Design indoor relative humidity"
                onChange={(e) => setProject({ indoorRh: e.target.value === '' ? undefined : parseFloat(e.target.value) })}
                className="bg-transparent border-b border-neutral-800 focus:border-blue-600 focus:outline-none text-neutral-200 font-mono font-bold w-12 py-0.5"
              />
              <span className="text-neutral-500">%</span>
            </div>
          </div>
        </div>
        )}
      </header>

      {isBim ? (
        <ErrorBoundary area="BIM workspace">
          <BimWorkspace />
        </ErrorBoundary>
      ) : isPlumbing ? (
        <ErrorBoundary area="Plumbing workspace">
          <PlumbingWorkspace />
        </ErrorBoundary>
      ) : isFire ? (
        <ErrorBoundary area="Fire Fighting workspace">
          <FireWorkspace />
        </ErrorBoundary>
      ) : (
      <ErrorBoundary area="HVAC workspace">
      <main className="relative z-10 flex-1 grid grid-cols-1 2xl:grid-cols-4 gap-6 p-6">
        {/* Draw Board Workspace (Left Column - Spans 3/4) */}
        <div className="2xl:col-span-3 min-w-0 flex flex-col gap-6">
          {hvacError && (
            <div role="alert" className="text-xs rounded-xl px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">{hvacError}</div>
          )}
          <HvacProjectBar />
          <div className="flex gap-4 items-start">
            <Toolbar />
            <div className="flex-1 min-w-0 flex flex-col gap-4">
              <FloorPlanCanvas />
              {/* Short Tip banner */}
              <div className="bg-neutral-900/40 border border-neutral-850 px-4 py-3 rounded-2xl flex items-center gap-2.5 text-xs text-neutral-400">
                <Info size={16} className="text-blue-500 shrink-0" />
                <span>
                  <strong>Tip:</strong> Use the polyline draw tool to define rooms. The engine deterministically sizes thermal supply airflow, verifies fan static pressure, and selects diffusers.
                </span>
              </div>
            </div>
          </div>

          {/* Lower Workspace Tab Selector */}
          <div className="flex flex-wrap items-center gap-2 border-b border-neutral-850 pb-2">
            <button
              onClick={() => setActiveTab('rooms')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'rooms'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <LayoutList size={14} />
              Rooms
            </button>
            <button
              onClick={() => setActiveTab('optimizer')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'optimizer'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <Sparkles size={14} />
              Optimizer Studio
            </button>
            <button
              onClick={() => setActiveTab('static-pressure')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'static-pressure'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <Gauge size={14} />
              Static Pressure & Fan Curve
            </button>
            <button
              onClick={() => setActiveTab('comparison')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'comparison'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <Award size={14} />
              System Catalog Comparison
            </button>
            <button
              onClick={() => setActiveTab('schedule')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'schedule'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <Table size={14} />
              Building Load Schedule
            </button>
            <button
              onClick={() => setActiveTab('air-distribution')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'air-distribution'
                  ? 'bg-gradient-to-r from-blue-600 to-teal-500 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <FileSpreadsheet size={14} />
              Air Distribution & 9-Point Validation
            </button>
            <button
              onClick={() => setActiveTab('drawings')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'drawings'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <Ruler size={14} />
              Drawing Sheets (DXF / DWG)
            </button>
            <button
              onClick={() => setActiveTab('cost')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'cost'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-neutral-900 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <Coins size={14} />
              Cost and Prices
            </button>
          </div>

          {/* Lower Workspace Content Panels */}
          {activeTab === 'optimizer' && <OptimizerStudioPanel />}
          {activeTab === 'static-pressure' && <StaticPressurePanel />}
          {activeTab === 'comparison' && <SystemComparisonTable />}
          {activeTab === 'schedule' && <LoadSummaryPanel />}
          {activeTab === 'rooms' && <RoomsPanel />}
          {activeTab === 'drawings' && <HvacDrawingsPanel />}
          {activeTab === 'cost' && <CostPanel />}
          {activeTab === 'air-distribution' && <AirDistributionSchedulePanel />}
        </div>

        {/* Sidebar Parameters Workspace (Right Column - Spans 1/4) */}
        <div className="flex flex-col gap-6">
          <ZonePropertiesPanel />
          
          {/* Reference Guides */}
          <div className="bg-neutral-900 border border-neutral-850 p-5 rounded-2xl flex flex-col gap-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-300 uppercase tracking-wider">
              <LayoutGrid size={14} className="text-blue-500" />
              Engineering Standards
            </div>
            <div className="text-[11px] text-neutral-500 leading-relaxed flex flex-col gap-2">
              <p>
                <strong>Airflow & Ventilation:</strong> ASHRAE 62.1-2019 breathing zone ventilation ($V_{'{'}bz{'}'}$) combined with thermal sensible sensible heat ratio.
              </p>
              <p>
                <strong>Duct & Static Pressure:</strong> actual duct friction and K-factor dynamic losses along connected critical paths.
              </p>
            </div>
          </div>

          {/* Version / Info stamp */}
          <div className="mt-auto pt-4 flex flex-col items-center">
            <span className="text-[9px] text-neutral-600 uppercase tracking-wider font-semibold mb-2">Engine Info</span>
            <Versions />
          </div>
        </div>
      </main>
      </ErrorBoundary>
      )}
    </div>
  );
}

export default App;
