/** State of a room's air system, for the room table and the guide. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { STANDARD_EQUIPMENT_CATALOG } from '../hvacCatalogs';
import { COVERAGE_TARGET, coverageOf } from '../coverage';
import { catalogOf, zoneLoads } from '../hvacDrawing/hvacData';
import { lacksReturn } from '../hvacEdit/returnPath';
import { isReturn } from '../hvacDrawing/tags';
import { unitsOf } from '../hvacDrawing/tags';

export type RoomStatus = { kind: 'none' | 'ok' | 'check'; text: string; /** Installed capacity over load; null when unknown. */ ratio: number | null };

export function roomStatus(z: Zone, project: ProjectMetadata): RoomStatus {
  const n = unitsOf(z).length;
  if (n === 0) return { kind: 'none', text: 'Not designed', ratio: null };
  const e = catalogOf(z);
  const need = zoneLoads(z, project).totalLoad;
  if (!e || need <= 0) return { kind: 'check', text: 'Capacity not in the catalogue', ratio: null };
  const ratio = (e.totalCapacityBtuPerHour * n) / need;
  const pct = Math.round(ratio * 100);
  if (ratio < 0.95) return { kind: 'check', text: `Too small: ${pct}% of the load`, ratio };
  if (ratio > 1.5) {
    const smaller = STANDARD_EQUIPMENT_CATALOG.some((q) => q.systemType === e.systemType && q.totalCapacityBtuPerHour < e.totalCapacityBtuPerHour);
    // nothing to gain from designing again: another system or a smaller model has to be chosen
    return { kind: 'check', text: n === 1 && !smaller ? `${pct}%: smallest unit of this type, try another system` : `Large: ${pct}% of the load`, ratio };
  }
  // floor standing units need room for their ducts beside them
  if (z.diffusers.some((d) => !isReturn(d)) && !z.ducts.some((d) => d.type !== 'return')) return { kind: 'check', text: 'Room too small for the ducts of this unit: choose a cassette, high wall or concealed unit', ratio };
  if (lacksReturn(z, project)) return { kind: 'check', text: 'No space for the return duct: the air returns through the ceiling void', ratio };
  const cover = coverageOf(z, project);
  if (cover && cover.ratio < COVERAGE_TARGET) return { kind: 'check', text: `Air reaches ${Math.round(cover.ratio * 100)}% of the floor`, ratio };
  return { kind: 'ok', text: `${pct}% of the load`, ratio };
}
