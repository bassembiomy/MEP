/**
 * Architectural background of a level drawing for the fire plans: walls and columns, the other visible linework (doors,
 * stairs, furniture), and the structural grid read from the file (lines with a labelled bubble, or lines on a grid
 * layer). Nothing is invented: a file without a grid gives no axes. All coordinates in drawing units.
 */
import type { DxfEntity } from '../../../store/projectStore';
import type { LevelDrawing } from '../project/fireProjectTypes';
import type { Box } from './sheetKit';

export interface PlanAxis {
  /** Bubble text, '' when the file has none. */
  label: string;
  /** x of a vertical axis, y of a horizontal one. */
  at: number;
}

export interface ArchBackground {
  /** Part of the drawing that belongs to this level (one file often holds several plans side by side). */
  area: Box;
  walls: number[][];
  other: number[][];
  circles: { x: number; y: number; r: number }[];
  axesX: PlanAxis[];
  axesY: PlanAxis[];
  /** Part of the linework was left out because the file is too large. */
  reduced: boolean;
}

const MAX_POINTS = 60000;
const SKIP = /hatch|patt|dim|defpoint|vport|viewport|title|border|rev(ision)?s?$/i;
const WALL = /wall|mur|muro|column|(^|[^a-z])cols?([^a-z]|$)|حائط|حوائط|أعمدة|اعمدة/i;
const GRID = /(^|[^a-z])(grids?|gridlines?|axis|axes)([^a-z]|$)|محاور|محور/i;
const LABEL = /^([A-Z]{1,2}|\d{1,3})(['.]?\d{0,2})?$/i;

/** Vertices of a line or polyline; a LINE keeps its first point in x, y. */
export function linePoints(e: DxfEntity): number[] | null {
  if (e.type === 'LINE') return e.points && e.points.length >= 2 ? [e.x ?? 0, e.y ?? 0, e.points[0], e.points[1]] : null;
  return (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.points && e.points.length >= 4 ? e.points : null;
}

export function boxOf(lists: readonly number[][]): Box | null {
  const b: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const q of lists) {
    for (let i = 0; i + 1 < q.length; i += 2) {
      b.x0 = Math.min(b.x0, q[i]);
      b.x1 = Math.max(b.x1, q[i]);
      b.y0 = Math.min(b.y0, q[i + 1]);
      b.y1 = Math.max(b.y1, q[i + 1]);
    }
  }
  return Number.isFinite(b.x0) ? b : null;
}

const touches = (a: Box, b: Box, gap: number): boolean => a.x0 <= b.x1 + gap && a.x1 >= b.x0 - gap && a.y0 <= b.y1 + gap && a.y1 >= b.y0 - gap;
const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/** `content`: outlines of rooms, stairs and pipes, which are on this level for certain. */
export function archBackground(d: LevelDrawing, content: readonly number[][]): ArchBackground {
  const m = 1 / d.metresPerUnit; // drawing units per metre
  const hidden = new Set(d.layers.filter((l) => !l.visible).map((l) => l.name));
  const all = d.entities.filter((e) => !hidden.has(e.layer || '0') && !SKIP.test(e.layer || '0'));
  const isGrid = (e: DxfEntity): boolean => GRID.test(e.layer || '0');

  // ── grid ──
  const texts = all.filter((e) => (e.type === 'TEXT' || e.type === 'MTEXT') && e.text && LABEL.test(e.text.trim()) && e.x !== undefined && e.y !== undefined);
  const bubbles: { x: number; y: number; r: number; label: string; e: DxfEntity }[] = [];
  for (const e of all) {
    if (e.type !== 'CIRCLE' || !e.radius || e.radius < 0.1 * m || e.radius > 2 * m) continue;
    const t = texts.find((q) => Math.hypot(q.x! - e.x!, q.y! - e.y!) <= e.radius!);
    if (t) bubbles.push({ x: e.x!, y: e.y!, r: e.radius, label: t.text!.trim().toUpperCase(), e });
  }
  type Raw = { vertical: boolean; at: number; a: number; b: number; label: string };
  const raw: Raw[] = [];
  const gridEntities = new Set<DxfEntity>(bubbles.map((q) => q.e));
  for (const e of all) {
    const q = linePoints(e);
    if (!q || q.length !== 4) continue;
    const dx = Math.abs(q[2] - q[0]);
    const dy = Math.abs(q[3] - q[1]);
    const len = Math.hypot(dx, dy);
    const vertical = dx < 0.002 * len;
    if (len < 3 * m || (!vertical && dy >= 0.002 * len)) continue;
    const at = vertical ? (q[0] + q[2]) / 2 : (q[1] + q[3]) / 2;
    const [a, b] = vertical ? [Math.min(q[1], q[3]), Math.max(q[1], q[3])] : [Math.min(q[0], q[2]), Math.max(q[0], q[2])];
    const bubble = bubbles.find((u) => {
      const across = vertical ? u.x : u.y;
      const along = vertical ? u.y : u.x;
      const gap = along < a ? a - along : along - b;
      return Math.abs(across - at) <= 0.25 * u.r && gap >= 0 && gap <= 2 * u.r;
    });
    if (!bubble && !isGrid(e)) continue;
    raw.push({ vertical, at, a, b, label: bubble?.label ?? '' });
    gridEntities.add(e);
  }

  // ── extent: rooms and pipes, grown by the walls that stand next to them ──
  const walls: number[][] = [];
  let other: number[][] = [];
  for (const e of all) {
    const q = gridEntities.has(e) ? null : linePoints(e);
    if (q) (WALL.test(e.layer || '0') ? walls : other).push(q);
  }
  let area = boxOf(content) ?? boxOf(walls) ?? boxOf(other) ?? { x0: 0, y0: 0, x1: m, y1: m };
  let near: number[][] = [];
  if (walls.length > 0) {
    let rest = walls.map((q) => ({ q, b: boxOf([q])! }));
    for (let grown = true; grown; ) {
      const hit = rest.filter((w) => touches(w.b, area, 3 * m));
      grown = hit.length > 0;
      for (const w of hit) area = union(area, w.b);
      near = near.concat(hit.map((w) => w.q));
      rest = rest.filter((w) => !hit.includes(w));
    }
  } else area = { x0: area.x0 - 1.5 * m, y0: area.y0 - 1.5 * m, x1: area.x1 + 1.5 * m, y1: area.y1 + 1.5 * m };

  let budget = MAX_POINTS;
  let reduced = false;
  const within = (lists: number[][]): number[][] =>
    lists.filter((q) => {
      if (!touches(boxOf([q])!, area, 0)) return false;
      if (q.length / 2 > budget) {
        reduced = true;
        return false;
      }
      budget -= q.length / 2;
      return true;
    });
  near = within(near);
  other = within(other);
  const circles = all
    .filter((e) => e.type === 'CIRCLE' && e.radius && !gridEntities.has(e) && e.x! - e.radius >= area.x0 && e.x! + e.radius <= area.x1 && e.y! - e.radius >= area.y0 && e.y! + e.radius <= area.y1)
    .slice(0, 5000)
    .map((e) => ({ x: e.x!, y: e.y!, r: e.radius! }));

  const axes = (vertical: boolean): PlanAxis[] => {
    const [lo, hi, from, to] = vertical ? [area.x0, area.x1, area.y0, area.y1] : [area.y0, area.y1, area.x0, area.x1];
    const out: PlanAxis[] = [];
    // labelled lines first: a second line at the same place adds nothing
    for (const r of raw.filter((q) => q.vertical === vertical && q.at >= lo - 0.5 * m && q.at <= hi + 0.5 * m && q.a < to && q.b > from).sort((p, q) => Number(!p.label) - Number(!q.label))) {
      if (!out.some((o) => Math.abs(o.at - r.at) < 0.05 * m)) out.push({ label: r.label, at: r.at });
    }
    return out.sort((p, q) => p.at - q.at);
  };
  return { area, walls: near, other, circles, axesX: axes(true), axesY: axes(false), reduced };
}
