/** Places canvas labels so that none covers another label or a symbol. Pure geometry, no Konva. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelRequest {
  id: string;
  lines: string[];
  color: string;
  /** Text height in drawing units. */
  fontSize: number;
  /** Centre positions to try, best first. */
  anchors: { x: number; y: number }[];
  /** Lower number is placed first. */
  priority: number;
  /** Point the label belongs to: a leader is drawn to it. */
  leaderTo?: { x: number; y: number };
}

export interface PlacedLabel extends Rect {
  request: LabelRequest;
}

const CHAR_WIDTH = 0.6;
export const LINE_HEIGHT = 1.2;

export function labelSize(lines: string[], fontSize: number): { w: number; h: number } {
  const chars = Math.max(1, ...lines.map((l) => l.length));
  return { w: (chars * CHAR_WIDTH + 0.6) * fontSize, h: (lines.length * LINE_HEIGHT + 0.3) * fontSize };
}

export const rectsOverlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** A label with no free position is left out; it comes back when the user zooms in and labels take less room. */
export function placeLabels(requests: readonly LabelRequest[], obstacles: readonly Rect[]): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const order = requests.map((r, i) => ({ r, i })).sort((a, b) => a.r.priority - b.r.priority || a.i - b.i);
  for (const { r } of order) {
    const { w, h } = labelSize(r.lines, r.fontSize);
    for (const a of r.anchors) {
      const box = { x: a.x - w / 2, y: a.y - h / 2, w, h };
      if (obstacles.some((o) => rectsOverlap(box, o)) || placed.some((p) => rectsOverlap(box, p))) continue;
      placed.push({ ...box, request: r });
      break;
    }
  }
  return placed;
}
