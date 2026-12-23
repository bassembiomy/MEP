/**
 * Shared helpers for the FP-101 … FP-105 sheet generators: paper-space mapping, text/tag collision
 * avoidance (Placer), auto-sized tables, wrapped note blocks, wall segmentation and the symbol legend.
 */
import { type DrawingBuilder, entitiesBBox } from './drawingBuilder';
import type { SheetInfo, SymbolCategory, TextAlign, TextVAlign } from './drawingTypes';
import { symbolDef } from './symbolLibrary';
import { measureText } from './textMetrics';
import type { FireDesignResult } from '../fpTypes';


export type Pt = [number, number];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SheetCtx {
  b: DrawingBuilder;
  sheet: SheetInfo;
}

/** Sheet of the fire set: with the design it documents. */
export interface Ctx extends SheetCtx {
  r: FireDesignResult;
}

/** Drawing frame in paper mm (20 mm binding margin, 10 mm elsewhere) and the title block. */
export const FRAME = { x0: 20, y0: 10, x1: 831, y1: 584 };
export const TBLK = { x0: 651, y0: 10, x1: 831, y1: 70 };

/** Paper → model conversion for one sheet. */
export const PX = (c: SheetCtx, v: number): number => c.sheet.originX + v * c.sheet.scale;
export const PY = (c: SheetCtx, v: number): number => c.sheet.originY + v * c.sheet.scale;

/** Approximate text width, identical to the estimate used by the bounding-box tests. */
/** Layout width estimate (upper-case CAD text renders ~0.8 h per character in the SVG preview). */
export const CW = 0.78;
export const textWidth = measureText;

export function textBox(x: number, y: number, h: number, s: string, align: TextAlign, vAlign: TextVAlign, rot = 0): Box {
  const w = textWidth(h, s);
  const x0 = align === 'left' ? 0 : align === 'center' ? -w / 2 : -w;
  const y0 = vAlign === 'middle' ? -h / 2 : vAlign === 'top' ? -h : 0;
  const a = (rot * Math.PI) / 180;
  const co = Math.cos(a);
  const si = Math.sin(a);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [u, v] of [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]) {
    xs.push(x + u * co - v * si);
    ys.push(y + u * si + v * co);
  }
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const contains = (a: Box, p: Pt): boolean => p[0] >= a.x0 && p[0] <= a.x1 && p[1] >= a.y0 && p[1] <= a.y1;
const overlap = (a: Box, b: Box, pad = 0): boolean => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.y0 < b.y1 + pad && a.y1 > b.y0 - pad;

/** Clip a line to a box (Liang-Barsky). */
export function clipLine(p: Pt, q: Pt, b: Box): [Pt, Pt] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  for (const [d, r] of [[-dx, p[0] - b.x0], [dx, b.x1 - p[0]], [-dy, p[1] - b.y0], [dy, b.y1 - p[1]]]) {
    if (d === 0) {
      if (r < 0) return null;
    } else if (d < 0) t0 = Math.max(t0, r / d);
    else t1 = Math.min(t1, r / d);
  }
  return t1 > t0 ? [[p[0] + t0 * dx, p[1] + t0 * dy], [p[0] + t1 * dx, p[1] + t1 * dy]] : null;
}

/** Collision registry: hard obstacles (equipment, text, tags) and soft ones (pipes, which leaders may cross). */
export class Placer {
  readonly hard: Box[] = [];
  readonly soft: Box[] = [];
  readonly fallbacks: string[] = [];
  constructor(
    private readonly c: SheetCtx,
    private bounds: Box
  ) {}

  setBounds(b: Box): void {
    this.bounds = b;
  }

  /**
   * Register the footprint of a block insert (its geometry plus the attributes that will be visible) as an obstacle and
   * return the box. Scale defaults to the sheet scale, like DrawingBuilder.insert.
   */
  addInsert(block: string, x: number, y: number, rotationDeg = 0, attrs: Record<string, string> = {}, scale: number = this.c.sheet.scale, soft = false): Box {
    const bb = entitiesBBox([{ kind: 'insert', layer: 'FP-VALV', block, x, y, rotationDeg, scale, attrs }]);
    const box: Box = { x0: bb.minX, y0: bb.minY, x1: bb.maxX, y1: bb.maxY };
    (soft ? this.soft : this.hard).push(box);
    return box;
  }

  addHard(b: Box): void {
    this.hard.push(b);
  }
  addSoft(b: Box): void {
    this.soft.push(b);
  }
  addRect(x: number, y: number, w: number, h: number, soft = false): void {
    (soft ? this.soft : this.hard).push({ x0: x, y0: y, x1: x + w, y1: y + h });
  }
  free(b: Box, pad = 0, includeSoft = true): boolean {
    if (b.x0 < this.bounds.x0 || b.x1 > this.bounds.x1 || b.y0 < this.bounds.y0 || b.y1 > this.bounds.y1) return false;
    if (this.hard.some((h) => overlap(b, h, pad))) return false;
    if (includeSoft && this.soft.some((h) => overlap(b, h, pad))) return false;
    return true;
  }

  /** Draw text and register its box. */
  text(
    layer: string,
    x: number,
    y: number,
    hPaper: number,
    s: string,
    o: { rotationDeg?: number; align?: TextAlign; vAlign?: TextVAlign; register?: boolean } = {}
  ): Box {
    const { b, sheet } = this.c;
    const h = hPaper * sheet.scale;
    const align = o.align ?? 'left';
    const vAlign = o.vAlign ?? 'baseline';
    const bx = textBox(x, y, h, s, align, vAlign, o.rotationDeg ?? 0);
    b.text(layer, x, y, hPaper, s, { rotationDeg: o.rotationDeg, align, vAlign });
    if (o.register !== false) this.hard.push(bx);
    return bx;
  }

  /**
   * Tag (circle / stadium) with a leader to `anchor`, placed at the nearest free candidate position.
   * `prefer` angles (deg) are tried first at every radius.
   */
  tag(anchor: Pt, text: string, prefer: number[] = [90, 270, 0, 180, 45, 135, 225, 315, 60, 120, 240, 300, 20, 160, 200, 340]): Pt {
    const { b, sheet } = this.c;
    const s = sheet.scale;
    const hw = (text.length <= 4 ? 6 : Math.max(6, text.length * 1.6 + 3)) * s / 2;
    const hh = 3 * s;
    const radii = [6, 8, 10.5, 13, 16, 20, 25, 31, 38, 46, 56].map((k) => k * s);
    for (const rad of radii) {
      for (const ang of prefer) {
        const a = (ang * Math.PI) / 180;
        const cx = anchor[0] + Math.cos(a) * rad;
        const cy = anchor[1] + Math.sin(a) * rad;
        const box: Box = { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
        if (!this.free(box, 0.6 * s)) continue;
        // leader must not cross hard obstacles
        let ok = true;
        const steps = 14;
        for (let i = 2; i < steps; i++) {
          const t = i / steps;
          const px = anchor[0] + (cx - anchor[0]) * t;
          const py = anchor[1] + (cy - anchor[1]) * t;
          const pb: Box = { x0: px - 0.2 * s, y0: py - 0.2 * s, x1: px + 0.2 * s, y1: py + 0.2 * s };
          if (this.hard.some((h) => overlap(pb, h) && !contains(h, anchor)) && !overlap(pb, box)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        // draw
        const dx = cx - anchor[0];
        const dy = cy - anchor[1];
        const dl = Math.hypot(dx, dy);
        const ux = dx / dl;
        const uy = dy / dl;
        // end of the leader on the tag outline (approximate by the box edge along the ray)
        const tEdge = Math.min(hw / Math.max(Math.abs(ux), 1e-9), hh / Math.max(Math.abs(uy), 1e-9));
        const edge = text.length <= 4 ? hh : tEdge;
        b.line('FP-ANNO', anchor[0], anchor[1], cx - ux * edge, cy - uy * edge);
        b.circle('FP-ANNO', anchor[0], anchor[1], 0.45 * s);
        drawTag(b, cx, cy, text, s);
        this.hard.push(box);
        return [cx, cy];
      }
    }
    // fallback: tag right on the anchor (should not happen)
    this.fallbacks.push(text);
    drawTag(b, anchor[0], anchor[1] + 5 * s, text, s);
    return anchor;
  }

  /** Centered multi-line text block at the first free candidate centre; returns true when placed. */
  block(lines: string[], hPaper: number, centres: Pt[], align: TextAlign = 'center'): boolean {
    const { sheet } = this.c;
    const h = hPaper * sheet.scale;
    const pitch = h * 1.45;
    const w = Math.max(...lines.map((l) => textWidth(h, l)));
    const bh = lines.length * pitch;
    for (const [cx, cy] of centres) {
      const x0 = align === 'center' ? cx - w / 2 : align === 'left' ? cx : cx - w;
      const box: Box = { x0, y0: cy - bh / 2, x1: x0 + w, y1: cy + bh / 2 };
      if (!this.free(box, 0.4 * sheet.scale, false)) continue;
      lines.forEach((t, i) => this.text('FP-ANNO', cx, cy + bh / 2 - pitch * (i + 0.5), hPaper, t, { align, vAlign: 'middle', register: false }));
      this.hard.push(box);
      return true;
    }
    return false;
  }

  /**
   * Leader + multi-line text. Tries placing the text block at several offsets around `anchor`.
   * Returns the text box.
   */
  callout(anchor: Pt, lines: string[], hPaper = 2.5, prefer: number[] = [90, 45, 135, 0, 180, 270, 315, 225]): Box | null {
    const { b, sheet } = this.c;
    const s = sheet.scale;
    const h = hPaper * s;
    const pitch = h * 1.4;
    const w = Math.max(...lines.map((l) => textWidth(h, l)));
    const bh = lines.length * pitch;
    for (const rad of [10, 14, 19, 25, 32, 40, 50, 62, 76].map((k) => k * s)) {
      for (const ang of prefer) {
        const a = (ang * Math.PI) / 180;
        const ex = anchor[0] + Math.cos(a) * rad;
        const ey = anchor[1] + Math.sin(a) * rad;
        const right = Math.cos(a) >= -0.01;
        const box: Box = right
          ? { x0: ex + 0.8 * s, y0: ey - bh / 2, x1: ex + 0.8 * s + w, y1: ey + bh / 2 }
          : { x0: ex - 0.8 * s - w, y0: ey - bh / 2, x1: ex - 0.8 * s, y1: ey + bh / 2 };
        if (!this.free(box, 0.5 * s)) continue;
        let ok = true;
        for (let i = 2; i < 14; i++) {
          const t = i / 14;
          const px = anchor[0] + (ex - anchor[0]) * t;
          const py = anchor[1] + (ey - anchor[1]) * t;
          const pb: Box = { x0: px - 0.2 * s, y0: py - 0.2 * s, x1: px + 0.2 * s, y1: py + 0.2 * s };
          if (this.hard.some((q) => overlap(pb, q) && !contains(q, anchor))) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        arrowLine(b, anchor, [ex, ey], s);
        lines.forEach((t, i) => {
          this.text('FP-ANNO', right ? ex + 1 * s : ex - 1 * s, ey + bh / 2 - pitch * (i + 0.5), hPaper, t, {
            align: right ? 'left' : 'right',
            vAlign: 'middle',
            register: false
          });
        });
        this.hard.push(box);
        return box;
      }
    }
    return null;
  }
}

/** Collision boxes (text + dimension line) of a linear dimension drawn with DrawingBuilder.dimLinear. */
export function dimBoxes(s: number, x1: number, y1: number, x2: number, y2: number, offPaper: number, text: string): Box[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l = Math.hypot(dx, dy) || 1;
  const nx = -dy / l;
  const ny = dx / l;
  const off = offPaper * s;
  const ax = x1 + nx * off;
  const ay = y1 + ny * off;
  const bx = x2 + nx * off;
  const by = y2 + ny * off;
  const hw = textWidth(2.5 * s, text) / 2 + 0.5 * s;
  const th = 3.4 * s;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const cx = (ax + bx) / 2;
  const cy = (ay + by) / 2;
  const t: Box = horizontal
    ? { x0: cx - hw, x1: cx + hw, y0: cy - th * 0.3, y1: cy + th }
    : { x0: cx - th, x1: cx + th * 0.3, y0: cy - hw, y1: cy + hw };
  const ln: Box = { x0: Math.min(ax, bx) - 0.5 * s, x1: Math.max(ax, bx) + 0.5 * s, y0: Math.min(ay, by) - 0.5 * s, y1: Math.max(ay, by) + 0.5 * s };
  return [t, ln];
}

/** Compact tag: 6 mm circle (or stadium for long text) with 2 mm text (paper). */
export function drawTag(b: DrawingBuilder, x: number, y: number, text: string, s: number): void {
  const layer = 'FP-ANNO';
  if (text.length <= 4) b.circle(layer, x, y, 3 * s);
  else {
    const w = Math.max(6, text.length * 1.6 + 3) * s;
    const r = 3 * s;
    const hw = w / 2 - r;
    b.line(layer, x - hw, y + r, x + hw, y + r);
    b.line(layer, x - hw, y - r, x + hw, y - r);
    b.arc(layer, x - hw, y, r, 90, 270);
    b.arc(layer, x + hw, y, r, 270, 90);
  }
  b.text(layer, x, y, 2, text, { align: 'center', vAlign: 'middle' });
}

/** Leader line with a closed arrowhead at p0 (no text). */
export function arrowLine(b: DrawingBuilder, p0: Pt, p1: Pt, s: number, layer = 'FP-ANNO'): void {
  b.line(layer, p0[0], p0[1], p1[0], p1[1]);
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dl = Math.hypot(dx, dy);
  if (dl < 4 * s) return;
  const ux = dx / dl;
  const uy = dy / dl;
  const bx = p0[0] + ux * 3 * s;
  const by = p0[1] + uy * 3 * s;
  b.solid(layer, [[p0[0], p0[1]], [bx - uy * 0.5 * s, by + ux * 0.5 * s], [bx + uy * 0.5 * s, by - ux * 0.5 * s]]);
}

/** Remove the holes from [a,b]; returns the remaining intervals. */
export function splitInterval(a: number, b: number, holes: [number, number][]): [number, number][] {
  let segs: [number, number][] = [[a, b]];
  for (const [h0, h1] of holes) {
    const next: [number, number][] = [];
    for (const [s0, s1] of segs) {
      if (h1 <= s0 || h0 >= s1) next.push([s0, s1]);
      else {
        if (h0 > s0) next.push([s0, h0]);
        if (h1 < s1) next.push([h1, s1]);
      }
    }
    segs = next;
  }
  return segs;
}

/** Greedy wrap into lines of at most `maxChars` characters. */
export const wrapText = (s: string, maxChars: number): string[] => wrapWords(s, (t) => t.length <= maxChars);
/** Lines not wider than `width` at text height th, and never longer than is comfortable to read (a DXF text holds 250 characters). */
export const wrapToWidth = (s: string, width: number, th: number): string[] => wrapWords(s, (t) => t.length <= 160 && textWidth(th, t) <= width);

function wrapWords(s: string, fits: (line: string) => boolean): string[] {
  const words = s.split(/\s+/);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (fits(cur + ' ' + w)) cur += ' ' + w;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export interface TableOpts {
  title?: string;
  th?: number;
  /** First row is a header (heavier rule below). Default true. */
  header?: boolean;
  /** Minimum column widths (paper mm). */
  minCols?: number[];
  /** Right-align numeric-looking columns. */
  alignRight?: boolean[];
}

/** Column widths (paper mm) that fit the longest line of each column. */
export function autoCols(rows: string[][], th: number, minCols: number[] = []): number[] {
  const n = Math.max(...rows.map((r) => r.length));
  const cols: number[] = [];
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (const r of rows) for (const ln of (r[i] ?? '').split('\n')) m = Math.max(m, textWidth(th, ln));
    cols.push(Math.max(minCols[i] ?? 0, m + 3.2));
  }
  return cols;
}

/** Paper size of a table without drawing it (same metrics as drawTable). */
export function measureTable(cols: number[], rows: string[][], o: TableOpts = {}): { w: number; h: number } {
  const th = o.th ?? 2.5;
  const lineH = th * 1.3;
  const pad = 1.4;
  const h = rows.reduce((a, r) => a + Math.max(1, ...r.map((cell) => cell.split('\n').length)) * lineH + pad * 2, 0) + (o.title ? th * 2.6 : 0);
  return { w: cols.reduce((a, v) => a + v, 0), h };
}

/**
 * Table at paper position (xP, yTopP) with multi-line cells. Returns the paper size.
 * Layer FP-TABL, text height `th` paper mm (≥ 2.0).
 */
export function drawTable(c: SheetCtx, xP: number, yTopP: number, cols: number[], rows: string[][], o: TableOpts = {}): { w: number; h: number } {
  const { b, sheet } = c;
  const s = sheet.scale;
  const th = o.th ?? 2.5;
  const layer = 'FP-TABL';
  const lineH = th * 1.3;
  const pad = 1.4;
  const rowH = rows.map((r) => Math.max(1, ...r.map((cell) => cell.split('\n').length)) * lineH + pad * 2);
  const titleH = o.title ? th * 2.6 : 0;
  const totalW = cols.reduce((a, v) => a + v, 0);
  const totalH = titleH + rowH.reduce((a, v) => a + v, 0);
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  b.rect(layer, X(xP), Y(yTopP - totalH), totalW * s, totalH * s);
  if (o.title) {
    b.line(layer, X(xP), Y(yTopP - titleH), X(xP + totalW), Y(yTopP - titleH));
    b.text(layer, X(xP + totalW / 2), Y(yTopP - titleH / 2), th * 1.15, o.title, { align: 'center', vAlign: 'middle' });
  }
  let y = yTopP - titleH;
  rows.forEach((r, ri) => {
    const h = rowH[ri];
    if (ri > 0) b.line(layer, X(xP), Y(y), X(xP + totalW), Y(y));
    let x = xP;
    r.forEach((cell, ci) => {
      const lines = cell.split('\n');
      const right = o.alignRight?.[ci] && !(o.header !== false && ri === 0);
      lines.forEach((ln, li) => {
        if (!ln) return;
        const ty = y - pad - li * lineH - lineH / 2;
        b.text(layer, X(right ? x + cols[ci] - 1.4 : x + 1.4), Y(ty), th, ln, {
          align: right ? 'right' : 'left',
          vAlign: 'middle'
        });
      });
      x += cols[ci];
    });
    y -= h;
  });
  // column rules
  let cx = xP;
  for (let i = 0; i < cols.length - 1; i++) {
    cx += cols[i];
    b.line(layer, X(cx), Y(yTopP - titleH), X(cx), Y(yTopP - totalH));
  }
  if (o.header !== false && rows.length > 1) {
    const yh = yTopP - titleH - rowH[0];
    b.line(layer, X(xP), Y(yh - 0.3), X(xP + totalW), Y(yh - 0.3));
  }
  return { w: totalW, h: totalH };
}

export interface Tbl {
  title: string;
  cols: number[];
  rows: string[][];
  th: number;
  align?: boolean[];
}

/** Does a block (paper mm, x left, top edge) stay in the frame and clear of the title block? */
export const fitsSheet = (x: number, top: number, w: number, h: number): boolean =>
  x + w <= FRAME.x1 - 2 && top - h >= 14 && (x + w <= TBLK.x0 - 3 || top - h >= TBLK.y1 + 3);

/** Draws tables in shelves, tallest first; `nextPage` starts a continuation sheet. Returns the last sheet and the free height on it. */
export function packTables<C extends SheetCtx>(c: C, tables: Tbl[], nextPage: () => C, top = 574): { page: C; y: number } {
  const X0 = 28;
  const TOP = 574;
  const gap = 6;
  let page = c;
  let y = top;
  let remaining = tables.map((t) => ({ t, m: measureTable(t.cols, t.rows, { title: t.title, th: t.th }) })).sort((p, q) => q.m.h - p.m.h);
  while (remaining.length) {
    let x = X0;
    let shelfH = 0;
    const put = (q: (typeof remaining)[number]): void => {
      drawTable(page, x, y, q.t.cols, q.t.rows, { title: q.t.title, th: q.t.th, alignRight: q.t.align });
      shelfH = Math.max(shelfH, q.m.h);
      x += q.m.w + gap;
      remaining = remaining.filter((o) => o !== q);
    };
    for (;;) {
      const q = remaining.find((o) => fitsSheet(x, y, o.m.w, o.m.h));
      if (!q) break;
      put(q);
    }
    if (shelfH > 0) y -= shelfH + gap;
    else if (y < TOP) {
      page = nextPage();
      y = TOP;
    } else put(remaining[0]); // larger than a whole sheet
  }
  return { page, y };
}

/** Numbered, wrapped notes block (paper coordinates). Returns paper height. */
export function drawNotes(c: SheetCtx, xP: number, yTopP: number, widthP: number, title: string, notes: string[], th = 2.5, startNo = 0): number {
  const { b } = c;
  const wrap = (n: string): string[] => wrapToWidth(n, Math.min(widthP, FRAME.x1 - 1.5 - xP) - 8, th);
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  b.text('FP-ANNO', X(xP), Y(yTopP - th), th * 1.35, title, { vAlign: 'middle' });
  b.line('FP-ANNO', X(xP), Y(yTopP - th * 2), X(xP + Math.min(widthP, textWidth(th * 1.35, title) + 4)), Y(yTopP - th * 2));
  let y = yTopP - th * 3.2;
  const lh = th * 1.45;
  notes.forEach((n, i) => {
    const lines = wrap(n);
    b.text('FP-ANNO', X(xP), Y(y), th, `${startNo + i + 1}.`, { vAlign: 'middle' });
    lines.forEach((ln, li) => {
      b.text('FP-ANNO', X(xP + 7), Y(y - li * lh), th, ln, { vAlign: 'middle' });
    });
    y -= lines.length * lh + 0.6 * th;
  });
  return yTopP - y;
}

/** Sheet / view title with a sub-title and an underline, left aligned at xLeft. */
export function sheetTitle(c: SheetCtx, xLeft: number, yP: number, title: string, sub: string): void {
  const { b } = c;
  const hT = 7;
  const hS = 3.5;
  const x = Math.max(xLeft, FRAME.x0 + 4);
  b.text('FP-ANNO', PX(c, x), PY(c, yP), hT, title, { vAlign: 'middle' });
  b.text('FP-ANNO', PX(c, x), PY(c, yP - 9), hS, sub, { vAlign: 'middle' });
  b.line('FP-ANNO', PX(c, x), PY(c, yP - 5), PX(c, x + Math.max(textWidth(hT, title), textWidth(hS, sub))), PY(c, yP - 5));
}

/** Predicted height of drawNotes (paper mm). */
export function notesHeight(xP: number, widthP: number, notes: string[], th = 2.5): number {
  const wrap = (n: string): string[] => wrapToWidth(n, Math.min(widthP, FRAME.x1 - 1.5 - xP) - 8, th);
  const lh = th * 1.45;
  let y = th * 3.2;
  for (const n of notes) y += wrap(n).length * lh + 0.6 * th;
  return y;
}

/** Scale at which a block fits a legend cell: true sheet size, or smaller for large equipment symbols. */
export function legendScale(block: string, sheetScale: number, maxW = 18, maxH = 9): number {
  const bb = entitiesBBox([{ kind: 'insert', layer: 'FP-ANNO', block, x: 0, y: 0, rotationDeg: 0, scale: 1, attrs: {} }]);
  // HVAC and plumbing blocks are drawn about 1 mm wide and inserted at their real width: in a legend they fill the box
  if (/^[MP]-/.test(block)) return sheetScale * 0.75 * Math.min(maxW / (bb.maxX - bb.minX), maxH / (bb.maxY - bb.minY));
  return sheetScale * Math.min(1, maxW / Math.max(bb.maxX - bb.minX, 1e-6), maxH / Math.max(bb.maxY - bb.minY, 1e-6));
}

const LEGEND_ORDER: SymbolCategory[] = ['head', 'valve', 'device', 'fitting', 'equipment'];
/** Blocks shown on every pump room sheet legend even when the sheet draws them as true-size geometry rather than inserts. */
const LEGEND_ALWAYS = ['FP-FIT-RED-ECC', 'FP-FIT-RED-CON'];

/** Non-annotation library blocks inserted on a sheet so far, in legend order (category, then name). */
export function sheetBlocks(c: SheetCtx): string[] {
  const sh = c.sheet;
  const x1 = sh.originX + sh.paperWidthMm * sh.scale;
  const y1 = sh.originY + sh.paperHeightMm * sh.scale;
  const names = new Set<string>();
  for (const e of c.b.entities) {
    if (e.kind === 'insert' && e.x >= sh.originX && e.x <= x1 && e.y >= sh.originY && e.y <= y1) names.add(e.block);
  }
  return sortBlocks([...names]);
}

/** Library order for a legend: category (heads, valves, devices, fittings, equipment), then name; annotation blocks left out. */
export function sortBlocks(names: string[]): string[] {
  return names
    .map((n) => symbolDef(n))
    .filter((d) => d.category !== 'annotation')
    .sort((a, b) => LEGEND_ORDER.indexOf(a.category) - LEGEND_ORDER.indexOf(b.category) || a.name.localeCompare(b.name))
    .map((d) => d.name);
}

/** Legend text of a block: the library label without its trailing parenthesis, wrapped to `maxChars`. */
export function legendLabel(block: string, maxChars: number): string[] {
  const label = symbolDef(block).label.replace(/\s*\(.*\)\s*$/, '');
  return wrapText(label, maxChars);
}

export interface LegendOpts {
  /** Line type rows (layer, label). Default: the pump room piping layers. */
  lines?: [string, string][];
  /** Additional rows after the blocks. */
  extra?: { label: string; draw: (x: number, y: number) => void }[];
  /** Blocks to list; default: those inserted on the sheet so far plus the reducers. */
  blocks?: string[];
}

const PUMP_LEGEND_LINES: [string, string][] = [
  ['FP-PIPE-SUCT', 'SUCTION PIPING'],
  ['FP-PIPE-DISC', 'DISCHARGE PIPING / HEADER'],
  ['FP-PIPE-TEST', 'TEST / FLOW-METER / RELIEF RETURN'],
  ['FP-PIPE-JCKY', 'JOCKEY PUMP PIPING'],
  ['FP-PIPE-DRAN', 'DRAIN / INDIRECT WASTE'],
  ['FP-PIPE-SENS', 'PRESSURE SENSING LINE'],
  ['FP-FUEL', 'DIESEL FUEL / EXHAUST'],
  ['FP-HIDN', 'HIDDEN / BELOW FLOOR / WORKING SPACE']
];

/**
 * Symbol legend in a framed box: the library blocks the sheet itself uses (drawn as inserts, label from the library),
 * then its line types. Call it after the sheet's symbols are drawn. Returns paper size.
 */
export function drawSymbolLegend(c: SheetCtx, xP: number, yTopP: number, colW = 100, o: LegendOpts = {}): { w: number; h: number } {
  const { b, sheet } = c;
  const s = sheet.scale;
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  const blocks = o.blocks ?? sortBlocks([...new Set([...sheetBlocks(c), ...LEGEND_ALWAYS])]);
  const lines = o.lines ?? PUMP_LEGEND_LINES;
  const th = 2.2;
  const maxChars = Math.max(12, Math.floor((colW - 22) / (CW * th)));
  type Row = { label: string[]; draw: (x: number, y: number) => void };
  const all: Row[] = [];
  for (const blk of blocks) all.push({ label: legendLabel(blk, maxChars), draw: (x, y) => {
    // centred on its row whatever its insertion point
    const attrs = { TAG: '', SIZE: '', MODEL: '', REMARKS: '' };
    const scale = legendScale(blk, s, 18, 7.5);
    const bb = entitiesBBox([{ kind: 'insert', layer: 'FP-VALV', block: blk, x: 0, y: 0, rotationDeg: 0, scale, attrs }]);
    b.insert(blk, x - (bb.minX + bb.maxX) / 2, y - (bb.minY + bb.maxY) / 2, 0, attrs, scale);
  } });
  for (const x of o.extra ?? []) all.push({ label: wrapText(x.label, maxChars), draw: x.draw });
  for (const [layer, label] of lines) {
    all.push({
      label: wrapText(label, maxChars),
      draw: (x, y) => {
        if (layer === 'FP-HIDN' || layer === 'FP-PIPE-SENS' || layer === 'FP-FUEL' || layer === 'FP-PIPE-DRAN' || layer === 'FP-REMOTE') b.line(layer, x - 8 * s, y, x + 8 * s, y);
        else b.pipe(layer, [[x - 8 * s, y], [x + 8 * s, y]], 1.6 * s, false);
      }
    });
  }
  const rowH = 9;
  const colRows = Math.ceil(all.length / 2);
  const w = colW * 2 + 4;
  const h = 9 + colRows * rowH + 2;
  b.rect('FP-TABL', X(xP), Y(yTopP - h), w * s, h * s);
  b.text('FP-ANNO', X(xP + 3), Y(yTopP - 4.5), 2.5 * 1.35, 'LEGEND', { vAlign: 'middle' });
  b.line('FP-TABL', X(xP), Y(yTopP - 9), X(xP + w), Y(yTopP - 9));
  all.forEach((it, i) => {
    const col = i < colRows ? 0 : 1;
    const row = i % colRows;
    const x0 = xP + 2 + col * colW;
    const y = yTopP - 9 - rowH * (row + 0.5);
    it.draw(X(x0 + 10), Y(y));
    const lh = th * 1.2;
    it.label.slice(0, 2).forEach((ln, li, arr) => b.text('FP-ANNO', X(x0 + 20), Y(y + ((arr.length - 1) / 2 - li) * lh), th, ln, { vAlign: 'middle' }));
  });
  return { w, h };
}
