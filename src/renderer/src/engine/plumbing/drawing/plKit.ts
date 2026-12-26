/** Layers, blocks and helpers of the plumbing sheets. Layer names follow the US National CAD Standard (discipline P). */
import type { Drawing, DrawEntity, LayerDef, Linetype, SymbolDef } from '../../fireProtection/drawing/drawingTypes';
import { type Box, FRAME, PX, PY, Placer, type SheetCtx, type Tbl, autoCols, textWidth } from '../../fireProtection/drawing/sheetKit';
import { registerSymbols } from '../../fireProtection/drawing/symbolLibrary';
import { FIXTURES } from '../codes';
import type { FixtureType, PlumbingDesign, PlumbingProject } from '../plTypes';

export interface PlSheetData { p: PlumbingProject; d: PlumbingDesign }

const L = (name: string, color: number, linetype: Linetype, lineweightMm: number, description: string): LayerDef => ({ name, color, linetype, lineweightMm, description });
/** Layers of the shared sheet kit get their P- names when the set is finished. */
const RENAMED: Record<string, string> = { 'FP-ANNO': 'P-ANNO-TEXT', 'FP-TABL': 'P-ANNO-TABL', 'FP-TBLK': 'P-ANNO-TTLB', 'FP-DIMS': 'P-ANNO-DIMS', 'FP-WALL-HTCH': 'P-DETL-PATT' };

export const P_LAYERS: LayerDef[] = [
  L('A-BKGD', 8, 'CONTINUOUS', 0.13, 'Architectural background'),
  L('A-WALL', 9, 'CONTINUOUS', 0.25, 'Walls'),
  L('A-GRID', 8, 'CENTER', 0.13, 'Grid lines'),
  L('A-GRID-IDEN', 7, 'CONTINUOUS', 0.18, 'Grid bubbles'),
  L('A-FLOR-LEVL', 8, 'CONTINUOUS', 0.18, 'Floor lines of the riser diagrams'),
  L('P-DOMW-COLD', 5, 'CONTINUOUS', 0.5, 'Domestic cold water'),
  L('P-DOMW-HOTW', 1, 'DASHED', 0.5, 'Domestic hot water'),
  L('P-DOMW-RETN', 30, 'PHANTOM', 0.35, 'Hot water return'),
  L('P-PIPE-FITG', 8, 'CONTINUOUS', 0.18, 'Pipe fitting joints'),
  L('P-DOMW-VALV', 7, 'CONTINUOUS', 0.35, 'Valves'),
  L('P-SANR-PIPE', 34, 'CONTINUOUS', 0.6, 'Soil and waste'),
  L('P-SANR-VENT', 3, 'DASHED', 0.35, 'Vent'),
  L('P-SANR-PUMP', 6, 'CENTER', 0.5, 'Pumped discharge'),
  L('P-STRM-PIPE', 4, 'PHANTOM', 0.5, 'Storm water'),
  L('P-SANR-FIXT', 7, 'CONTINUOUS', 0.25, 'Plumbing fixtures'),
  L('P-SHFT', 2, 'CONTINUOUS', 0.35, 'Shafts and risers'),
  L('P-EQPM', 1, 'CONTINUOUS', 0.5, 'Tanks, pumps and heaters'),
  L('P-SITE', 7, 'CONTINUOUS', 0.5, 'Chambers and levels'),
  L('P-WATR', 5, 'CONTINUOUS', 0.18, 'Water level'),
  L('P-DETL', 7, 'CONTINUOUS', 0.35, 'Details'),
  L('FP-WALL-HTCH', 8, 'CONTINUOUS', 0.13, 'Hatch'),
  L('FP-DIMS', 7, 'CONTINUOUS', 0.18, 'Dimensions'),
  L('FP-ANNO', 7, 'CONTINUOUS', 0.25, 'Text and leaders'),
  L('FP-TABL', 7, 'CONTINUOUS', 0.25, 'Schedules'),
  L('FP-TBLK', 7, 'CONTINUOUS', 0.5, 'Sheet frame and title block')
];
export const layerName = (n: string): string => RENAMED[n] ?? n;
export function renameLayers(d: Drawing): Drawing {
  const used = new Set(d.entities.map((e) => e.layer));
  return { ...d, layers: d.layers.filter((l) => used.has(l.name)).map((l) => ({ ...l, name: layerName(l.name) })), entities: d.entities.map((e) => ({ ...e, layer: layerName(e.layer) })) };
}

const pl = (points: [number, number][], closed = false): DrawEntity => ({ kind: 'polyline', layer: '0', points, closed });
const ln = (x1: number, y1: number, x2: number, y2: number): DrawEntity => ({ kind: 'line', layer: '0', x1, y1, x2, y2 });
const ci = (cx: number, cy: number, r: number): DrawEntity => ({ kind: 'circle', layer: '0', cx, cy, r });
const ar = (cx: number, cy: number, r: number, startDeg: number, endDeg: number): DrawEntity => ({ kind: 'arc', layer: '0', cx, cy, r, startDeg, endDeg });
const tx = (s: string, height: number): DrawEntity => ({ kind: 'text', layer: '0', x: 0, y: 0, height, text: s, rotationDeg: 0, align: 'center', vAlign: 'middle' });
const box = (w: number, h: number, cx = 0, cy = 0): DrawEntity => pl([[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]], true);
const oval = (rx: number, ry: number, cx = 0, cy = 0): DrawEntity => pl(Array.from({ length: 24 }, (_, i) => [cx + rx * Math.cos((i * Math.PI) / 12), cy + ry * Math.sin((i * Math.PI) / 12)] as [number, number]), true);

/** Fixtures in metres, back towards +y. */
const SHAPES: Record<FixtureType, DrawEntity[]> = {
  wc: [box(0.38, 0.18, 0, 0.25), oval(0.18, 0.25, 0, -0.08)],
  wcv: [oval(0.18, 0.25, 0, -0.06), ln(-0.12, 0.31, 0.12, 0.31)],
  urinal: [pl([[-0.18, 0], [-0.18, 0.17], [0.18, 0.17], [0.18, 0]]), ar(0, 0, 0.18, 180, 360)],
  lav: [box(0.55, 0.45), oval(0.18, 0.13, 0, -0.03)],
  shower: [box(0.9, 0.9), ln(-0.45, -0.45, 0.45, 0.45), ln(-0.45, 0.45, 0.45, -0.45), ci(0, 0, 0.05)],
  bath: [box(1.7, 0.75), box(1.54, 0.59), ci(-0.65, 0, 0.03)],
  bidet: [oval(0.18, 0.28), ci(0, 0.12, 0.03)],
  sink: [box(0.8, 0.5), box(0.36, 0.34, -0.16, -0.03), ci(-0.16, -0.03, 0.03)],
  dw: [box(0.6, 0.6), tx('DW', 0.18)],
  wm: [box(0.6, 0.6), ci(0, 0, 0.22)],
  mop: [box(0.6, 0.6), box(0.5, 0.5), ci(0, 0, 0.04)],
  hose: [pl([[-0.08, 0.08], [0.08, 0.08], [0, -0.1]], true)],
  df: [box(0.35, 0.35), ci(0, 0, 0.1)],
  fd: [ci(0, 0, 0.1), ln(-0.07, -0.07, 0.07, 0.07), ln(-0.07, 0.07, 0.07, -0.07)],
  heater: [ci(0, 0, 0.225), tx('H', 0.2)],
  gd: [box(0.3, 0.3), ci(0, 0, 0.1)],
  rd: [ci(0, 0, 0.15), ci(0, 0, 0.07)]
};
export const fixtureBlock = (t: FixtureType): string => `P-FIXT-${FIXTURES[t].tag}`;
const sym = (name: string, label: string, geometry: DrawEntity[]): SymbolDef => ({ name, label, category: 'equipment', reference: 'ASPE plumbing symbols', geometry, ports: [], attributes: [{ tag: 'TAG', prompt: 'TAG', x: 0, y: 0, height: 0.1, visible: false }] });

/** Fixtures: 1 unit = 1 m. Line symbols: 1 unit = the size given at the insert. */
export const P_SYMBOLS: SymbolDef[] = [
  ...(Object.keys(SHAPES) as FixtureType[]).map((t) => sym(fixtureBlock(t), `${FIXTURES[t].label.toUpperCase()} (${FIXTURES[t].tag})`, SHAPES[t])),
  sym('P-VALV-GATE', 'ISOLATING VALVE', [pl([[-0.5, -0.3], [-0.5, 0.3], [0.5, -0.3], [0.5, 0.3]], true)]),
  sym('P-VALV-CHCK', 'CHECK VALVE', [pl([[-0.5, -0.3], [-0.5, 0.3], [0.5, 0]], true), ln(0.5, -0.3, 0.5, 0.3)]),
  sym('P-PUMP', 'PUMP', [ci(0, 0, 0.5), pl([[-0.25, -0.43], [0.5, 0], [-0.25, 0.43]])]),
  sym('P-RISR-UP', 'PIPE RISER', [ci(0, 0, 0.5), ci(0, 0, 0.12)])
];
registerSymbols(P_SYMBOLS);

export function mk(title: string, rows: string[][], th = 3): Tbl {
  const cols = autoCols(rows, th);
  // the title is a little larger than the text
  cols[0] += Math.max(0, textWidth(th * 1.3, title) + 4 - cols.reduce((a, q) => a + q, 0));
  return { title, rows, th, cols };
}
/** Long schedules are cut into parts, so that each part fits a sheet. */
export function chunk(title: string, head: string[], rows: string[][], size = 30): Tbl[] {
  const n = Math.ceil(rows.length / size);
  return Array.from({ length: n }, (_, i) => mk(n > 1 ? `${title} (${i + 1} OF ${n})` : title, [head, ...rows.slice(i * size, (i + 1) * size)]));
}
export const lvl = (z: number): string => `${z >= 0 ? '+' : '-'}${Math.abs(z).toFixed(2)}`;

type P2 = [number, number];
const UP = [90, 60, 120, 45, 135, 30, 150, 0, 180];
const DOWN = [270, 300, 240, 315, 225, 330, 210, 0, 180];

/** One detail: local model mm, origin at the lower left of the drawing. */
export class Detail {
  readonly P: Placer;
  /** Notes that found no place. */
  static dropped: string[] = [];
  constructor(readonly c: SheetCtx, readonly x0: number, readonly y0: number, cell: Box) {
    this.P = new Placer(c, cell);
  }
  at = (x: number, y: number): P2 => [this.x0 + x, this.y0 + y];
  line(x1: number, y1: number, x2: number, y2: number, layer = 'P-DETL'): void {
    this.c.b.line(layer, ...this.at(x1, y1), ...this.at(x2, y2));
    const m = 0.5 * this.c.sheet.scale;
    this.P.addSoft({ x0: this.x0 + Math.min(x1, x2) - m, y0: this.y0 + Math.min(y1, y2) - m, x1: this.x0 + Math.max(x1, x2) + m, y1: this.y0 + Math.max(y1, y2) + m });
  }
  path(pts: P2[], layer = 'P-DETL'): void {
    for (let i = 1; i < pts.length; i++) this.line(...pts[i - 1], ...pts[i], layer);
  }
  rect(x: number, y: number, w: number, h: number, layer = 'P-DETL', solid = true): void {
    this.c.b.rect(layer, this.x0 + x, this.y0 + y, w, h);
    const b = { x0: this.x0 + x, y0: this.y0 + y, x1: this.x0 + x + w, y1: this.y0 + y + h };
    if (solid) this.P.addHard(b);
    else for (const [p, q] of [[b.x0, b.x1], [b.x0, b.x0], [b.x1, b.x1]]) this.P.addSoft({ x0: p, y0: b.y0, x1: q, y1: p === q ? b.y1 : b.y0 });
  }
  circle(x: number, y: number, r: number, layer = 'P-DETL'): void {
    this.c.b.circle(layer, ...this.at(x, y), r);
    this.P.addHard({ x0: this.x0 + x - r, y0: this.y0 + y - r, x1: this.x0 + x + r, y1: this.y0 + y + r });
  }
  /** Concrete or masonry. */
  mass(x: number, y: number, w: number, h: number): void {
    this.rect(x, y, w, h);
    this.c.b.hatch('FP-WALL-HTCH', [this.at(x, y), this.at(x + w, y), this.at(x + w, y + h), this.at(x, y + h)], 2.5 * this.c.sheet.scale);
  }
  /** Water surface over a width. */
  water(x: number, y: number, w: number): void {
    this.line(x, y, x + w, y, 'P-WATR');
    const s = this.c.sheet.scale;
    for (let i = 1; i < 4; i++) this.line(x + w / 2 - (4 - i) * s, y - i * s, x + w / 2 + (4 - i) * s, y - i * s, 'P-WATR');
  }
  sym(block: string, x: number, y: number, size: number, rot = 0, layer = 'P-DOMW-VALV', tag = ''): void {
    this.c.b.insert(block, ...this.at(x, y), rot, tag ? { TAG: tag } : {}, size, layer);
    this.P.addHard({ x0: this.x0 + x - size / 2, y0: this.y0 + y - size / 2, x1: this.x0 + x + size / 2, y1: this.y0 + y + size / 2 });
  }
  /** `short` stands there when there is no room for the full note. */
  note(x: number, y: number, lines: string[], prefer: number[] = UP, short?: string[]): void {
    const p = this.at(x, y);
    for (const text of short ? [lines, short] : [lines]) if (this.P.callout(p, text, 2.5, prefer) || this.P.callout(p, text, 2.5, [...UP, ...DOWN])) return;
    Detail.dropped.push(lines.join(' '));
  }
  down(x: number, y: number, lines: string[]): void {
    this.note(x, y, lines, DOWN);
  }
  dim(x1: number, y1: number, x2: number, y2: number, off: number, text?: string): void {
    this.c.b.dimLinear(...this.at(x1, y1), ...this.at(x2, y2), off, text);
    const s = this.c.sheet.scale;
    const [a, b] = [this.at(x1, y1), this.at(x2, y2)];
    const v = Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]);
    const o = off * s;
    this.P.addHard(v ? { x0: Math.min(a[0], a[0] - o) - 3 * s, x1: Math.max(a[0], a[0] - o) + 3 * s, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) } : { x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], a[1] + o) - 3 * s, y1: Math.max(a[1], a[1] + o) + 3 * s });
  }
}

export interface CellSpec { title: string; sub: string; w: number; h: number; draw: (d: Detail) => void }
/** Grid of details on one sheet; w and h are the size of each drawing in model mm. */
export function drawCells(c: SheetCtx, cells: CellSpec[], cols: number): void {
  const s = c.sheet.scale;
  const rows = Math.ceil(cells.length / cols);
  const W = (FRAME.x1 - FRAME.x0) / cols;
  const H = (FRAME.y1 - FRAME.y0) / rows;
  cells.forEach((cell, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x0 = FRAME.x0 + col * W;
    const y1 = FRAME.y1 - row * H;
    // the cell above the title block ends on it
    const y0 = row === rows - 1 && x0 + W > 645 ? 72 : y1 - H;
    if (col > 0) c.b.line('FP-TBLK', PX(c, x0), PY(c, y0), PX(c, x0), PY(c, y1));
    if (row > 0) c.b.line('FP-TBLK', PX(c, x0), PY(c, y1), PX(c, x0 + W), PY(c, y1));
    const t = PY(c, y0 + 12);
    c.b.text('FP-ANNO', PX(c, x0 + 8), t, 5, cell.title, { vAlign: 'middle' });
    c.b.text('FP-ANNO', PX(c, x0 + 8), t - 6 * s, 2.5, cell.sub, { vAlign: 'middle' });
    const area: Box = { x0: PX(c, x0 + 3), y0: PY(c, y0 + 18), x1: PX(c, x0 + W - 3), y1: PY(c, y1 - 3) };
    const d = new Detail(c, (area.x0 + area.x1) / 2 - cell.w / 2, (area.y0 + area.y1) / 2 - cell.h / 2, area);
    cell.draw(d);
  });
}
/** Largest usual scale at which all cells fit. */
export function cellScale(cells: CellSpec[], cols: number): number {
  const rows = Math.ceil(cells.length / cols);
  const W = (FRAME.x1 - FRAME.x0) / cols - 62;
  const H = (FRAME.y1 - FRAME.y0) / rows - 62 - (rows > 1 ? 0 : 60);
  return [5, 10, 15, 20, 25, 30, 40, 50, 75, 100].find((s) => cells.every((q) => q.w / s <= W && q.h / s <= H)) ?? 150;
}
