import type { DrawEntity } from './drawingTypes';
import { measureText } from './textMetrics';

/** The four corners of a text entity, counter-clockwise from its lower left. */
export function textCorners(e: Extract<DrawEntity, { kind: 'text' }>): [number, number][] {
  const w = measureText(e.height, e.text);
  const x0 = e.align === 'left' ? 0 : e.align === 'center' ? -w / 2 : -w;
  const y0 = e.vAlign === 'middle' ? -e.height / 2 : e.vAlign === 'top' ? -e.height : 0;
  const a = (e.rotationDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [[x0, y0], [x0 + w, y0], [x0 + w, y0 + e.height], [x0, y0 + e.height]].map(([u, v]) => [e.x + u * c - v * s, e.y + u * s + v * c]);
}
