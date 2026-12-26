/** Dimension, hatch and insert entities as plain lines and text: the preview, extents and the DXF *D blocks use it. */
import type { DrawEntity } from './drawingTypes';
import { expandInsert } from './symbolLibrary';

export type DimensionEntity = Extract<DrawEntity, { kind: 'dimension' }>;
export type HatchEntity = Extract<DrawEntity, { kind: 'hatch' }>;
type Text = Extract<DrawEntity, { kind: 'text' }>;

export const DIM = { textHeight: 2.5, textGap: 0.75, extensionOffset: 1, extensionBeyond: 2, lineBeyond: 1, tick: 1.5 * Math.SQRT1_2 } as const;

export const dimensionText = (e: DimensionEntity): string => e.text ?? String(Math.round(Math.hypot(e.x2 - e.x1, e.y2 - e.y1)));

export function dimensionLabel(e: DimensionEntity): Text {
  const dx = e.x2 - e.x1;
  const dy = e.y2 - e.y1;
  const len = Math.hypot(dx, dy);
  const nx = -dy / len;
  const ny = dx / len;
  // text runs with the line, always readable from the bottom or the right of the sheet
  let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  let up = 1;
  if (ang > 90 + 1e-9 || ang <= -90 + 1e-9) {
    ang += ang > 0 ? -180 : 180;
    up = -1;
  }
  const s = e.scale;
  const away = (DIM.textGap + DIM.textHeight / 2) * s * up * (e.textBelow ? -1 : 1);
  const along = (e.textShift ?? 0) * s;
  return {
    kind: 'text', layer: e.layer, height: DIM.textHeight * s, text: dimensionText(e), rotationDeg: ang, align: 'center', vAlign: 'middle',
    x: (e.x1 + e.x2) / 2 + nx * (e.offset + away) + (dx / len) * along,
    y: (e.y1 + e.y2) / 2 + ny * (e.offset + away) + (dy / len) * along
  };
}

function explodeDimension(e: DimensionEntity): DrawEntity[] {
  const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
  const ux = (e.x2 - e.x1) / len;
  const uy = (e.y2 - e.y1) / len;
  const nx = -uy;
  const ny = ux;
  const s = e.scale;
  const side = e.offset < 0 ? -1 : 1;
  const out: DrawEntity[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number): void => void out.push({ kind: 'line', layer: e.layer, x1, y1, x2, y2 });
  const from = side * DIM.extensionOffset * s;
  const to = e.offset + side * DIM.extensionBeyond * s;
  const ends = [[e.x1, e.y1], [e.x2, e.y2]].map(([x, y]) => {
    line(x + nx * from, y + ny * from, x + nx * to, y + ny * to);
    return [x + nx * e.offset, y + ny * e.offset];
  });
  const [a, b] = ends;
  const over = DIM.lineBeyond * s;
  line(a[0] - ux * over, a[1] - uy * over, b[0] + ux * over, b[1] + uy * over);
  const t = DIM.tick * s;
  for (const [x, y] of ends) line(x - (ux + nx) * t, y - (uy + ny) * t, x + (ux + nx) * t, y + (uy + ny) * t);
  out.push(dimensionLabel(e));
  return out;
}

/** 45° lines on a global grid, clipped to the polygon (even-odd). */
function explodeHatch(e: HatchEntity): DrawEntity[] {
  const step = e.spacing * Math.SQRT2;
  const ks = e.points.map(([x, y]) => y - x);
  const out: DrawEntity[] = [];
  for (let k = Math.ceil(Math.min(...ks) / step); k <= Math.max(...ks) / step; k++) {
    const c = k * step;
    const xs: number[] = [];
    e.points.forEach(([x1, y1], i) => {
      const [x2, y2] = e.points[(i + 1) % e.points.length];
      const f1 = y1 - x1 - c;
      const f2 = y2 - x2 - c;
      if (f1 < 0 !== f2 < 0) xs.push(x1 + (f1 / (f1 - f2)) * (x2 - x1));
    });
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1] - xs[i] > 1e-6) out.push({ kind: 'line', layer: e.layer, x1: xs[i], y1: xs[i] + c, x2: xs[i + 1], y2: xs[i + 1] + c });
    }
  }
  return out;
}

export function explodeEntity(e: DrawEntity): DrawEntity[] {
  switch (e.kind) {
    case 'insert':
      return expandInsert(e);
    case 'dimension':
      return explodeDimension(e);
    case 'hatch':
      return explodeHatch(e);
    default:
      return [e];
  }
}
