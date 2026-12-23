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

const TRIES = [0, 3, -3, 6, -6, 9, -9].flatMap((textShift) => [{ textShift, textBelow: false }, { textShift, textBelow: true }]);

type Text = Extract<DrawEntity, { kind: 'text' }>;

const textsOf = (e: DrawEntity): Text[] => explodeEntity(e).filter((q): q is Text => q.kind === 'text' && q.text.trim() !== '');

export function separateTexts(entities: readonly DrawEntity[]): DrawEntity[] {
  const taken: Pt[][] = [];
  const isFree = (boxes: Pt[][], tolerance: number): boolean => !boxes.some((b) => taken.some((o) => cornersOverlap(b, o, tolerance)));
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
