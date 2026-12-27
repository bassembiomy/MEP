/** Test helper: pairs of texts of a sheet set that cover each other. */
import { cornersOverlap } from '../fireProtection/drawing/separateTexts';
import type { Drawing, DrawEntity } from '../fireProtection/drawing/drawingTypes';
import { explodeEntity } from '../fireProtection/drawing/explode';
import { textCorners } from '../fireProtection/drawing/textBox';
import { measureText } from '../fireProtection/drawing/textMetrics';

type Text = Extract<DrawEntity, { kind: 'text' }>;

export function textCollisions(d: Drawing): string[] {
  const out: string[] = [];
  for (const s of d.sheets) {
    const x1 = s.originX + s.paperWidthMm * s.scale;
    const texts = d.entities.flatMap(explodeEntity).filter((e): e is Text => e.kind === 'text' && e.text.trim() !== '' && e.x >= s.originX && e.x <= x1);
    const boxes = texts.map((t) => ({ t, c: textCorners(t), r: measureText(t.height, t.text) + t.height }));
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        if (Math.hypot(a.t.x - b.t.x, a.t.y - b.t.y) > a.r + b.r) continue;
        if (cornersOverlap(a.c, b.c, 0.3 * s.scale)) out.push(`${s.number}: "${a.t.text}" / "${b.t.text}"`);
      }
    });
  }
  return out;
}
