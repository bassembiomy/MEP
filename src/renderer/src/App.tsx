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
import { Award, ClipboardCheck, Coins, Fan, FileSpreadsheet, Gauge, LayoutList, Ruler, Snowflake, Sparkles, Table } from 'lucide-react';
import { ChilledWaterPanel } from './panels/ChilledWaterPanel';
import { SmokePanel } from './panels/SmokePanel';
import { ReviewPanel } from './panels/ReviewPanel';
import { BuildingTree } from './components/BuildingTree';
import { follow } from './store/buildingStore';
import { AppHeader } from './components/AppHeader';
import { DesignConditions } from './components/DesignConditions';
import { type TabItem, Tabs } from './components/Tabs';

type HvacTab = ReturnType<typeof useProjectStore.getState>['activeTab'];
const HVAC_TABS: readonly TabItem<HvacTab>[] = [
  { id: 'rooms', label: 'Rooms', icon: <LayoutList size={14} /> },
  { id: 'schedule', label: 'Load schedule', icon: <Table size={14} /> },
  { id: 'optimizer', label: 'System options', icon: <Sparkles size={14} /> },
  { id: 'comparison', label: 'Catalogue comparison', icon: <Award size={14} /> },
  { id: 'static-pressure', label: 'Static pressure', icon: <Gauge size={14} /> },
  { id: 'air-distribution', label: 'Air distribution', icon: <FileSpreadsheet size={14} /> },
  { id: 'chilled-water', label: 'Central plant', icon: <Snowflake size={14} /> },
  { id: 'smoke', label: 'Garages and stairs', icon: <Fan size={14} /> },
  { id: 'drawings', label: 'Drawings', icon: <Ruler size={14} /> },
  { id: 'review', label: 'Review and report', icon: <ClipboardCheck size={14} /> },
  { id: 'cost', label: 'Cost and prices', icon: <Coins size={14} /> }
];

function App(): React.JSX.Element {
  const { project, activeTab, setActiveTab, hvacDirty, hvacError, saveHvac, openProject, newProject } = useProjectStore(useShallow((s) => ({
    project: s.project, activeTab: s.activeTab, setActiveTab: s.setActiveTab, hvacDirty: s.dirty, hvacError: s.fileError, saveHvac: s.saveProject, openProject: s.openProject, newProject: s.newProject
  })));
  const discardOk = (): boolean => !useProjectStore.getState().dirty || window.confirm('The project has unsaved changes. Continue without saving?');
  const openHvac = useCallback(async (): Promise<void> => {
    if (discardOk()) await openProject();
  }, [openProject]);
  const discipline = useFireProtectionStore((s) => s.discipline);
  const openDiscipline = useFireProtectionStore((s) => s.setDiscipline);
  // the same floor of the building stays open
  const setDiscipline = useCallback((d: typeof discipline): void => { openDiscipline(d); follow(d); }, [openDiscipline]);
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
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col selection:bg-blue-600/40">
      <AppHeader
        discipline={discipline}
        onDiscipline={setDiscipline}
        name={name}
        dirty={dirty}
        onNew={isFire || isBim ? null : () => { if (isPlumbing) { if (plDiscardOk()) newPlumbing(); } else if (discardOk()) newProject(); }}
        onSave={() => void save()}
        onOpen={() => void open()}
      />
      {discipline === 'hvac' && <DesignConditions />}

      {isBim ? (
        <ErrorBoundary key="bim" area="BIM workspace">
          <BimWorkspace />
        </ErrorBoundary>
      ) : isPlumbing ? (
        <ErrorBoundary key="plumbing" area="Plumbing workspace">
          <PlumbingWorkspace />
        </ErrorBoundary>
      ) : isFire ? (
        <ErrorBoundary key="fire" area="Fire Fighting workspace">
          <FireWorkspace />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary key="hvac" area="HVAC workspace">
          <main className="flex-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-4 p-4">
            <div className="min-w-0 flex flex-col gap-4">
              {hvacError && <div role="alert" className="text-xs rounded-lg px-4 py-3 border border-red-800 text-red-200 bg-red-950/40">{hvacError}</div>}
              <HvacProjectBar />
              <div className="flex gap-4 items-stretch">
                <div className="flex flex-col gap-4 w-60 shrink-0"><BuildingTree at="hvac" /><Toolbar /></div>
                <div className="flex-1 min-w-0"><FloorPlanCanvas /></div>
              </div>
              <Tabs label="HVAC views" items={HVAC_TABS} active={activeTab} onPick={setActiveTab} />
              <ErrorBoundary key={activeTab} area={HVAC_TABS.find((t) => t.id === activeTab)!.label}>
                {activeTab === 'optimizer' && <OptimizerStudioPanel />}
                {activeTab === 'static-pressure' && <StaticPressurePanel />}
                {activeTab === 'comparison' && <SystemComparisonTable />}
                {activeTab === 'schedule' && <LoadSummaryPanel />}
                {activeTab === 'rooms' && <RoomsPanel />}
                {activeTab === 'drawings' && <HvacDrawingsPanel />}
                {activeTab === 'cost' && <CostPanel />}
                {activeTab === 'chilled-water' && <ChilledWaterPanel />}
                {activeTab === 'smoke' && <SmokePanel />}
                {activeTab === 'review' && <ReviewPanel />}
                {activeTab === 'air-distribution' && <AirDistributionSchedulePanel />}
              </ErrorBoundary>
            </div>

            <aside aria-label="Selected room" className="min-w-0 flex flex-col gap-4 xl:sticky xl:top-17 xl:self-start xl:max-h-[calc(100vh-5.25rem)] xl:overflow-y-auto">
              <ZonePropertiesPanel />
              <details className="text-xs text-neutral-400 px-1">
                <summary className="cursor-pointer hover:text-neutral-200">Standards and version</summary>
                <div className="flex flex-col gap-2 pt-2">
                  <p>Airflow and ventilation: ASHRAE 62.1-2019 breathing zone ventilation with the sensible heat ratio of the room.</p>
                  <p>Duct and static pressure: friction of the real ducts and dynamic losses of the fittings along the critical path.</p>
                  <Versions />
                </div>
              </details>
            </aside>
          </main>
        </ErrorBoundary>
      )}
    </div>
  );
}

export default App;
