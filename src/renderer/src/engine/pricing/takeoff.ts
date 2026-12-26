/** Quantities for the price, taken from the same geometry as the drawings. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { SMACNA_GAUGE_TABLE } from '../knowledgeBase';
import { designChilledWater } from '../chilledWater/chwDesign';
import { type PlantItem, chwRates, plantItems } from './plantRates';
import { designCondensate, drainsToRiser } from '../hvacCondensate';
import { catalogOf } from '../hvacDrawing/hvacData';
import { mmPerPixel, refrigerantRoute, zoneDuctGeometry } from '../hvacDrawing/components';
import { ductless, isReturn, outdoorUnitsOf, terminalsOf, unitsOf } from '../hvacDrawing/tags';

export interface UnitGroup {
  key: string;
  systemType: NonNullable<Zone['systemType']>;
  model: string;
  /** Capacity of one unit, Btu/h. */
  btuh: number;
  qty: number;
  rooms: string[];
}
export interface Quantities {
  units: UnitGroup[];
  /** Rate key → quantity. */
  items: Record<string, number>;
  ductAreaM2: number;
  /** Rooms that have no system yet, so no price. */
  open: string[];
  /** Levels with ducted units that the building model did not count drain pumps for. */
  pumpsUnknown: string[];
  /** Chilled water plant and fans, priced by quotation. */
  plant: PlantItem[];
  /** Chilled water pipes and valves. */
  chw: ReturnType<typeof chwRates>;
}

/** Zinc coated sheet, kg/m². */
const sheetWeight = (thicknessMm: number): number => 7.85 * thicknessMm + 0.2;
/** Vertical drop to each indoor unit and connection at each outdoor unit, m. */
const PIPE_ALLOWANCE = 3;
/** Trap and pipe of an air handler to the floor drain beside it, m. */
const DRAIN_OF_AIR_HANDLER = 2;
/** Condensate pipes as drawn on the plans, and the riser down to the lowest level with units, m. */
export function condensateLength(levels: readonly PricedLevel[], project: ProjectMetadata): number {
  const d = designCondensate(levels, project);
  if (!d) return 0;
  const k = mmPerPixel(project) / 1000;
  const used = levels.filter((_, i) => d.levels[i].drops.length > 0);
  const heights = used.map((l) => l.elevation);
  const top = used.reduce((a, l) => (l.elevation > a.elevation ? l : a), used[0]);
  const ceiling = Math.max(...top.zones.filter(drainsToRiser).map((z) => z.ceilingHeight)) * (project.units === 'imperial' ? 0.3048 : 1);
  return d.levels.flatMap((l) => l.pipes).reduce((a, q) => a + Math.hypot(q.a.x - q.b.x, q.a.y - q.b.y) * k, 0) + Math.max(...heights) - Math.min(...heights) + ceiling;
}

const copperKey = (btuh: number): string => (btuh <= 12000 ? 'copper12' : btuh <= 18000 ? 'copper18' : btuh <= 24000 ? 'copper24' : btuh <= 36000 ? 'copper36' : 'copper60');

/** A level as far as the take-off needs it. */
export interface PricedLevel { id: string; zones: Zone[]; elevation: number }
export function takeOff(zones: readonly Zone[], project: ProjectMetadata, levels: readonly PricedLevel[] = [{ id: 'all', zones: [...zones], elevation: 0 }], pumps: Readonly<Record<string, number>> = {}): Quantities {
  const groups = new Map<string, UnitGroup>();
  const items: Record<string, number> = {};
  const add = (key: string, q: number): void => {
    if (q > 0) items[key] = (items[key] ?? 0) + q;
  };
  let ductAreaM2 = 0;
  const open: string[] = [];
  const k = mmPerPixel(project);
  for (const z of zones) {
    const units = unitsOf(z);
    if (units.length === 0) {
      open.push(z.name);
      continue;
    }
    const e = catalogOf(z);
    const systemType = z.systemType ?? 'concealed';
    const model = e?.model ?? z.catalogModel ?? 'Not selected';
    const btuh = e ? Math.round(e.nominalTons * 12000) : 0;
    const key = `${systemType}|${model}`;
    const g = groups.get(key) ?? { key, systemType, model, btuh, qty: 0, rooms: [] };
    g.qty += units.length;
    if (!g.rooms.includes(z.name)) g.rooms.push(z.name);
    groups.set(key, g);

    add(btuh > 60000 ? 'installLarge' : 'install', units.length);
    add('power', units.length);
    if (systemType === 'ahu') add('drain', units.length * DRAIN_OF_AIR_HANDLER);
    const outdoor = systemType === 'packaged' || systemType === 'ahu' || systemType === 'fcu' ? [] : outdoorUnitsOf(z);
    add('stand', outdoor.length);
    // each outdoor unit feeds its indoor unit; a single one feeds all units of the room
    outdoor.forEach((from, i) => {
      const served = outdoor.length === units.length ? [units[i]] : i === 0 ? units : [];
      if (!served.length) return;
      const mm = refrigerantRoute(z, from, served, project).segments.reduce((a, s) => a + Math.hypot(s[2] - s[0], s[3] - s[1]), 0) * k;
      add(copperKey(btuh), mm / 1000 + served.length * PIPE_ALLOWANCE);
    });

    if (!ductless(z)) {
      const terminals = terminalsOf(z);
      add('supplyTerminal', terminals.filter((d) => !isReturn(d)).length);
      add('returnTerminal', terminals.filter(isReturn).length);
      add('balance', terminals.length);
    }
    if (z.ducts.length === 0) continue;
    const geometry = zoneDuctGeometry(z, project, (x, y) => [x * k, y * k]);
    add('damper', geometry.dampers.length);
    for (const p of geometry.pieces) {
      if (p.kind === 'flex') {
        add('flex', p.lengthMm / 1000);
        continue;
      }
      if (p.kind === 'connector') {
        add('connector', 1);
        continue;
      }
      if (p.kind === 'open-end') continue;
      const perimeter = (w: number, h: number): number => (p.round ? Math.PI * w : 2 * (w + h));
      const from = perimeter(p.widthMm, p.heightMm);
      const to = p.toWidthMm ? perimeter(p.toWidthMm, p.toHeightMm ?? p.heightMm) : from;
      // end cap: its own face; other fittings: girth times length, with 150 mm at least for the joints
      const mm2 = p.kind === 'end-cap' ? p.widthMm * p.heightMm : p.kind === 'spigot' ? Math.PI * (p.diameterMm ?? 200) * 150 : ((from + to) / 2) * (p.kind === 'straight' ? p.lengthMm : Math.max(p.lengthMm, 150));
      const m2 = mm2 / 1e6;
      const side = Math.max(p.widthMm, p.heightMm) / 25;
      const gauge = SMACNA_GAUGE_TABLE.find((r) => side <= r.maxDimension)!;
      ductAreaM2 += m2;
      add('sheet', m2 * sheetWeight(gauge.thicknessMm));
      add('ductwork', m2);
      add('insulation', m2);
    }
  }
  const water = designChilledWater(levels, project);
  const drain = condensateLength(levels, project);
  if (drain) add('drain', drain);
  // the building model knows which ducted units cannot drain by fall; wall units always have a pump, cassettes bring their own
  const pumpsUnknown: string[] = [];
  for (const { levelId, drops } of designCondensate(levels, project)?.levels ?? []) {
    add('drainPump', pumps[levelId] ?? drops.filter((q) => q.lift === 'drain pump').length);
    if (pumps[levelId] === undefined && drops.some((q) => q.lift === 'gravity')) pumpsUnknown.push(levelId);
  }
  return { units: [...groups.values()], items, ductAreaM2, open, pumpsUnknown, plant: plantItems(project, water), chw: water ? chwRates(water) : [] };
}
