import { EquipmentServiceZone, DesignControlMode } from '../zoning/zonePartitioner';
import { CoordinatedAirTerminal } from '../terminals/terminalPlacer';

export interface SteppedDuctSection {
  id: string;
  unitId: string;
  designControlMode: DesignControlMode;
  systemType: 'supply' | 'return' | 'outdoor-air';
  role: 'main-trunk' | 'branch' | 'runout';
  startPoint: { x: number; y: number };
  endPoint: { x: number; y: number };
  airflowCfm: number;
  shape: 'rectangular' | 'round';
  widthIn: number;
  heightIn: number;
  diameterIn?: number;
  velocityFpm: number;
  allowableVelocityFpm: number;
  frictionLossPer100Ft: number;
  fittingLossInWg: number;
  totalSectionLossInWg: number;
  ncRating: number;
  connectedDiffuserCount: number;
  connectedDiffusers: string[];
  parentDuctId?: string;
  childDuctIds: string[];
}

export function routeSteppedSupplyDucts(
  zone: EquipmentServiceZone,
  supplyTerminals: CoordinatedAirTerminal[]
): SteppedDuctSection[] {
  if (supplyTerminals.length === 0) return [];

  const eqPos = zone.equipmentPosition;
  const ducts: SteppedDuctSection[] = [];

  // Group terminals by X column coordinate
  // Collect unique column X values and sort them by proximity to equipment discharge collar
  const colMap = new Map<number, CoordinatedAirTerminal[]>();
  for (const term of supplyTerminals) {
    const colX = Math.round(term.position.x * 10) / 10;
    const list = colMap.get(colX) || [];
    list.push(term);
    colMap.set(colX, list);
  }

  // The main duct leaves the unit to each side that has terminals and never doubles back
  const cfmOf = (list: CoordinatedAirTerminal[]): number => list.reduce((sum, t) => sum + t.cfm, 0);
  const cols = Array.from(colMap.keys()).sort((a, b) => Math.abs(a - eqPos.x) - Math.abs(b - eqPos.x));
  const right = cols.filter((c) => c >= eqPos.x);
  const left = cols.filter((c) => c < eqPos.x);
  const at = (v: number): number => parseFloat(v.toFixed(2));
  let sectionIndex = 1;
  const section = (role: SteppedDuctSection['role'], from: { x: number; y: number }, to: { x: number; y: number }, cfm: number, fed: CoordinatedAirTerminal[], parentDuctId?: string): string => {
    const id = `DS-${zone.unitTag}-${sectionIndex++}`;
    const runout = role === 'runout' && !!parentDuctId;
    ducts.push({
      id,
      unitId: zone.id,
      designControlMode: 'ai',
      systemType: 'supply',
      role,
      startPoint: { x: at(from.x), y: at(from.y) },
      endPoint: { x: at(to.x), y: at(to.y) },
      airflowCfm: cfm,
      shape: 'rectangular',
      // starting sizes: sizeDuctNetwork sets the final ones
      widthIn: runout ? 10 : cfm >= 1000 ? 24 : cfm >= 600 ? 18 : 14,
      heightIn: runout ? 8 : 10,
      velocityFpm: runout ? 750 : 950,
      allowableVelocityFpm: runout ? 800 : role === 'main-trunk' ? 1200 : 900,
      frictionLossPer100Ft: runout ? 0.07 : 0.08,
      fittingLossInWg: runout ? 0.01 : 0.015,
      totalSectionLossInWg: runout ? 0.015 : 0.025,
      ncRating: runout ? 22 : 25,
      connectedDiffuserCount: fed.length,
      connectedDiffusers: fed.map((t) => t.id),
      ...(parentDuctId ? { parentDuctId } : {}),
      childDuctIds: []
    });
    return id;
  };

  for (const side of [right, left]) {
    let from = { x: eqPos.x, y: eqPos.y };
    side.forEach((colX, i) => {
      const inCol = colMap.get(colX) || [];
      const to = { x: colX, y: eqPos.y };
      const rest = side.slice(i).reduce((sum, c) => sum + cfmOf(colMap.get(c) || []), 0);
      const trunkId = section(i === 0 ? 'main-trunk' : i === side.length - 1 ? 'runout' : 'branch', from, to, rest, inCol);
      from = to;
      // one branch to each side of the main duct; it carries all its terminals and gets smaller after each one
      for (const s of [1, -1]) {
        const row = inCol.filter((t) => (t.position.y - eqPos.y) * s > 0.5).sort((a, b) => (a.position.y - b.position.y) * s);
        let start = to;
        row.forEach((term, k) => {
          const end = { x: colX, y: term.position.y };
          section('runout', start, end, cfmOf(row.slice(k)), [term], trunkId);
          start = end;
        });
      }
    });
  }

  return ducts;
}
