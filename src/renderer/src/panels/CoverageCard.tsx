import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { COVERAGE_TARGET, coverageOf, unitReachFt } from '../engine/coverage';
import { coverRoom } from '../engine/coverageLayout';
import { outdoorUnitsOutside } from '../engine/hvacDrawing/components';
import { catalogOf } from '../engine/hvacDrawing/hvacData';
import { FT2_PER_M2, FT_PER_M } from '../engine/units';
import { type Zone } from '../store/projectStore';
import { useCalmProject } from '../store/calmStore';

/** How much of the floor of the room the air reaches, and a button that sets the devices out again to reach all of it. */
export const CoverageCard: React.FC<{ zone: Zone; onReach: (ft: number | undefined) => void }> = ({ zone, onReach }) => {
  const { project, zones, recordUndo, restoreZones } = useCalmProject();
  const cover = useMemo(() => coverageOf(zone, project), [zone, project]);
  if (!cover) return null;
  const metric = project.units === 'metric';
  const direct = zone.systemType === 'cassette' || zone.systemType === 'high-wall';
  const ok = cover.ratio >= COVERAGE_TARGET;
  const area = (ft2: number): string => (metric ? `${(ft2 / FT2_PER_M2).toFixed(1)} m²` : `${Math.round(ft2)} ft²`);
  const locked = zone.isDiffusersLocked || (direct ? zone.isEquipmentLocked : zone.isDuctLocked);
  const reach = unitReachFt({ systemType: zone.systemType }, catalogOf(zone)?.nominalCfm ?? Infinity);
  const len = (ft: number): number => Number((metric ? ft / FT_PER_M : ft).toFixed(1));

  const again = (): void => {
    const next = coverRoom({ ...zone, manualLayout: undefined }, project, true);
    recordUndo(zones, 'Cover the whole room');
    restoreZones(outdoorUnitsOutside(zones.map((z) => (z.id === zone.id ? next : z)), new Set([zone.id]), project));
  };

  return (
    <div className={`p-3 rounded-xl border text-[11px] flex flex-col gap-2 ${ok ? 'border-emerald-800/50 bg-emerald-950/20' : 'border-amber-700/60 bg-amber-950/20'}`}>
      <div className={`flex items-center gap-1.5 font-semibold ${ok ? 'text-emerald-300' : 'text-amber-200'}`}>
        {ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
        Air reaches {Math.round(cover.ratio * 100)}% of the floor
      </div>
      {!ok && (
        <>
          <p className="text-neutral-300">
            {cover.gaps.length} area{cover.gaps.length > 1 ? 's' : ''} without air, the largest {area(cover.gaps[0].areaFt2)}. They are shaded on the plan.
          </p>
          <button type="button" disabled={locked} onClick={again} className="bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-semibold rounded-lg py-1.5 cursor-pointer disabled:cursor-not-allowed">
            Cover the whole room
          </button>
          {locked && <p className="text-neutral-400">Unlock the parts of this room first.</p>}
          {!locked && zone.systemType === 'high-wall' && <p className="text-neutral-400">Wall units cannot reach the middle of a large room. A cassette or a ducted system can.</p>}
        </>
      )}
      {direct && (
        <label className="flex items-center justify-between gap-2 text-neutral-400">
          Air throw of the unit, {metric ? 'm' : 'ft'}
          <input
            type="number" min={0} step={0.5}
            value={zone.unitReachFt ? len(zone.unitReachFt) : ''}
            placeholder={`${len(reach)} (assumed)`}
            title="Distance to 50 fpm (0.25 m/s) from the data sheet of the unit"
            onChange={(e) => { const v = parseFloat(e.target.value); onReach(v > 0 ? (metric ? v * FT_PER_M : v) : undefined); }}
            className="w-32 bg-neutral-900 border border-neutral-800 text-neutral-200 px-2 py-1 rounded-lg"
          />
        </label>
      )}
    </div>
  );
};
