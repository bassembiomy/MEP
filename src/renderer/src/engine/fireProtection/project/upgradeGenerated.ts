/**
 * Project files keep the generated design (floor piping, system riser). When the generator changes shape (a version
 * bump), a file saved by an older app would carry data the drawings no longer understand. On open, every finished
 * level whose floor piping is outdated is regenerated from its inputs, and so is the system riser, which is built on
 * the floor piping. Current data is returned as the same object.
 */
import type { FireProject } from './fireProjectTypes';
import { floorFinishedHook } from '../floor/floorPiping';
import { FLOOR_PIPING_VERSION } from '../floor/floorTypes';
import { riserProjectFinishedHook } from '../riser/systemRiser';
import { SYSTEM_RISER_VERSION } from '../riser/riserTypes';

export function upgradeGeneratedData(p: FireProject): FireProject {
  let next = p;
  let floorsRebuilt = false;
  for (const l of p.levels) {
    const fp = l.generated.floorPiping as { version?: number } | null;
    if (l.typicalOf !== null || l.status !== 'finished' || !fp || fp.version === FLOOR_PIPING_VERSION) continue;
    next = floorFinishedHook(next, l.id) ?? next;
    floorsRebuilt = true;
  }
  const riser = next.generated.riser as { version?: number } | null;
  if (riser && next.status === 'finished' && !next.generated.stale && (floorsRebuilt || riser.version !== SYSTEM_RISER_VERSION)) {
    next = riserProjectFinishedHook(next) ?? next;
  }
  return next;
}
