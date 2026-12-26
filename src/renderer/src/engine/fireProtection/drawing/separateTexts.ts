/** Moves dimension texts and symbol attributes that would sit on other text. Free texts stay where the sheet put them. */
import type { DrawEntity } from './drawingTypes';
import { dimensionLabel, explodeEntity } from './explode';
import { textCorners } from './textBox';

type Pt = [number, number];

/** Separating-axis test of two rotated rectangles, with a small tolerance for touching edges. */
export function cornersOverlap(a: Pt[], b: Pt[], tolerance: number): boolean {
  for (const r of [a, b]) {
    for (const [p, q] of [[r[0], r[1]], [r[1], r[2]]]) {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const ux = (q[0] - p[0]) / l;
      const uy = (q[1] - p[1]) / l;
      const span = (s: Pt[]): Pt => {
        const v = s.map(([x, y]) => x * ux + y * uy);
        return [Math.min(...v), Math.max(...v)];
      };
      const [a0, a1] = span(a);
      const [b0, b1] = span(b);
      if (a1 - tolerance <= b0 || b1 - tolerance <= a0) return false;
    }
  }
  return true;
}

const boxOf = (c: Pt[]): [number, number, number, number] => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of c) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};
/** Text boxes on a grid, so that a box is tested only against those around it. Texts of all sizes are found: a box is listed in every cell it touches. */
class PlacedBoxes {
  private readonly cells = new Map<string, Pt[][]>();
  /** Texts that would fill very many cells. */
  private readonly large: Pt[][] = [];
  private static readonly CELL = 1500;
  private around(c: Pt[], f: (key: string) => boolean): boolean | null {
    const [x0, y0, x1, y1] = boxOf(c).map((v) => Math.floor(v / PlacedBoxes.CELL));
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= 400)) return null;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (f(`${x}|${y}`)) return true;
    return false;
  }
  push(...boxes: Pt[][]): void {
    for (const b of boxes) {
      const put = this.around(b, (k) => { const list = this.cells.get(k); if (list) list.push(b); else this.cells.set(k, [b]); return false; });
      if (put === null) this.large.push(b);
    }
  }
  hits(b: Pt[], tolerance: number): boolean {
    const [x0, y0, x1, y1] = boxOf(b);
    const on = (o: Pt[]): boolean => {
      const q = boxOf(o);
      return q[0] < x1 && q[2] > x0 && q[1] < y1 && q[3] > y0 && cornersOverlap(b, o, tolerance);
    };
    if (this.large.some(on)) return true;
    const near = this.around(b, (k) => this.cells.get(k)?.some(on) ?? false);
    if (near !== null) return near;
    for (const list of this.cells.values()) if (list.some(on)) return true;
    return false;
  }
}

const TRIES = [0, 3, -3, 6, -6, 9, -9].flatMap((textShift) => [{ textShift, textBelow: false }, { textShift, textBelow: true }]);

type Text = Extract<DrawEntity, { kind: 'text' }>;

const textsOf = (e: DrawEntity): Text[] => explodeEntity(e).filter((q): q is Text => q.kind === 'text' && q.text.trim() !== '');

export function separateTexts(entities: readonly DrawEntity[]): DrawEntity[] {
  const taken = new PlacedBoxes();
  const isFree = (boxes: Pt[][], tolerance: number): boolean => !boxes.some((b) => taken.hits(b, tolerance));
  for (const e of entities) if (e.kind === 'text') taken.push(textCorners(e));

  const settled = entities.map((e): DrawEntity => {
    if (e.kind !== 'insert') return e;
    const texts = textsOf(e);
    if (texts.length === 0) return e;
    const tolerance = 0.1 * texts[0].height;
    const a = (texts[0].rotationDeg * Math.PI) / 180;
    const step = texts[0].height * 1.3;
    for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const moved: DrawEntity = k === 0 ? e : { ...e, textShift: [-Math.sin(a) * k * step, Math.cos(a) * k * step] };
      const boxes = textsOf(moved).map(textCorners);
      if (!isFree(boxes, tolerance)) continue;
      taken.push(...boxes);
      return moved;
    }
    taken.push(...texts.map(textCorners));
    return e;
  });

  return settled.map((e) => {
    if (e.kind !== 'dimension') return e;
    for (const t of TRIES) {
      const moved = { ...e, ...(t.textShift ? { textShift: t.textShift } : {}), ...(t.textBelow ? { textBelow: true } : {}) };
      const box = textCorners(dimensionLabel(moved));
      if (!isFree([box], 0.1 * e.scale)) continue;
      taken.push(box);
      return moved;
    }
    taken.push(textCorners(dimensionLabel(e)));
    return e;
  });
}
