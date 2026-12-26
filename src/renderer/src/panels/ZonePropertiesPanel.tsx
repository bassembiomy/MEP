import React, { useState } from 'react';
import { Zone, DuctSegment } from '../store/projectStore';
import { useCalmProject } from '../store/calmStore';
import { ASHRAE_SPACE_TYPES } from '../engine/knowledgeBase';
import { calculateZoneLoad, DEFAULT_SHGC, SIDES, zoneLoadInIp } from '../engine/loadCalc';
import { BTUH_PER_W, CFM_PER_LPS, flowUnit } from '../engine/units';
import { placeDiffusers } from '../engine/diffuserPlacer';
import { routeDucts } from '../engine/ductRouter';
import { keepLayout, ownership, reroute } from '../engine/hvacEdit/moveParts';
import { coverRoom } from '../engine/coverageLayout';
import { flowText, FLOW_UNITS, fromBtuh, fromCfm, heatInText, HEAT_UNITS, toBtuh, toCfm, type FlowUnitId, type HeatUnitId } from '../engine/airUnits';
import { UnitConverter } from './UnitConverter';
import { CoverageCard } from './CoverageCard';
import { designAirDistributionForZone } from '../engine/zoneAirDistribution';
import { outdoorUnitsOutside } from '../engine/hvacDrawing/components';
import { calculateOptimalOutdoorUnitPos, calculateOptimalIndoorUnitPos } from '../engine/geometry';
import { getCatalogSizingForZone } from '../engine/systemDesigner';
import { STANDARD_DUCT_TYPES } from '../engine/hvacCatalogs';
import {
  DEFAULT_SPACE_NC_TARGETS,
  calculateAllowableAcousticVelocity,
  verifyDuctSectionAcoustics
} from '../engine/acousticDuctEngine';
import {
  Settings,
  BarChart4,
  Thermometer,
  Lock,
  Unlock,
  Shield,
  Volume2,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { DuctLocationCategory } from '../engine/types';

const tidy = (v: number): number => Number(v.toFixed(v < 100 ? 2 : 0));
function UnitPick<T extends string>({ label, value, units, onPick }: { label: string; value: T; units: readonly { id: T; label: string }[]; onPick: (id: T) => void }): React.ReactElement {
  return (
    <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value as T)} className="bg-neutral-900 border border-neutral-800 text-neutral-300 text-[10px] rounded px-1 py-0.5">
      {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
    </select>
  );
}

export const ZonePropertiesPanel: React.FC = () => {
  const [flowIn, setFlowIn] = useState<FlowUnitId | null>(null);
  const [heatIn, setHeatIn] = useState<HeatUnitId | null>(null);
  const { selectedZoneId, zones, updateZone, recordUndo, project, dxfEntities, loadedCatalogs } = useCalmProject();

  const selectedZone = zones.find((z) => z.id === selectedZoneId);

  if (!selectedZone) {
    return (
      <div className="flex flex-col items-center justify-center bg-neutral-900 border border-neutral-800 p-8 rounded-2xl w-full text-center backdrop-blur-md">
        <Settings size={28} className="text-neutral-600 animate-pulse" />
        <p className="text-sm font-medium text-neutral-400 mt-3">No Zone Selected</p>
        <p className="text-xs text-neutral-600 mt-1 max-w-[200px]">
          Select or draw a zone to edit mechanical parameters, component locks, and view live calculations.
        </p>
        <div className="w-full mt-4 text-left">
          <UnitConverter metric={project.units === 'metric'} />
        </div>
      </div>
    );
  }

  const isImperial = project.units === 'imperial';
  const loadResult = calculateZoneLoad(selectedZone, project);
  const ipLoad = zoneLoadInIp(loadResult, project.units);
  const flowLabel = flowUnit(project.units);
  const flowUnitIn = flowIn ?? (isImperial ? 'cfm' : 'lps');
  const heatUnitIn = heatIn ?? (isImperial ? 'btuh' : 'w');

  const isDucted =
    selectedZone.systemType === 'concealed' ||
    selectedZone.systemType === 'packaged' ||
    selectedZone.systemType === 'ahu' ||
    selectedZone.systemType === 'vrf';

  const defaultSpaceTarget = DEFAULT_SPACE_NC_TARGETS[selectedZone.spaceTypeId] || {
    nc: 32,
    name: 'General Space',
    sensitivity: 'standard'
  };
  const currentTargetNc = selectedZone.targetNc ?? defaultSpaceTarget.nc;
  const currentLocCategory: DuctLocationCategory =
    selectedZone.ductLocationCategory || 'above-suspended-ceiling';
  const isEnhanced = selectedZone.enhancedAcousticPerformance || false;

  // Compute live acoustic verification summary across zone ducts
  const ductVerifications = selectedZone.ducts.map((d) =>
    d.acousticVerification ||
    verifyDuctSectionAcoustics(d, {
      zoneName: selectedZone.name,
      targetNc: currentTargetNc,
      locationCategory: currentLocCategory,
      enhancedPerformance: isEnhanced
    })
  );

  const hasAcousticFailure = ductVerifications.some((v) => v.complianceStatus === 'REQUIRES REDESIGN');
  const maxActualVelocity = ductVerifications.length > 0
    ? Math.max(...ductVerifications.map((v) => v.actualVelocityFpm))
    : 0;
  const mainAllowableVelocity = calculateAllowableAcousticVelocity(
    currentLocCategory,
    currentTargetNc,
    'rectangular',
    'trunk',
    isEnhanced
  );

  // the same route as after moving a part by hand
  const squared = (z: Zone): DuctSegment[] => (z.isDuctLocked ? z.ducts : reroute(z, project, ownership(z, project), [0]).ducts);

  /** The designed room with its air reaching the whole floor and its outdoor units outside the building. */
  const finished = (z: Zone): Zone => {
    const done = coverRoom(z, project, true);
    return outdoorUnitsOutside(zones.map((q) => (q.id === z.id ? done : q)), new Set([z.id]), project).find((q) => q.id === z.id)!;
  };

  const handleOptimizePlacement = () => {
    const optOdu = calculateOptimalOutdoorUnitPos(selectedZone.points, zones, dxfEntities);

    const sizing = getCatalogSizingForZone(
      selectedZone.systemType,
      ipLoad.totalLoad,
      ipLoad.supplyCfm,
      loadedCatalogs
    );

    const optIu = selectedZone.systemType === 'cassette'
      ? undefined
      : calculateOptimalIndoorUnitPos(selectedZone.points, optOdu);
    const spacing = 10;

    let diffusers: any[] = [];
    if (selectedZone.systemType === 'high-wall') {
      diffusers = [];
    } else if (selectedZone.systemType === 'cassette') {
      diffusers = !selectedZone.isDiffusersLocked
        ? placeDiffusers(
            selectedZone.points,
            ipLoad.supplyCfm,
            true,
            spacing,
            project.scale,
            dxfEntities,
            'cassette',
            ipLoad.totalLoad,
            sizing.qty,
            sizing.model,
            currentTargetNc
          )
        : selectedZone.diffusers;
    } else if (isDucted && !selectedZone.isDiffusersLocked) {
      diffusers = placeDiffusers(
        selectedZone.points,
        ipLoad.supplyCfm,
        true,
        spacing,
        project.scale,
        dxfEntities,
        selectedZone.systemType || 'concealed',
        ipLoad.totalLoad,
        sizing.qty,
        sizing.model,
        currentTargetNc
      );
    } else {
      diffusers = selectedZone.diffusers;
    }

    let finalDucts: DuctSegment[] = [];
    if (isDucted && optIu && !selectedZone.isDuctLocked) {
      const routed = routeDucts(
        selectedZone.points,
        diffusers,
        project.units,
        selectedZone.id,
        optIu,
        selectedZone.systemType || 'concealed',
        optOdu,
        {
          targetNc: currentTargetNc,
          locationCategory: currentLocCategory,
          enhancedPerformance: isEnhanced,
          zoneName: selectedZone.name
        }
      );
      finalDucts = routed.ducts;
    } else {
      finalDucts = isDucted ? selectedZone.ducts : [];
    }

    recordUndo(zones, 'Auto-layout');
    updateZone(selectedZone.id, finished({
      ...selectedZone,
      manualLayout: undefined,
      unitPos: optIu,
      unitPositions: undefined,
      outdoorUnitPos: optOdu,
      outdoorUnitPositions: undefined,
      diffusers,
      ducts: squared({ ...selectedZone, unitPos: optIu, unitPositions: undefined, diffusers, ducts: finalDucts }),
      catalogQty: sizing.qty,
      catalogModel: sizing.model,
      catalogEsp: sizing.esp,
      targetNc: currentTargetNc,
      ductLocationCategory: currentLocCategory
    }));
  };

  const handleUpdate = (field: keyof Zone, value: any) => {
    // a name or a lock changes nothing in the design
    if (field === 'name' || field === 'isEquipmentLocked' || field === 'isDuctLocked' || field === 'isDiffusersLocked') return updateZone(selectedZone.id, { [field]: value });
    let updatedZone: Zone = {
      ...selectedZone,
      [field]: value
    };

    // If changing space type, auto-update target NC to default for that room function
    if (field === 'spaceTypeId') {
      const spaceDefaults = DEFAULT_SPACE_NC_TARGETS[value as string];
      if (spaceDefaults) {
        updatedZone.targetNc = spaceDefaults.nc;
        updatedZone.maxSpaceNcLimit = spaceDefaults.nc;
      }
    }

    const zoneTargetNc = updatedZone.targetNc ?? (DEFAULT_SPACE_NC_TARGETS[updatedZone.spaceTypeId]?.nc || 32);
    const zoneLocCategory: DuctLocationCategory = updatedZone.ductLocationCategory || 'above-suspended-ceiling';
    const zoneEnhanced = updatedZone.enhancedAcousticPerformance || false;

    const newLoads = zoneLoadInIp(calculateZoneLoad(updatedZone, project), project.units);
    const sizing = getCatalogSizingForZone(
      updatedZone.systemType,
      newLoads.totalLoad,
      newLoads.supplyCfm,
      loadedCatalogs
    );

    // parts placed by hand stay where they are; rooms designed with several units are designed again as a whole
    if (field !== 'systemType' && updatedZone.diffusers.length > 0) {
      if (updatedZone.manualLayout) {
        const before = zoneLoadInIp(calculateZoneLoad(selectedZone, project), project.units).supplyCfm;
        const fixed = updatedZone.isDuctLocked || updatedZone.isDiffusersLocked;
        return updateZone(selectedZone.id, fixed ? updatedZone : keepLayout(updatedZone, project, before, newLoads.supplyCfm));
      }
      if (updatedZone.unitPositions?.length && updatedZone.ducts.length > 0) {
        if (updatedZone.isEquipmentLocked || updatedZone.isDuctLocked || updatedZone.isDiffusersLocked) return updateZone(selectedZone.id, updatedZone);
        const next = coverRoom({ ...updatedZone, ...designAirDistributionForZone(updatedZone, project).payload }, project);
        return updateZone(selectedZone.id, outdoorUnitsOutside(zones.map((z) => (z.id === next.id ? next : z)), new Set([next.id]), project).find((z) => z.id === next.id)!);
      }
    }

    const isSystemDucted =
      updatedZone.systemType === 'concealed' ||
      updatedZone.systemType === 'packaged' ||
      updatedZone.systemType === 'ahu' ||
      updatedZone.systemType === 'vrf';

    let finalOutdoorUnitPos = updatedZone.outdoorUnitPos;
    if (!finalOutdoorUnitPos) {
      finalOutdoorUnitPos = calculateOptimalOutdoorUnitPos(selectedZone.points, zones, dxfEntities);
    }

    const spacing = 10;
    let diffusers: any[] = [];
    if (updatedZone.systemType === 'high-wall') {
      diffusers = [];
    } else if (updatedZone.systemType === 'cassette') {
      diffusers = !updatedZone.isDiffusersLocked
        ? placeDiffusers(
            selectedZone.points,
            newLoads.supplyCfm,
            true,
            spacing,
            project.scale,
            dxfEntities,
            'cassette',
            newLoads.totalLoad,
            sizing.qty,
            sizing.model,
            zoneTargetNc
          )
        : updatedZone.diffusers;
    } else if (isSystemDucted && !updatedZone.isDiffusersLocked) {
      diffusers = placeDiffusers(
        selectedZone.points,
        newLoads.supplyCfm,
        true,
        spacing,
        project.scale,
        dxfEntities,
        updatedZone.systemType || 'concealed',
        newLoads.totalLoad,
        sizing.qty,
        sizing.model,
        zoneTargetNc
      );
    } else {
      diffusers = updatedZone.diffusers;
    }

    let finalDucts: DuctSegment[] = [];
    let finalUnitPos = updatedZone.unitPos;

    if (isSystemDucted) {
      if (!finalUnitPos) {
        finalUnitPos = calculateOptimalIndoorUnitPos(selectedZone.points, finalOutdoorUnitPos);
      }
      if (!updatedZone.isDuctLocked) {
        const routed = routeDucts(
          selectedZone.points,
          diffusers,
          project.units,
          selectedZone.id,
          finalUnitPos,
          updatedZone.systemType || 'concealed',
          finalOutdoorUnitPos,
          {
            targetNc: zoneTargetNc,
            locationCategory: zoneLocCategory,
            enhancedPerformance: zoneEnhanced,
            zoneName: updatedZone.name
          }
        );
        finalDucts = routed.ducts;
        finalUnitPos = routed.unitPos;
      } else {
        finalDucts = updatedZone.ducts;
      }
    } else if (updatedZone.systemType === 'high-wall') {
      finalDucts = [];
      finalUnitPos = calculateOptimalIndoorUnitPos(selectedZone.points, finalOutdoorUnitPos);
    } else {
      finalDucts = [];
      finalUnitPos = undefined;
    }

    updateZone(selectedZone.id, finished({
      ...updatedZone,
      manualLayout: undefined,
      diffusers,
      ducts: squared({ ...updatedZone, unitPos: finalUnitPos, unitPositions: undefined, diffusers, ducts: finalDucts }),
      unitPos: finalUnitPos,
      unitPositions: undefined,
      outdoorUnitPos: finalOutdoorUnitPos,
      outdoorUnitPositions: undefined,
      catalogQty: sizing.qty,
      catalogModel: sizing.model,
      catalogEsp: sizing.esp
    }));
  };

  return (
    <div className="flex flex-col gap-5 bg-neutral-900 border border-neutral-800 p-5 rounded-2xl w-full max-h-[85vh] overflow-y-auto backdrop-blur-md shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-neutral-800 pb-3">
        <div className="flex items-center gap-2">
          <Settings size={18} className="text-blue-500" />
          <h2 className="text-sm font-bold text-neutral-200 uppercase tracking-wider">Zone Parameters</h2>
        </div>
        <button
          onClick={handleOptimizePlacement}
          title="Optimize placement of ODU, indoor units, and ducts"
          className="bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 border border-blue-500/20 px-2 py-1 rounded-lg text-[9px] font-bold uppercase transition-all cursor-pointer"
        >
          Auto-Layout
        </button>
      </div>

      <CoverageCard zone={selectedZone} onReach={(ft) => handleUpdate('unitReachFt', ft)} />

      {/* Field: Zone Name */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Zone Name</label>
        <input
          type="text"
          value={selectedZone.name}
          onChange={(e) => handleUpdate('name', e.target.value)}
          className="bg-neutral-950 border border-neutral-800 text-neutral-200 text-xs px-3 py-2 rounded-xl focus:border-blue-600 focus:outline-none transition-colors"
        />
      </div>

      {/* Field: Space Type */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Space Type (ASHRAE 62.1)</label>
        <select
          value={selectedZone.spaceTypeId}
          onChange={(e) => handleUpdate('spaceTypeId', e.target.value)}
          className="bg-neutral-950 border border-neutral-800 text-neutral-200 text-xs px-3 py-2 rounded-xl focus:border-blue-600 focus:outline-none transition-colors"
        >
          {ASHRAE_SPACE_TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>

      {/* Acoustic Criteria & Duct Location Section */}
      <div className="bg-neutral-950 border border-neutral-850 p-3.5 rounded-xl flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
            <Volume2 size={13} className="text-purple-400" />
            Acoustic & Noise Criteria
          </span>
          <span className="text-[9px] font-mono px-2 py-0.5 rounded bg-purple-950/40 border border-purple-800/40 text-purple-300 font-bold">
            Target NC {currentTargetNc}
          </span>
        </div>

        {/* Duct Location Category */}
        <div className="flex flex-col gap-1">
          <label className="text-[9px] text-neutral-500 font-medium">Duct Location Relative to Space</label>
          <select
            value={currentLocCategory}
            onChange={(e) => handleUpdate('ductLocationCategory', e.target.value as DuctLocationCategory)}
            className="bg-neutral-900 border border-neutral-800 text-neutral-300 text-xs px-2.5 py-1.5 rounded-lg focus:border-purple-500 focus:outline-none"
          >
            <option value="above-suspended-ceiling">Above Suspended Acoustic Ceiling</option>
            <option value="in-shaft-solid-ceiling">In Shaft / Above Solid Ceiling</option>
            <option value="within-occupied-space">Within Occupied Space (Exposed)</option>
          </select>
        </div>

        {/* NC Target Input & Presets */}
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between items-center text-[9px] text-neutral-500">
            <span>Design Room NC Target</span>
            <span className="font-mono text-neutral-400">Limit: {mainAllowableVelocity} FPM (Main)</span>
          </div>
          <div className="flex gap-1.5 items-center">
            <input
              type="number"
              min="20"
              max="55"
              step="1"
              value={currentTargetNc}
              onChange={(e) => handleUpdate('targetNc', parseInt(e.target.value) || 32)}
              className="w-16 bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1 rounded-lg font-mono text-center"
            />
            <div className="grid grid-cols-4 gap-1 flex-1 text-[9px]">
              {[25, 28, 32, 35].map((ncVal) => (
                <button
                  key={ncVal}
                  type="button"
                  onClick={() => handleUpdate('targetNc', ncVal)}
                  className={`py-1 rounded border text-center transition-all ${
                    currentTargetNc === ncVal
                      ? 'bg-purple-600/30 border-purple-500/60 text-purple-200 font-bold'
                      : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:bg-neutral-850'
                  }`}
                >
                  NC{ncVal}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Enhanced Acoustic Sensitivity Toggle */}
        <label className="flex items-center justify-between text-[10px] text-neutral-400 cursor-pointer pt-1 border-t border-neutral-850">
          <span>Enhanced Acoustic Performance (-3 NC Margin)</span>
          <input
            type="checkbox"
            checked={isEnhanced}
            onChange={(e) => handleUpdate('enhancedAcousticPerformance', e.target.checked)}
            className="rounded border-neutral-800 bg-neutral-900 text-purple-600 focus:ring-0 cursor-pointer"
          />
        </label>

        {/* Live Acoustic Compliance Status Badge */}
        {isDucted && selectedZone.ducts.length > 0 && (
          <div
            className={`p-2.5 rounded-lg border flex items-center justify-between text-[10px] ${
              !hasAcousticFailure
                ? 'bg-emerald-950/30 border-emerald-800/40 text-emerald-300'
                : 'bg-red-950/40 border-red-800/60 text-red-300'
            }`}
          >
            <div className="flex items-center gap-1.5">
              {!hasAcousticFailure ? (
                <CheckCircle2 size={13} className="text-emerald-400" />
              ) : (
                <AlertTriangle size={13} className="text-red-400" />
              )}
              <span className="font-bold">
                {!hasAcousticFailure ? 'PASS (Acoustically Compliant)' : 'REQUIRES REDESIGN'}
              </span>
            </div>
            <span className="font-mono text-[9px] opacity-80">
              Max {maxActualVelocity} FPM
            </span>
          </div>
        )}
      </div>

      {/* Field: HVAC System Type */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">HVAC Architecture</label>
        <select
          value={selectedZone.systemType || 'concealed'}
          onChange={(e) => handleUpdate('systemType', e.target.value)}
          className="bg-neutral-950 border border-neutral-800 text-blue-400 font-semibold text-xs px-3 py-2 rounded-xl focus:border-blue-600 focus:outline-none transition-colors"
        >
          <option value="concealed">Concealed Ducted Split (Ducted)</option>
          <option value="high-wall">High Wall DX Split (Unducted Direct)</option>
          <option value="cassette">Cassette 4-Way Split (Unducted Direct)</option>
          <option value="packaged">Packaged Rooftop Unit (Ducted RTU)</option>
          <option value="vrf">VRF System (Multi-Zone)</option>
          <option value="ahu">Central AHU / Chilled Water</option>
        </select>

        {/* System Capability Tag */}
        <div className="text-[9px] px-2.5 py-1 rounded bg-neutral-950/60 border border-neutral-850 text-neutral-400 flex items-center gap-1 mt-0.5">
          <Shield size={10} className="text-blue-500" />
          <span>{isDucted ? 'Ductwork & External ESP Supported' : 'Direct Air Distribution (No Ducts)'}</span>
        </div>
      </div>

      {/* Duct Material Selector (for ducted systems) */}
      {isDucted && (
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Duct Material & Shape</label>
          <select
            value={selectedZone.ductTypeId || 'duct-rect-galv'}
            onChange={(e) => handleUpdate('ductTypeId', e.target.value)}
            className="bg-neutral-950 border border-neutral-800 text-neutral-300 text-xs px-3 py-1.5 rounded-xl focus:border-blue-600 focus:outline-none"
          >
            {STANDARD_DUCT_TYPES.map((dt) => (
              <option key={dt.id} value={dt.id}>
                {dt.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Component Lock Controls */}
      <div className="bg-neutral-950 border border-neutral-850 p-3 rounded-xl flex flex-col gap-2">
        <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-500">Design Locks (Hard Constraints)</span>
        <div className="grid grid-cols-3 gap-2 text-[10px]">
          <button
            onClick={() => handleUpdate('isEquipmentLocked', !selectedZone.isEquipmentLocked)}
            className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border transition-all ${
              selectedZone.isEquipmentLocked
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300 font-bold'
                : 'bg-neutral-900 border-neutral-800 text-neutral-500'
            }`}
          >
            {selectedZone.isEquipmentLocked ? <Lock size={10} /> : <Unlock size={10} />}
            Equip
          </button>
          <button
            onClick={() => handleUpdate('isDuctLocked', !selectedZone.isDuctLocked)}
            className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border transition-all ${
              selectedZone.isDuctLocked
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300 font-bold'
                : 'bg-neutral-900 border-neutral-800 text-neutral-500'
            }`}
          >
            {selectedZone.isDuctLocked ? <Lock size={10} /> : <Unlock size={10} />}
            Ducts
          </button>
          <button
            onClick={() => handleUpdate('isDiffusersLocked', !selectedZone.isDiffusersLocked)}
            className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border transition-all ${
              selectedZone.isDiffusersLocked
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300 font-bold'
                : 'bg-neutral-900 border-neutral-800 text-neutral-500'
            }`}
          >
            {selectedZone.isDiffusersLocked ? <Lock size={10} /> : <Unlock size={10} />}
            Diffusers
          </button>
        </div>
      </div>

      {/* Dimensions & Height */}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
            Height ({isImperial ? 'ft' : 'm'})
          </label>
          <input
            type="number"
            step="0.5"
            value={selectedZone.ceilingHeight}
            onChange={(e) => handleUpdate('ceilingHeight', parseFloat(e.target.value) || 0)}
            className="bg-neutral-950 border border-neutral-800 text-neutral-200 text-xs px-3 py-2 rounded-xl focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Occupants</label>
          <input
            type="number"
            value={selectedZone.occupants || ''}
            placeholder={`${loadResult.occupants} (Auto)`}
            onChange={(e) => handleUpdate('occupants', parseInt(e.target.value) || 0)}
            className="bg-neutral-950 border border-neutral-800 text-neutral-200 text-xs px-3 py-2 rounded-xl focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Envelope */}
      <div className="flex flex-col gap-2.5 bg-neutral-950 border border-neutral-800 p-3 rounded-xl">
        <span className="text-neutral-400 text-[10px] font-bold uppercase tracking-wider">Outside walls (north is up)</span>
        <div className="grid grid-cols-4 gap-1.5">
          {SIDES.map((side) => {
            const on = selectedZone.exteriorSides?.includes(side) ?? false;
            return (
              <button
                key={side}
                aria-pressed={on}
                onClick={() => {
                  const now = selectedZone.exteriorSides ?? [];
                  handleUpdate('exteriorSides', on ? now.filter((q) => q !== side) : [...now, side]);
                }}
                className={`py-1.5 rounded-lg border text-[10px] font-semibold capitalize ${
                  on ? 'bg-blue-600/20 border-blue-500/50 text-blue-300' : 'bg-neutral-900 border-neutral-800 text-neutral-400'
                }`}
              >
                {side}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
            Glass, % of wall
            <input
              type="number" min={0} max={95} step={5}
              value={selectedZone.glazingRatio === undefined ? '' : Math.round(selectedZone.glazingRatio * 100)}
              placeholder="Not entered"
              onChange={(e) => handleUpdate('glazingRatio', e.target.value === '' ? undefined : Math.min(95, Math.max(0, parseFloat(e.target.value) || 0)) / 100)}
              className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1.5 rounded-lg"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
            Glass SHGC
            <input
              type="number" min={0.05} max={0.9} step={0.05}
              value={selectedZone.glassShgc ?? ''}
              placeholder={`${DEFAULT_SHGC} (default)`}
              onChange={(e) => handleUpdate('glassShgc', parseFloat(e.target.value) || undefined)}
              className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1.5 rounded-lg"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
            Infiltration, air changes/h
            <input
              type="number" min={0} step={0.1}
              value={selectedZone.infiltrationAch ?? ''}
              placeholder="0"
              onChange={(e) => handleUpdate('infiltrationAch', parseFloat(e.target.value) || undefined)}
              className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1.5 rounded-lg"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
            Above the ceiling
            <select
              value={selectedZone.roofExposed === undefined ? '' : selectedZone.roofExposed ? 'roof' : 'floor'}
              onChange={(e) => handleUpdate('roofExposed', e.target.value === '' ? undefined : e.target.value === 'roof')}
              className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2 py-1.5 rounded-lg"
            >
              <option value="">Not entered</option>
              <option value="roof">Exposed roof</option>
              <option value="floor">Conditioned floor</option>
            </select>
          </label>
          {selectedZone.spaceTypeId.startsWith('toilet') && (
            <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
              WCs and urinals
              <input
                type="number" min={1}
                value={selectedZone.exhaustFixtures ?? 1}
                onChange={(e) => handleUpdate('exhaustFixtures', Math.max(1, parseInt(e.target.value) || 1))}
                className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1.5 rounded-lg"
              />
            </label>
          )}
        </div>
      </div>

      {/* Manual Overrides */}
      <div className="flex flex-col gap-2.5 bg-neutral-950 border border-neutral-850 p-3 rounded-xl">
        <div className="flex items-center gap-1.5 text-neutral-400 text-[10px] font-bold uppercase tracking-wider">
          <Thermometer size={12} className="text-amber-500" />
          Load & Flow Overrides
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[9px] text-neutral-500 flex items-center justify-between">
            Manual airflow
            <UnitPick label="Airflow unit" value={flowUnitIn} units={FLOW_UNITS} onPick={setFlowIn} />
          </label>
          <input
            type="number"
            aria-label="Manual airflow"
            key={`flow-${flowUnitIn}`}
            value={selectedZone.manualCfmOverride ? tidy(fromCfm(selectedZone.manualCfmOverride * (isImperial ? 1 : CFM_PER_LPS), flowUnitIn)) : ''}
            placeholder={`${tidy(fromCfm(ipLoad.supplyCfm, flowUnitIn))} (Calculated)`}
            onChange={(e) => handleUpdate('manualCfmOverride', parseFloat(e.target.value) ? toCfm(parseFloat(e.target.value), flowUnitIn) / (isImperial ? 1 : CFM_PER_LPS) : undefined)}
            className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1.5 rounded-lg"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[9px] text-neutral-500 flex items-center justify-between">
            Manual load
            <UnitPick label="Load unit" value={heatUnitIn} units={HEAT_UNITS} onPick={setHeatIn} />
          </label>
          <input
            type="number"
            aria-label="Manual load"
            step="any"
            key={`heat-${heatUnitIn}`}
            value={selectedZone.manualCoolingOverride ? tidy(fromBtuh(selectedZone.manualCoolingOverride * (isImperial ? 1 : BTUH_PER_W), heatUnitIn)) : ''}
            placeholder={`${tidy(fromBtuh(ipLoad.totalLoad, heatUnitIn))} (Calculated)`}
            onChange={(e) => handleUpdate('manualCoolingOverride', parseFloat(e.target.value) ? toBtuh(parseFloat(e.target.value), heatUnitIn) / (isImperial ? 1 : BTUH_PER_W) : undefined)}
            className="bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2.5 py-1.5 rounded-lg"
          />
        </div>
      </div>

      <hr className="border-neutral-800" />

      {/* Live Calculations Summary */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between text-neutral-400 text-[10px] font-bold uppercase tracking-wider">
          <span className="flex items-center gap-1.5">
            <BarChart4 size={14} className="text-blue-500" />
            Live Space Sizing
          </span>
          <span className="text-amber-400 font-mono font-bold">{loadResult.totalTons} TR</span>
        </div>

        <div className="bg-neutral-950 p-3 rounded-xl border border-neutral-850 flex flex-col gap-2 text-xs">
          <div className="flex justify-between">
            <span className="text-neutral-500">Sensible Heat Ratio (SHR):</span>
            <span className="font-semibold text-neutral-300 font-mono">{loadResult.sensibleHeatRatio}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">Solar gain:</span>
            <span className="font-semibold text-neutral-300 font-mono">{loadResult.solarLoad.toLocaleString()} {isImperial ? 'Btu/h' : 'W'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">Thermal Supply Flow:</span>
            <span className="font-semibold text-neutral-300 font-mono">{loadResult.thermalCfm} {flowLabel}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">ASHRAE 62.1 Fresh Air:</span>
            <span className="font-semibold text-teal-400 font-mono">{loadResult.vozCfm} {flowLabel}</span>
          </div>
          <div className="flex justify-between border-t border-neutral-800 pt-1.5 font-bold">
            <span className="text-neutral-400">Total Design Flow:</span>
            <span className="text-emerald-400 font-mono">{loadResult.supplyCfm} {flowLabel}</span>
          </div>
        </div>
        <div className="bg-neutral-950 p-3 rounded-xl border border-neutral-850 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          <span className="text-neutral-500">Design airflow</span>
          <span className="text-right font-mono text-neutral-300">{FLOW_UNITS.map((u) => flowText(ipLoad.supplyCfm, u.id)).join(' = ')}</span>
          <span className="text-neutral-500">Cooling load</span>
          <span className="text-right font-mono text-neutral-300">{(['btuh', 'kw', 'tr'] as const).map((id) => heatInText(ipLoad.totalLoad, id)).join(' = ')}</span>
        </div>
        <UnitConverter metric={!isImperial} room={{ cfm: ipLoad.supplyCfm, btuh: ipLoad.totalLoad, shr: loadResult.sensibleHeatRatio }} />
        {loadResult.assumptions.length > 0 && (
          <div className="border border-amber-500/30 bg-amber-500/5 rounded-xl p-3 text-[11px] text-amber-200">
            <p className="font-semibold">Assumed until you enter it</p>
            <ul className="list-disc pl-4 mt-1 flex flex-col gap-0.5">
              {loadResult.assumptions.map((t) => <li key={t}>{t}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
};
