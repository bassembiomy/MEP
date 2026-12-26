/**
 * DrawingBuilder — fluent, format-neutral 2D drawing kernel (model space millimetres).
 * Annotation sizes are passed in PAPER millimetres and multiplied by `scale`.
 */
import type { BBox, DrawEntity, Drawing, LayerDef, Linetype, SheetInfo, SymbolDef, TextAlign, TextVAlign } from './drawingTypes';
import { separateTexts } from './separateTexts';
import { explodeEntity } from './explode';
import { symbolDef } from './symbolLibrary';
import { fitTextHeight } from './textMetrics';
import { textCorners } from './textBox';

const L = (name: string, color: number, linetype: Linetype, lineweightMm: number, description: string): LayerDef => ({
  name,
  color,
  linetype,
  lineweightMm,
  description
});

export const FP_LAYERS: LayerDef[] = [
  L('FP-WALL', 7, 'CONTINUOUS', 0.5, 'Walls, slabs (cut)'),
  L('FP-WALL-HTCH', 8, 'CONTINUOUS', 0.13, 'Wall / concrete hatch'),
  L('FP-TANK', 4, 'CONTINUOUS', 0.5, 'Fire water tank structure'),
  L('FP-WATR', 5, 'DASHED', 0.18, 'Water levels'),
  L('FP-EQPM', 3, 'CONTINUOUS', 0.35, 'Pumps, drivers, tanks'),
  L('FP-PADS', 8, 'CONTINUOUS', 0.25, 'Concrete housekeeping pads'),
  L('FP-PIPE-SUCT', 1, 'CONTINUOUS', 0.5, 'Suction piping'),
  L('FP-PIPE-DISC', 1, 'CONTINUOUS', 0.5, 'Discharge piping & header'),
  L('FP-PIPE-TEST', 6, 'CONTINUOUS', 0.35, 'Test / flow-meter / relief return'),
  L('FP-PIPE-JCKY', 30, 'CONTINUOUS', 0.35, 'Jockey pump piping'),
  L('FP-PIPE-DRAN', 140, 'DASHED', 0.25, 'Drains, indirect waste'),
  L('FP-PIPE-SENS', 2, 'HIDDEN', 0.18, 'Pressure sensing lines'),
  L('FP-FUEL', 40, 'PHANTOM', 0.25, 'Diesel fuel & exhaust'),
  L('FP-VALV', 2, 'CONTINUOUS', 0.25, 'Valves & fittings'),
  L('FP-ELEC', 210, 'CONTINUOUS', 0.35, 'Controllers, ATS, power'),
  L('FP-TRCH', 94, 'CONTINUOUS', 0.25, 'Drainage trench & pit'),
  L('FP-HIDN', 8, 'HIDDEN', 0.18, 'Hidden / below-floor'),
  L('FP-CNTR', 8, 'CENTER', 0.13, 'Centre-lines'),
  L('FP-DIMS', 7, 'CONTINUOUS', 0.18, 'Dimensions'),
  L('FP-ANNO', 7, 'CONTINUOUS', 0.25, 'Text, tags, leaders'),
  L('FP-LEVL', 5, 'CONTINUOUS', 0.18, 'Level markers'),
  L('FP-TABL', 7, 'CONTINUOUS', 0.18, 'Schedules & tables'),
  L('FP-TBLK', 7, 'CONTINUOUS', 0.5, 'Sheet frame & title block'),
  L('FP-ARCH', 8, 'CONTINUOUS', 0.25, 'Doors, louvers, openings'),
  L('A-WALL', 8, 'CONTINUOUS', 0.25, 'Architectural walls and columns'),
  L('A-BKGD', 8, 'CONTINUOUS', 0.13, 'Architectural background'),
  L('A-GRID', 8, 'CENTER', 0.18, 'Structural grid lines'),
  L('A-GRID-IDEN', 7, 'CONTINUOUS', 0.25, 'Grid bubbles and labels'),
  L('FP-SPKR', 1, 'CONTINUOUS', 0.35, 'Sprinkler heads'),
  L('FP-PIPE-MAIN', 1, 'CONTINUOUS', 0.7, 'Floor feed and cross main'),
  L('FP-FEED', 1, 'CONTINUOUS', 0.7, 'Feed main from the pump room and FDC line'),
  L('FP-PIPE-BRANCH', 30, 'CONTINUOUS', 0.35, 'Floor branch lines and arms'),
  L('FP-REMOTE', 6, 'DASHED', 0.25, 'Hydraulically remote area'),
  L('FP-AGENT', 3, 'CONTINUOUS', 0.35, 'FM-200 / CO2 nozzles, cylinders, estimated pipes'),
  L('FP-EXT-GAP', 1, 'CONTINUOUS', 0.18, 'Extinguisher walking-travel gaps (not covered)')
];

/** Bounding box of a set of entities (text approximated as height × 0.6 × chars, rotation honoured). */
export function entitiesBBox(entities: readonly DrawEntity[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  const flat: DrawEntity[] = [];
  for (const e of entities) {
    // the extent of a hatch is its boundary: no need to draw the lines
    if (e.kind === 'hatch') flat.push({ kind: 'polyline', layer: e.layer, points: e.points, closed: true });
    else for (const q of explodeEntity(e)) flat.push(q);
  }
  for (const e of flat) {
    switch (e.kind) {
      default:
        break;
      case 'line':
        add(e.x1, e.y1);
        add(e.x2, e.y2);
        break;
      case 'polyline':
      case 'solid':
        for (const [x, y] of e.points) add(x, y);
        break;
      case 'circle':
      case 'arc':
        add(e.cx - e.r, e.cy - e.r);
        add(e.cx + e.r, e.cy + e.r);
        break;
      case 'text': {
        for (const [x, y] of textCorners(e)) add(x, y);
        break;
      }
    }
  }
  if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

type Pt = [number, number];

/** Layer an insert goes on when the caller gives none (the block takes this layer in AutoCAD). */
export function defaultInsertLayer(block: string): string {
  const d = symbolDef(block);
  if (block === 'M-DIFF-SUPL') return 'M-HVAC-SDFF';
  if (block === 'M-GRIL-RETN') return 'M-HVAC-RDFF';
  if (block === 'M-DAMP-VOLU') return 'M-DUCT-DAMP';
  if (block.startsWith('M-')) return 'M-HVAC-EQPM';
  if (block.startsWith('P-FIXT')) return 'P-SANR-FIXT';
  if (block.startsWith('P-VALV')) return 'P-DOMW-VALV';
  if (block.startsWith('P-')) return 'P-EQPM';
  if (/^FP-EQ-AGENT/.test(block)) return 'FP-AGENT';
  if (block === 'FP-EQ-CTRL') return 'FP-ELEC';
  switch (d.category) {
    case 'head':
      return 'FP-SPKR';
    case 'equipment':
      return 'FP-EQPM';
    case 'annotation':
      return block === 'FP-LEVEL' ? 'FP-LEVL' : 'FP-ANNO';
    default:
      return 'FP-VALV';
  }
}

/** Block definitions used by the inserts of a set of entities, in order of first use. */
export function usedBlocks(entities: readonly DrawEntity[]): SymbolDef[] {
  const seen = new Set<string>();
  const out: SymbolDef[] = [];
  for (const e of entities) {
    if (e.kind === 'insert' && !seen.has(e.block)) {
      seen.add(e.block);
      out.push(symbolDef(e.block));
    }
  }
  return out;
}

export class DrawingBuilder {
  readonly entities: DrawEntity[] = [];
  /** Current paper scale denominator — annotation sizes passed in PAPER mm are multiplied by it. */
  scale = 50;
  private readonly layers: LayerDef[];
  private readonly layerNames: Set<string>;

  constructor(
    readonly title: string,
    layers: LayerDef[] = FP_LAYERS
  ) {
    this.layers = layers.map((l) => ({ ...l }));
    this.layerNames = new Set(this.layers.map((l) => l.name));
  }

  private add(e: DrawEntity): void {
    if (!this.layerNames.has(e.layer)) throw new Error(`DrawingBuilder: undefined layer "${e.layer}"`);
    for (const v of Object.values(e) as unknown[]) {
      if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`DrawingBuilder: non-finite number in ${e.kind} on ${e.layer}`);
      if (Array.isArray(v)) {
        for (const p of v as Pt[]) {
          if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new Error(`DrawingBuilder: non-finite point in ${e.kind} on ${e.layer}`);
        }
      }
    }
    this.entities.push(e);
  }

  line(layer: string, x1: number, y1: number, x2: number, y2: number): void {
    this.add({ kind: 'line', layer, x1, y1, x2, y2 });
  }

  polyline(layer: string, points: Pt[], closed = false): void {
    this.add({ kind: 'polyline', layer, points: points.map((p) => [p[0], p[1]] as Pt), closed });
  }

  rect(layer: string, x: number, y: number, w: number, h: number): void {
    this.polyline(layer, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);
  }

  circle(layer: string, cx: number, cy: number, r: number): void {
    this.add({ kind: 'circle', layer, cx, cy, r });
  }

  arc(layer: string, cx: number, cy: number, r: number, startDeg: number, endDeg: number): void {
    this.add({ kind: 'arc', layer, cx, cy, r, startDeg, endDeg });
  }

  solid(layer: string, points: Pt[]): void {
    if (points.length !== 3 && points.length !== 4) throw new Error('DrawingBuilder.solid needs 3 or 4 points');
    this.add({ kind: 'solid', layer, points: points.map((p) => [p[0], p[1]] as Pt) });
  }

  text(
    layer: string,
    x: number,
    y: number,
    paperHeightMm: number,
    text: string,
    opts: { rotationDeg?: number; align?: TextAlign; vAlign?: TextVAlign } = {}
  ): void {
    this.add({
      kind: 'text',
      layer,
      x,
      y,
      height: paperHeightMm * this.scale,
      text,
      rotationDeg: opts.rotationDeg ?? 0,
      align: opts.align ?? 'left',
      vAlign: opts.vAlign ?? 'baseline'
    });
  }

  /**
   * Insert a library block (AutoCAD INSERT with attributes). `scale` defaults to the sheet scale, so a plan symbol
   * plots at the same paper size at any drawing scale. Rotation is counter-clockwise degrees.
   */
  insert(block: string, x: number, y: number, rotationDeg = 0, attrs: Record<string, string> = {}, scale: number = this.scale, layer?: string): void {
    if (!(scale > 0)) throw new Error(`DrawingBuilder: block ${block} inserted with scale ${scale}`);
    this.add({ kind: 'insert', layer: layer ?? defaultInsertLayer(block), block, x, y, rotationDeg, scale, attrs: { ...attrs } });
  }

  /** Linear dimension with architectural ticks (layer FP-DIMS). Positive offset = left of p1→p2. */
  dimLinear(x1: number, y1: number, x2: number, y2: number, offsetPaperMm: number, override?: string): void {
    if (Math.hypot(x2 - x1, y2 - y1) < 1e-9) return;
    this.add({ kind: 'dimension', layer: 'FP-DIMS', x1, y1, x2, y2, offset: offsetPaperMm * this.scale, scale: this.scale, ...(override === undefined ? {} : { text: override }) });
  }

  /** Leader with a closed arrowhead at the first point and text at the last point. */
  leader(points: Pt[], text: string | string[], layer = 'FP-ANNO'): void {
    if (points.length < 2) return;
    const s = this.scale;
    this.polyline(layer, points, false);
    const [p0, p1] = points;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dl = Math.hypot(dx, dy);
    if (dl > 1e-9) {
      const ux = dx / dl;
      const uy = dy / dl;
      const bx = p0[0] + ux * 3 * s;
      const by = p0[1] + uy * 3 * s;
      this.solid(layer, [[p0[0], p0[1]], [bx - uy * 0.5 * s, by + ux * 0.5 * s], [bx + uy * 0.5 * s, by - ux * 0.5 * s]]);
    }
    const pe = points[points.length - 1];
    const pp = points[points.length - 2];
    const right = pe[0] - pp[0] >= 0;
    const lines = Array.isArray(text) ? text : [text];
    const pitch = 3.5 * s;
    lines.forEach((t, i) => {
      this.text(layer, pe[0] + (right ? 1 : -1) * 1 * s, pe[1] + ((lines.length - 1) / 2 - i) * pitch, 2.5, t, {
        align: right ? 'left' : 'right',
        vAlign: 'middle'
      });
    });
  }

  /** Level marker: open down-pointing triangle on a level line, "+1.250" text (metres) and optional label. */
  levelMark(x: number, y: number, levelM: number, label?: string): void {
    const s = this.scale;
    const layer = 'FP-LEVL';
    const v = Math.abs(levelM) < 0.0005 ? '±0.000' : `${levelM > 0 ? '+' : '-'}${Math.abs(levelM).toFixed(3)}`;
    const txt = v.replace('±', '%%p');
    this.polyline(layer, [[x, y], [x - 1.5 * s, y + 2.6 * s], [x + 1.5 * s, y + 2.6 * s]], true);
    this.line(layer, x - 5 * s, y, x + 3 * s + Math.max(txt.length, 6) * 1.6 * s, y);
    this.text(layer, x + 2.5 * s, y + 0.8 * s, 2.5, txt, { align: 'left', vAlign: 'bottom' });
    if (label) this.text(layer, x - 2.5 * s, y + 0.8 * s, 2.5, label, { align: 'right', vAlign: 'bottom' });
  }

  /** Equipment / valve tag: 8 mm circle, or a stadium when the text is longer than 4 characters. */
  tag(x: number, y: number, text: string): void {
    const s = this.scale;
    const layer = 'FP-ANNO';
    if (text.length <= 4) {
      this.circle(layer, x, y, 4 * s);
    } else {
      const w = Math.max(8, text.length * 1.9 + 4) * s;
      const r = 3 * s;
      const hw = w / 2 - r;
      this.line(layer, x - hw, y + r, x + hw, y + r);
      this.line(layer, x - hw, y - r, x + hw, y - r);
      this.arc(layer, x - hw, y, r, 90, 270);
      this.arc(layer, x + hw, y, r, 270, 90);
    }
    this.text(layer, x, y, 2.5, text, { align: 'center', vAlign: 'middle' });
  }

  /** Double-line pipe (true outside diameter, mitred bends) with optional centre-line on FP-CNTR. */
  pipe(layer: string, pts: Pt[], odMm: number, centreLine = true): void {
    const p: Pt[] = [];
    for (const q of pts) {
      const last = p[p.length - 1];
      if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-9) p.push([q[0], q[1]]);
    }
    if (p.length < 2) return;
    const half = odMm / 2;
    const nSeg = p.length - 1;
    const dir: Pt[] = [];
    for (let i = 0; i < nSeg; i++) {
      const dx = p[i + 1][0] - p[i][0];
      const dy = p[i + 1][1] - p[i][1];
      const l = Math.hypot(dx, dy);
      dir.push([dx / l, dy / l]);
    }
    const nrm = dir.map(([ux, uy]): Pt => [-uy, ux]);
    for (const side of [1, -1]) {
      const v: Pt[] = [];
      for (let i = 0; i < p.length; i++) {
        if (i === 0) {
          v.push([p[0][0] + nrm[0][0] * half * side, p[0][1] + nrm[0][1] * half * side]);
        } else if (i === p.length - 1) {
          const n = nrm[nSeg - 1];
          v.push([p[i][0] + n[0] * half * side, p[i][1] + n[1] * half * side]);
        } else {
          const na = nrm[i - 1];
          const nb = nrm[i];
          const dot = na[0] * nb[0] + na[1] * nb[1];
          if (1 + dot >= 2 / 9) {
            const k = (half * side) / (1 + dot);
            v.push([p[i][0] + (na[0] + nb[0]) * k, p[i][1] + (na[1] + nb[1]) * k]);
          } else {
            v.push([p[i][0] + na[0] * half * side, p[i][1] + na[1] * half * side]);
          }
        }
      }
      for (let i = 0; i < nSeg; i++) this.line(layer, v[i][0], v[i][1], v[i + 1][0], v[i + 1][1]);
    }
    if (centreLine) {
      for (let i = 0; i < nSeg; i++) this.line('FP-CNTR', p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]);
    }
  }

  /** Section cut: heavy stubs + centre line, view arrows pointing left of x1,y1→x2,y2, letter at both ends. */
  sectionMark(x1: number, y1: number, x2: number, y2: number, letter: string): void {
    const s = this.scale;
    const layer = 'FP-ANNO';
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    this.line('FP-CNTR', x1, y1, x2, y2);
    const stub = Math.min(12 * s, len / 3);
    const ends: [number, number, number][] = [[x1, y1, 1], [x2, y2, -1]];
    for (const [ex, ey, inward] of ends) {
      const ix = ux * inward;
      const iy = uy * inward;
      const w = 0.4 * s;
      this.solid(layer, [
        [ex - nx * w, ey - ny * w],
        [ex + nx * w, ey + ny * w],
        [ex + ix * stub + nx * w, ey + iy * stub + ny * w],
        [ex + ix * stub - nx * w, ey + iy * stub - ny * w]
      ]);
      const tipX = ex + nx * 10 * s;
      const tipY = ey + ny * 10 * s;
      this.line(layer, ex, ey, tipX, tipY);
      const bx = tipX - nx * 3 * s;
      const by = tipY - ny * 3 * s;
      this.solid(layer, [[tipX, tipY], [bx - ny * 0.5 * s, by + nx * 0.5 * s], [bx + ny * 0.5 * s, by - nx * 0.5 * s]]);
      this.text(layer, tipX + nx * 3 * s, tipY + ny * 3 * s, 3.5, letter, { align: 'center', vAlign: 'middle' });
    }
  }

  /** 45° hatch of a rectangle, lines on a global grid so that adjacent hatches align. */
  hatchRect(x: number, y: number, w: number, h: number, spacingPaperMm = 2, layer = 'FP-WALL-HTCH'): void {
    if (w > 0 && h > 0) this.hatch(layer, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], spacingPaperMm * this.scale);
  }

  hatch(layer: string, points: Pt[], spacing: number): void {
    if (spacing > 0 && points.length >= 3) this.add({ kind: 'hatch', layer, points: points.map((p) => [p[0], p[1]] as Pt), spacing });
  }

  /** Table at top-left (x, yTop). Widths/heights in paper mm. Returns total height in model mm. */
  table(
    x: number,
    yTop: number,
    colWidthsPaperMm: number[],
    rows: string[][],
    opts: { rowHeightPaperMm?: number; textHeightPaperMm?: number; title?: string } = {}
  ): number {
    const s = this.scale;
    const layer = 'FP-TABL';
    const rh = (opts.rowHeightPaperMm ?? 6) * s;
    const th = opts.textHeightPaperMm ?? 2.5;
    const cw = colWidthsPaperMm.map((w) => w * s);
    const totalW = cw.reduce((a, b) => a + b, 0);
    const titleH = opts.title ? rh : 0;
    const totalH = titleH + rows.length * rh;
    this.rect(layer, x, yTop - totalH, totalW, totalH);
    if (opts.title) {
      this.line(layer, x, yTop - titleH, x + totalW, yTop - titleH);
      this.text(layer, x + totalW / 2, yTop - titleH / 2, th * 1.2, opts.title, { align: 'center', vAlign: 'middle' });
    }
    const yRows = yTop - titleH;
    for (let r = 1; r < rows.length; r++) {
      this.line(layer, x, yRows - r * rh, x + totalW, yRows - r * rh);
    }
    if (rows.length > 1) {
      // heavier rule under the header row
      this.line(layer, x, yRows - rh - 0.35 * s, x + totalW, yRows - rh - 0.35 * s);
    }
    let cx = x;
    for (let c = 0; c < cw.length - 1; c++) {
      cx += cw[c];
      this.line(layer, cx, yRows, cx, yTop - totalH);
    }
    rows.forEach((row, r) => {
      let colX = x;
      row.forEach((cell, c) => {
        if (c >= cw.length) return;
        if (cell) {
          const hh = fitTextHeight(cell, th, colWidthsPaperMm[c] - 3);
          this.text(layer, colX + 1.5 * s, yRows - r * rh - rh / 2, hh, cell, { align: 'left', vAlign: 'middle' });
        }
        colX += cw[c];
      });
    });
    return totalH;
  }

  bbox(): BBox {
    return entitiesBBox(this.entities);
  }

  build(sheets: SheetInfo[]): Drawing {
    return {
      title: this.title,
      layers: this.layers.map((l) => ({ ...l })),
      entities: separateTexts(this.entities),
      sheets: sheets.map((s) => ({ ...s })),
      blocks: usedBlocks(this.entities)
    };
  }
}
