/** Quantities for the price, taken from the same geometry as the drawings. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { SMACNA_GAUGE_TABLE } from '../knowledgeBase';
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
}

/** Zinc coated sheet, kg/m². */
const sheetWeight = (thicknessMm: number): number => 7.85 * thicknessMm + 0.2;
/** Vertical drop to each indoor unit and connection at each outdoor unit, m. */
const PIPE_ALLOWANCE = 3;
const DRAIN_PER_UNIT = 8;

const copperKey = (btuh: number): string => (btuh <= 12000 ? 'copper12' : btuh <= 18000 ? 'copper18' : btuh <= 24000 ? 'copper24' : btuh <= 36000 ? 'copper36' : 'copper60');

export function takeOff(zones: readonly Zone[], project: ProjectMetadata): Quantities {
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
    if (systemType !== 'packaged') add('drain', units.length * DRAIN_PER_UNIT);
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
  return { units: [...groups.values()], items, ductAreaM2, open };
}
