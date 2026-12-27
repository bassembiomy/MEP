/** Price of the services of a building: each discipline that has a design, with its own rates and percentages. */
import type { BimSources } from '../bim/bimLevels';
import type { BimModel } from '../bim/bimTypes';
import { type Estimate, estimateSystem } from './estimate';
import { type ServiceEstimate, estimateService } from './serviceEstimate';

export interface BuildingCost {
  parts: { id: 'hvac' | 'fire' | 'plumbing'; title: string; e: ServiceEstimate | Estimate }[];
  total: number;
  low: number;
  high: number;
  complete: boolean;
}

export function buildingCost(s: BimSources, m: BimModel, today: string): BuildingCost {
  const { project, levels } = s.hvac;
  const parts: BuildingCost['parts'] = ([
    { id: 'hvac', title: 'HVAC', e: estimateSystem(levels.flatMap((l) => l.zones), project, today, levels, m.drainPumps) },
    { id: 'fire', title: 'Fire fighting', e: estimateService(m, 'FIRE', s.fire.pricing) },
    { id: 'plumbing', title: 'Plumbing', e: estimateService(m, 'PLUMBING', s.plumbing.project.pricing) }
  ] as BuildingCost['parts']).filter((q) => q.e.lines.length > 0);
  const sum = (f: (e: ServiceEstimate) => number): number => parts.reduce((a, q) => a + f(q.e), 0);
  return { parts, total: sum((e) => e.total), low: sum((e) => e.range.low), high: sum((e) => e.range.high), complete: parts.length > 0 && parts.every((q) => q.e.complete) };
}
