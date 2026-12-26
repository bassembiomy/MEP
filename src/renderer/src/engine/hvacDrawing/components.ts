/** Real size, position and direction of the HVAC parts of a room. The canvas and the sheets both draw from here. */
import type { DuctSegment, ProjectMetadata, Zone } from '../../store/projectStore';
import { buildDuctGeometry, type DuctGeometry, type DuctRun, type Pt } from '../ducts/ductGeometry';
import type { DrawEntity } from '../fireProtection/drawing/drawingTypes';
import { symbolDef } from '../fireProtection/drawing/symbolLibrary';
import { STANDARD_EQUIPMENT_CATALOG } from '../hvacCatalogs';
import { isPointInPolygon } from '../geometry';
import { routeOrthogonalRefrigerantPiping } from '../spatialPlanner';
import { pixelsPerFoot } from '../units';
import { unitBlock, type UnitKind } from './hvacKit';
import { isReturn, outdoorUnitsOf, terminalsOf, unitsOf } from './tags';

/** Millimetres per drawing pixel. */
export const mmPerPixel = (project: ProjectMetadata): number => 304.8 / pixelsPerFoot(project);

const firstNumber = (s: string): number => Number(/\d+(\.\d+)?/.exec(s)?.[0] ?? 0);
/** Metric duct sizes are the nominal 25 mm per inch. */
export const ductWidthMm = (d: DuctSegment): number => (d.diameterIn && d.shape === 'round' ? d.diameterIn : d.widthIn) * 25;
export const terminalWidthMm = (size: string): number => Math.max(150, firstNumber(size) * 25);

export interface UnitShape {
  block: string;
  /** Long side and depth in mm. */
  w: number;
  ratio: number;
}
const DEFAULT_WIDTH: Record<UnitKind, number> = { 'M-EQ-CASS': 840, 'M-EQ-WALL': 1000, 'M-EQ-RTU': 2000, 'M-EQ-AHU': 2000, 'M-EQ-FCU': 1200, 'M-EQ-CU': 950 };
export function unitShape(z: Zone): UnitShape {
  const cat = STANDARD_EQUIPMENT_CATALOG.find((e) => e.model === z.catalogModel)?.dimensionsIn;
  const kind: UnitKind = z.systemType === 'cassette' ? 'M-EQ-CASS' : z.systemType === 'high-wall' ? 'M-EQ-WALL' : z.systemType === 'packaged' ? 'M-EQ-RTU' : z.systemType === 'ahu' ? 'M-EQ-AHU' : 'M-EQ-FCU';
  const w = cat ? Math.max(cat.width, cat.depth) : 0;
  return { ...unitBlock(kind, z.catalogModel, cat && Math.min(cat.width, cat.depth) / w), w: w ? w * 25.4 : DEFAULT_WIDTH[kind] };
}
export const CONDENSER = { block: 'M-EQ-CU', w: 950, ratio: 0.4 } as const;

const quarter = (x: number, y: number): number => ((Math.round((Math.atan2(y, x) * 180) / Math.PI) + 90) % 360 + 360) % 360;
/** Counter-clockwise turn of the unit on the sheet (y up). Air leaves towards the supply main, else away from the nearest wall. */
export function unitTurn(z: Zone, u: { x: number; y: number }): number {
  if (z.systemType === 'cassette') return 0;
  const near = (x: number, y: number): boolean => Math.hypot(x - u.x, y - u.y) < 3;
  const main = z.ducts.find((d) => d.type !== 'return' && near(d.points[0], d.points[1]));
  return main ? quarter(main.points[2] - main.points[0], -(main.points[3] - main.points[1])) : wallTurn(z, u);
}
/** Turn of a unit with its back to the nearest wall of the room, on the side of the wall where it stands. */
export function wallTurn(z: Zone, u: { x: number; y: number }): number {
  const n = z.points.length;
  let best = { d: Infinity, x: 0, y: 1 };
  for (let i = 0; i < n; i += 2) {
    const [ax, ay, bx, by] = [z.points[i], z.points[i + 1], z.points[(i + 2) % n], z.points[(i + 3) % n]];
    const l = Math.hypot(bx - ax, by - ay);
    if (l < 1) continue;
    const t = Math.min(1, Math.max(0, ((u.x - ax) * (bx - ax) + (u.y - ay) * (by - ay)) / (l * l)));
    const [px, py] = [ax + t * (bx - ax), ay + t * (by - ay)];
    const d = Math.hypot(u.x - px, u.y - py);
    const side = Math.sign((bx - ax) * (u.y - ay) - (by - ay) * (u.x - ax)) || 1;
    if (d < best.d) best = { d, x: (-(by - ay) / l) * side, y: ((bx - ax) / l) * side };
  }
  return quarter(best.x, -best.y);
}
/** Half sizes of a unit along x and y. */
export function unitHalf(shape: { w: number; ratio: number }, turn: number): Pt {
  const a = (turn * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  return [(shape.w * (c + shape.ratio * s)) / 2, (shape.w * (s + shape.ratio * c)) / 2];
}

/** The duct parts of a room in sheet millimetres; `at` turns drawing pixels into them. */
export function zoneDuctGeometry(z: Zone, project: ProjectMetadata, at: (x: number, y: number) => Pt): DuctGeometry {
  const shape = unitShape(z);
  const runs = z.ducts
    .filter((d) => d.points.length >= 4)
    .map((d): DuctRun => ({
      id: d.id, service: d.type === 'return' ? 'return' : 'supply', branch: d.type === 'branch', widthMm: ductWidthMm(d), heightMm: d.shape === 'round' ? ductWidthMm(d) : d.heightIn * 25, round: d.shape === 'round',
      points: Array.from({ length: d.points.length / 2 }, (_, i) => at(d.points[2 * i], d.points[2 * i + 1]))
    }));
  const units = unitsOf(z).map((u) => {
    const [x, y] = at(u.x, u.y);
    const [halfX, halfY] = unitHalf(shape, unitTurn(z, u));
    return { x, y, halfX, halfY };
  });
  const terminals = terminalsOf(z).map((t) => {
    const [x, y] = at(t.x, t.y);
    return { x, y, half: terminalWidthMm(t.size) / 2, service: isReturn(t) ? 'return' as const : 'supply' as const };
  });
  return buildDuctGeometry(runs, units, terminals, Math.max(60, 1.5 * mmPerPixel(project)));
}

export interface SymbolPath {
  points: number[];
  closed: boolean;
}
/** Lines of a block, turned and scaled, for the canvas (y down). */
export function symbolPaths(name: string, scale: number, turn: number): SymbolPath[] {
  const a = (turn * Math.PI) / 180;
  const [c, s] = [Math.cos(a) * scale, Math.sin(a) * scale];
  const p = (x: number, y: number): [number, number] => [x * c - y * s, -(x * s + y * c)];
  return (symbolDef(name).geometry).flatMap((e: DrawEntity): SymbolPath[] => {
    if (e.kind === 'line') return [{ points: [...p(e.x1, e.y1), ...p(e.x2, e.y2)], closed: false }];
    if (e.kind === 'polyline') return [{ points: e.points.flatMap(([x, y]) => p(x, y)), closed: e.closed }];
    if (e.kind === 'circle') return [{ points: Array.from({ length: 24 }, (_, i) => p(e.cx + e.r * Math.cos((i * Math.PI) / 12), e.cy + e.r * Math.sin((i * Math.PI) / 12))).flat(), closed: true }];
    return [];
  });
}

/** Width of a part on the canvas in drawing pixels: its real size, but at least 7 pixels on the screen. */
export const partWidth = (widthMm: number, project: ProjectMetadata, stageScale: number): number => Math.max(widthMm / mmPerPixel(project), 7 / stageScale);

/** Return grille in the casing of a floor standing unit without a return duct, on the side away from the supply: its corners in mm from the middle of the unit, y up. */
export function freeReturnFace(z: Zone, u: { x: number; y: number }, /** The supply grille on the other side. */ supply = false): Pt[] {
  const { w, ratio } = unitShape(z);
  const a = (unitTurn(z, u) * Math.PI) / 180;
  const d = (w * ratio) / 2;
  return ([[-0.35 * w, d], [0.35 * w, d], [0.35 * w, d + 40], [-0.35 * w, d + 40]] as Pt[]).map(([x, v]): Pt => { const y = supply ? -v : v; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; });
}

/** What the canvas needs to draw the indoor unit of a room at `u`. */
export function unitPart(z: Zone, u: { x: number; y: number }): { block: string; widthMm: number; ratio: number; turn: number } {
  const { block, w, ratio } = unitShape(z);
  return { block, widthMm: w, ratio, turn: unitTurn(z, u) };
}

/** Refrigerant line set from an outdoor unit to the pipe connections of its indoor units, clear of the supply duct. */
export function refrigerantRoute(z: Zone, from: { x: number; y: number }, units: readonly { x: number; y: number }[], project: ProjectMetadata): { segments: number[][]; isolatorPos: { x: number; y: number } } {
  const k = mmPerPixel(project);
  const { w, ratio } = unitShape(z);
  const ducted = z.systemType !== 'cassette' && z.systemType !== 'high-wall';
  const ends = units.map((u) => {
    const a = (unitTurn(z, u) * Math.PI) / 180;
    // the connections are on the left short side, behind the coil
    const at = (x: number): { x: number; y: number } => ({ x: u.x + (x * Math.cos(a) + w * ratio * 0.2 * Math.sin(a)) / k, y: u.y - (x * Math.sin(a) - w * ratio * 0.2 * Math.cos(a)) / k });
    return ducted ? { stop: at(-w / 2 - 150), unit: at(-w / 2) } : { stop: u, unit: u };
  });
  const route = routeOrthogonalRefrigerantPiping(from, ends.map((e) => e.stop));
  return { ...route, segments: [...route.segments, ...(ducted ? ends.map((e) => [e.stop.x, e.stop.y, e.unit.x, e.unit.y]) : [])] };
}

/** Moves the outdoor units of the rooms `ids` that stand inside a room to a free place outside the building. */
export function outdoorUnitsOutside(zones: readonly Zone[], ids: ReadonlySet<string>, project: ProjectMetadata): Zone[] {
  const k = mmPerPixel(project);
  const ys = zones.flatMap((z) => z.points.filter((_, i) => i % 2 === 1));
  const rows = [Math.max(...ys) + 1000 / k, Math.min(...ys) - 1000 / k];
  const free = (x: number, y: number, taken: readonly { x: number; y: number }[]): boolean => !taken.some((t) => Math.abs(t.x - x) < 1300 / k && Math.abs(t.y - y) < 1000 / k);
  const indoors = (p: { x: number; y: number }): boolean => zones.some((z) => isPointInPolygon(p.x, p.y, z.points));
  const taken = zones.flatMap((z) => outdoorUnitsOf(z).filter((o) => !ids.has(z.id) || !indoors(o)));
  return zones.map((z) => {
    const own = outdoorUnitsOf(z);
    if (!ids.has(z.id) || z.systemType === 'packaged' || !own.some(indoors)) return z;
    const moved = own.map((o, i) => {
      if (!indoors(o)) return o;
      const u = unitsOf(z)[i] ?? unitsOf(z)[0] ?? o;
      const y = Math.round(Math.abs(rows[0] - u.y) <= Math.abs(rows[1] - u.y) ? rows[0] : rows[1]);
      const step = 1300 / k;
      const x = Array.from({ length: 400 }, (_, n) => o.x + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * step).find((q) => free(q, y, taken)) ?? o.x;
      const place = { ...o, x: Math.round(x), y };
      taken.push(place);
      return place;
    });
    return { ...z, outdoorUnitPos: moved[0], ...(z.outdoorUnitPositions?.length ? { outdoorUnitPositions: moved } : {}) };
  });
}
