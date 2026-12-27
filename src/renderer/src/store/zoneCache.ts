/** Results of single rooms for tables and labels. The rooms in the store are never changed in place, so a result holds as long as the room and the project are the same objects. */
import { calculateZoneLoad } from '../engine/loadCalc';
import type { ProjectMetadata, Zone } from './projectStore';

export function perZone<T>(work: (zone: Zone, project: ProjectMetadata) => T): (zone: Zone, project: ProjectMetadata) => T {
  const known = new WeakMap<Zone, { project: ProjectMetadata; value: T }>();
  return (zone, project) => {
    const old = known.get(zone);
    if (old && old.project === project) return old.value;
    const value = work(zone, project);
    known.set(zone, { project, value });
    return value;
  };
}
export const loadOfZone = perZone(calculateZoneLoad);
