/** Plan sheets: ductwork (M-101), ceiling setting-out (M-102), equipment and refrigerant piping (M-103). */
import type { DuctSegment, DxfEntity, ProjectMetadata, Zone } from '../../store/projectStore';
import { entitiesBBox } from '../fireProtection/drawing/drawingBuilder';
import { type Box, FRAME, PX, PY, Placer, type SheetCtx, TBLK, clipLine, drawNotes, drawSymbolLegend, sheetBlocks, sheetTitle, textBox, textWidth } from '../fireProtection/drawing/sheetKit';
import { flowForDisplay, flowUnit, pixelsPerFoot, supplyFlow, zoneLoads, type ZoneLoads } from './hvacData';
import type { Pt } from '../ducts/ductGeometry';
import type { CondensateDesign, CondensateLevel } from '../hvacCondensate';
import type { ChwDesign, ChwLevel } from '../chilledWater/chwDesign';
import { CONDENSER, freeReturnFace, refrigerantRoute, ductWidthMm as nominalWidth, terminalWidthMm as terminalWidth, unitHalf, unitShape, unitTurn, wallTurn, zoneDuctGeometry } from './components';
import { isReturn, outdoorTags, outdoorUnitsOf, sizeText, terminalKey, terminalMarks, terminalsOf, unitTags, unitsOf } from './tags';

type Quad = [Pt, Pt, Pt, Pt];

export interface HvacDrawingInput {
  project: ProjectMetadata;
  zones: Zone[];
  background?: DxfEntity[];
}

export interface HvacPlanLevel {
  /** Floor level, m. */
  elevation?: number;
  name: string;
  zones: Zone[];
  background?: DxfEntity[];
}

export interface PlanModel extends HvacDrawingInput {
  /** Model mm per canvas pixel. */
  k: number;
  extent: Box;
  metric: boolean;
  tags: Map<string, string[]>;
  cuTags: Map<string, string[]>;
  marks: Map<string, string>;
  loads: Map<string, ZoneLoads>;
  /** Condensate drains of this level, and the riser of the building. */
  condensate?: { design: CondensateDesign; level: CondensateLevel; lowest: boolean };
  /** Chilled water pipes of this level; `plantHere` when the plant stands on this level. */
  chilledWater?: { design: ChwDesign; level: ChwLevel; plantHere: boolean };
}

/** Paper area of the plan. */
const AREA: Box = { x0: 34, y0: 44, x1: 640, y1: 568 };
const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000, 2000, 5000];

export const firstNumber = (s: string): number => Number(/\d+(\.\d+)?/.exec(s)?.[0] ?? 0);

/** `all`: the rooms of the whole project, so that tags and type marks run through every level. */
export function planModel(input: HvacDrawingInput, all: Zone[] = input.zones): PlanModel {
  const k = 304.8 / pixelsPerFoot(input.project);
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x: number, y: number): void => {
    xs.push(x * k);
    ys.push(-y * k);
  };
  for (const z of input.zones) {
    for (let i = 0; i + 1 < z.points.length; i += 2) add(z.points[i], z.points[i + 1]);
    [...unitsOf(z), ...outdoorUnitsOf(z), ...z.diffusers].forEach((p) => add(p.x, p.y));
  }
  const pad = 300;
  const bound = (v: number[], f: (...n: number[]) => number): number => v.reduce((a, b) => f(a, b), v[0]);
  return {
    ...input,
    k,
    extent: { x0: bound(xs, Math.min) - pad, y0: bound(ys, Math.min) - pad, x1: bound(xs, Math.max) + pad, y1: bound(ys, Math.max) + pad },
    metric: input.project.units === 'metric',
    tags: unitTags(all),
    cuTags: outdoorTags(all),
    marks: terminalMarks(all),
    loads: new Map(input.zones.map((z) => [z.id, zoneLoads(z, input.project)]))
  };
}

export function pickHvacScale(m: PlanModel): number {
  const w = m.extent.x1 - m.extent.x0;
  const h = m.extent.y1 - m.extent.y0;
  return SCALES.find((s) => w / s <= AREA.x1 - AREA.x0 && h / s <= AREA.y1 - AREA.y0) ?? Math.ceil(Math.max(w / 606, h / 524) / 1000) * 1000;
}

interface View {
  c: SheetCtx;
  m: PlanModel;
  s: number;
  P: Placer;
  at: (x: number, y: number) => Pt;
}

function openPlan(c: SheetCtx, m: PlanModel): View {
  const s = c.sheet.scale;
  const ox = PX(c, (AREA.x0 + AREA.x1) / 2) - (m.extent.x0 + m.extent.x1) / 2;
  const oy = PY(c, (AREA.y0 + AREA.y1) / 2) - (m.extent.y0 + m.extent.y1) / 2;
  const P = new Placer(c, { x0: PX(c, FRAME.x0 + 2), y0: PY(c, 40), x1: PX(c, 646), y1: PY(c, 581) });
  return { c, m, s, P, at: (x, y) => [ox + x * m.k, oy - y * m.k] };
}

const poly = (v: View, z: Zone): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < z.points.length; i += 2) out.push(v.at(z.points[i], z.points[i + 1]));
  return out;
};

function drawBase(v: View): void {
  const { b } = v.c;
  const area: Box = { x0: PX(v.c, AREA.x0 - 8), y0: PY(v.c, AREA.y0 - 2), x1: PX(v.c, AREA.x1 + 6), y1: PY(v.c, AREA.y1 + 8) };
  for (const e of v.m.background ?? []) {
    if (e.type === 'TEXT' || e.type === 'MTEXT') continue;
    if (e.points) {
      // a LINE keeps its first point in x, y
      const pts = e.type === 'LINE' ? [e.x ?? 0, e.y ?? 0, ...e.points] : e.points;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const seg = clipLine(v.at(pts[i], pts[i + 1]), v.at(pts[i + 2], pts[i + 3]), area);
        if (seg) b.line('A-BKGD', seg[0][0], seg[0][1], seg[1][0], seg[1][1]);
      }
    } else if (e.type === 'CIRCLE' && e.radius && e.x !== undefined && e.y !== undefined) {
      const [x, y] = v.at(e.x, e.y);
      const r = e.radius * v.m.k;
      if (x - r > area.x0 && x + r < area.x1 && y - r > area.y0 && y + r < area.y1) b.circle('A-BKGD', x, y, r);
    }
  }
  const t = 0.3 * v.s;
  for (const z of v.m.zones) {
    const p = poly(v, z);
    b.polyline('A-ROOM', p, true);
    p.forEach((a, i) => {
      const q = p[(i + 1) % p.length];
      const n = Math.max(1, Math.abs(a[0] - q[0]) > 1 && Math.abs(a[1] - q[1]) > 1 ? 24 : 1);
      for (let j = 0; j < n; j++) {
        const f = (u: number): Pt => [a[0] + (q[0] - a[0]) * u, a[1] + (q[1] - a[1]) * u];
        const [g, h] = [f(j / n), f((j + 1) / n)];
        v.P.addHard({ x0: Math.min(g[0], h[0]) - t, y0: Math.min(g[1], h[1]) - t, x1: Math.max(g[0], h[0]) + t, y1: Math.max(g[1], h[1]) + t });
      }
    });
  }
}

/** Lines of text at the first free centre. `soft`: also keep clear of ducts and pipes. */
function place(v: View, lines: string[], hP: number, centres: Pt[], soft = true): boolean {
  const h = hP * v.s;
  const pitch = h * 1.45;
  const w = Math.max(...lines.map((l) => textWidth(h, l)));
  const bh = pitch * lines.length;
  for (const [x, y] of centres) {
    const box: Box = { x0: x - w / 2, y0: y - bh / 2, x1: x + w / 2, y1: y + bh / 2 };
    if (!v.P.free(box, 0.5 * v.s, soft)) continue;
    lines.forEach((t, i) => v.c.b.text('FP-ANNO', x, y + bh / 2 - pitch * (i + 0.5), hP, t, { align: 'center', vAlign: 'middle' }));
    v.P.addHard(box);
    return true;
  }
  return false;
}

function around(at: Pt, half: Pt, lines: string[], hP: number, s: number): Pt[] {
  const h = hP * s;
  const w = Math.max(...lines.map((l) => textWidth(h, l))) / 2;
  const hh = (lines.length * h * 1.45) / 2;
  const g = 1.2 * s;
  const dx = half[0] + w + g;
  const dy = half[1] + hh + g;
  return [[0, dy], [0, -dy], [dx, 0], [-dx, 0], [dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy]].map(([a, b]) => [at[0] + a, at[1] + b]);
}

const label = (v: View, at: Pt, half: Pt, lines: string[], hP = 2): void => {
  if (place(v, lines, hP, around(at, half, lines, hP, v.s))) return;
  if (v.P.callout(at, lines, hP)) return;
  // last resort: anywhere nearby that is not on another text or symbol
  if (!place(v, lines, hP, ring(at, v.s), false)) v.P.fallbacks.push(lines.join(' '));
};
const ring = (at: Pt, s: number): Pt[] => [8, 14, 20, 28, 38, 50, 65].flatMap((r) => Array.from({ length: 16 }, (_, i): Pt => [at[0] + r * s * Math.cos((i * Math.PI) / 8), at[1] + r * s * Math.sin((i * Math.PI) / 8)]));

const boxOf = ([x, y]: Pt, [hx, hy]: Pt): Box => ({ x0: x - hx, y0: y - hy, x1: x + hx, y1: y + hy });
const quadOf = (b: Box): Quad => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
const unitBoxes = (v: View, z: Zone): Box[] => unitsOf(z).map((u) => boxOf(v.at(u.x, u.y), unitHalf(unitShape(z), unitTurn(z, u))));
const unitQuads = (v: View, z: Zone): Quad[] => unitBoxes(v, z).map(quadOf);

function drawUnits(v: View, z: Zone): void {
  const { block, w } = unitShape(z);
  const boxes = unitBoxes(v, z);
  unitsOf(z).forEach((u, i) => {
    const [x, y] = v.at(u.x, u.y);
    v.c.b.insert(block, x, y, unitTurn(z, u), { TAG: v.m.tags.get(z.id)![i], MODEL: z.catalogModel ?? '' }, w, 'M-HVAC-EQPM');
    if (z.freeReturn?.includes(i)) {
      const face = freeReturnFace(z, u).map(([p, q]): [number, number] => [x + p, y + q]);
      v.c.b.polyline('M-DUCT-RETN', [...face, face[0]]);
    }
    if (z.freeSupply) {
      const face = freeReturnFace(z, u, true).map(([p, q]): [number, number] => [x + p, y + q]);
      v.c.b.polyline('M-DUCT-SUPL', [...face, face[0]]);
    }
    v.P.addHard(boxes[i]);
  });
}

function drawTerminals(v: View, z: Zone): void {
  for (const d of terminalsOf(z)) {
    const [x, y] = v.at(d.x, d.y);
    const w = terminalWidth(d.size);
    v.c.b.insert(isReturn(d) ? 'M-GRIL-RETN' : 'M-DIFF-SUPL', x, y, 0, { TAG: v.m.marks.get(terminalKey(d))!, SIZE: sizeText(d.size, v.m.metric), FLOW: String(flowForDisplay(d.cfm, v.m.project.units)) }, w, isReturn(d) ? 'M-HVAC-RDFF' : 'M-HVAC-SDFF');
    v.P.addHard({ x0: x - w / 2, y0: y - w / 2, x1: x + w / 2, y1: y + w / 2 });
  }
}

const spiral = (box: Box): Pt[] => {
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  const pts: Pt[] = [];
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) pts.push([cx + (i * (box.x1 - box.x0)) / 18, cy + (j * (box.y1 - box.y0)) / 18]);
  return pts.sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy));
};

function roomNames(v: View, second: (z: Zone) => string[]): void {
  for (const z of v.m.zones) {
    const p = poly(v, z);
    const box: Box = { x0: Math.min(...p.map((q) => q[0])), y0: Math.min(...p.map((q) => q[1])), x1: Math.max(...p.map((q) => q[0])), y1: Math.max(...p.map((q) => q[1])) };
    const inside = spiral(box).filter((q) => inPolygon(q, p));
    const name = z.name.toUpperCase();
    if (!place(v, [name, ...second(z)], 2.5, inside) && !place(v, [name], 2.5, inside) && !place(v, [name], 2, inside, false)) label(v, inside[0] ?? p[0], [0, 0], [name], 2);
  }
}

export function inPolygon(q: Pt, p: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if (p[i][1] > q[1] !== p[j][1] > q[1] && q[0] < ((p[j][0] - p[i][0]) * (q[1] - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) hit = !hit;
  }
  return hit;
}

function finish(v: View, title: string, notes: string[]): void {
  const { c, s } = v;
  sheetTitle(c, 34, 27, title, `SCALE 1:${s}`);
  // graphic scale: four parts of a round length, about 60 mm on paper
  const part = [250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000].find((l) => l / s >= 12) ?? 100000;
  const x0 = PX(c, 636) - part * 4;
  const y0 = PY(c, 24);
  for (let i = 0; i < 4; i++) {
    c.b.rect('FP-ANNO', x0 + part * i, y0, part, 1.5 * s);
    if (i % 2 === 0) c.b.solid('FP-ANNO', [[x0 + part * i, y0], [x0 + part * (i + 1), y0], [x0 + part * (i + 1), y0 + 1.5 * s], [x0 + part * i, y0 + 1.5 * s]]);
  }
  for (const i of [0, 2, 4]) c.b.text('FP-ANNO', x0 + part * i, y0 + 3.5 * s, 2, `${(part * i) / 1000}${i === 4 ? ' m' : ''}`, { align: 'center' });
  c.b.insert('M-NORTH', PX(c, 815), PY(c, 562), 0, {}, 16 * s, 'FP-ANNO');
  const used = sheetBlocks(c).filter((n) => n !== 'M-NORTH');
  const layers: [string, string][] = ([['M-DUCT-SUPL', 'SUPPLY AIR DUCT'], ['M-DUCT-RETN', 'RETURN AIR DUCT'], ['M-DUCT-FLEX', 'FLEXIBLE DUCT / CANVAS CONNECTOR'], ['M-REFG-PIPE', 'REFRIGERANT LINE SET (LIQUID + GAS)'], ['M-CNDS-PIPE', 'CONDENSATE DRAIN, ARROW TO THE RISER'], ['M-CHWS-PIPE', 'CHILLED WATER SUPPLY'], ['M-CHWR-PIPE', 'CHILLED WATER RETURN'], ['A-ROOM', 'ROOM OUTLINE'], ['A-BKGD', 'ARCHITECTURAL BACKGROUND']] as [string, string][]).filter(([l]) => c.b.entities.some((e) => e.layer === l && 'x1' in e ? inSheet(c, e.x1) : e.layer === l && e.kind === 'polyline' && inSheet(c, e.points[0][0])));
  const lg = drawSymbolLegend(c, TBLK.x0 + 3, 540, 87, { blocks: used, lines: layers });
  drawNotes(c, TBLK.x0 + 3, 540 - lg.h - 8, 174, 'NOTES', notes, 2.3);
}
const inSheet = (c: SheetCtx, x: number): boolean => x >= c.sheet.originX && x <= c.sheet.originX + c.sheet.paperWidthMm * c.sheet.scale;

export function drawDuctPlan(c: SheetCtx, m: PlanModel): Placer {
  const v = openPlan(c, m);
  const { b } = c;
  const u = flowUnit(m.project.units);
  drawBase(v);
  for (const z of m.zones) {
    const g = zoneDuctGeometry(z, m.project, v.at);
    for (const q of g.pieces) {
      const soft = q.kind === 'flex' || q.kind === 'connector';
      const layer = soft ? 'M-DUCT-FLEX' : q.service === 'supply' ? 'M-DUCT-SUPL' : 'M-DUCT-RETN';
      for (const w of q.walls) b.polyline(layer, w);
      for (const w of q.detail) b.polyline(soft ? layer : 'M-DUCT-FITG', w);
      if (!q.outline.length) continue;
      const bb = entitiesBBox([{ kind: 'polyline', layer, points: q.outline, closed: true }]);
      const box = { x0: bb.minX, y0: bb.minY, x1: bb.maxX, y1: bb.maxY };
      if (q.kind === 'straight') v.P.addSoft(box);
      else v.P.addHard(box);
    }
    for (const c of g.centres) b.polyline('FP-CNTR', c.points);
    drawTerminals(v, z);
    drawUnits(v, z);
    for (const d of g.dampers) {
      b.insert('M-DAMP-VOLU', d.x, d.y, (Math.atan2(d.dir[1], d.dir[0]) * 180) / Math.PI, { TAG: 'VD' }, d.widthMm, 'M-DUCT-DAMP');
      v.P.addHard(boxOf([d.x, d.y], [d.widthMm * 0.6, d.widthMm * 0.6]));
    }
  }
  for (const z of m.zones) unitsOf(z).forEach((p, i) => label(v, v.at(p.x, p.y), unitHalf(unitShape(z), unitTurn(z, p)), [m.tags.get(z.id)![i]], 2.5));
  for (const z of m.zones) {
    const holes = unitQuads(v, z);
    for (const d of z.ducts) {
      // the size stands at the part that shows: a duct hidden by its unit gets no label
      const n = d.points.length;
      const legs = Array.from({ length: n / 2 - 1 }, (_, i) => outside(v.at(d.points[2 * i], d.points[2 * i + 1]), v.at(d.points[2 * i + 2], d.points[2 * i + 3]), holes)).flat();
      const leg = legs.sort((e, f) => Math.hypot(f[1][0] - f[0][0], f[1][1] - f[0][1]) - Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]))[0];
      if (leg) ductLabel(v, d, leg, u);
    }
  }
  for (const z of m.zones) {
    for (const d of terminalsOf(z)) {
      const w = terminalWidth(d.size) / 2;
      label(v, v.at(d.x, d.y), [w, w], [m.marks.get(terminalKey(d))!, `${flowForDisplay(d.cfm, m.project.units)} ${u}`]);
    }
  }
  roomNames(v, (z) => [`SA ${flowForDisplay(supplyFlow(z, m.loads.get(z.id)!), m.project.units)} ${u}`]);
  finish(v, 'DUCTWORK LAYOUT PLAN', [
    `Duct sizes are clear inside sizes, width x depth, in ${m.metric ? 'mm' : 'inches'}. Airflows are in ${u}.`,
    'Ductwork: galvanized steel sheet, constructed and supported to SMACNA HVAC Duct Construction Standards. Sheet thickness: see M-601.',
    'Every branch has a manual volume damper (VD) at the take-off, with a locking quadrant and access.',
    'Flexible duct at diffusers: 1.5 m maximum, fully extended, no sharp bends.',
    'Reducers: 15 degrees on each side where space allows. Elbows: centre line radius 1.5 x width, 1.0 x width where space is short, else square with turning vanes.',
    'Take-offs have a 45 degree entry on the upstream side. Units connect through a canvas connector. Straight duct is drawn in 1.2 m joints.',
    'Duct routes are schematic between terminals. Coordinate levels with structure, lighting and sprinklers before fabrication.',
    ...(m.zones.some((z) => terminalsOf(z).some((t) => isReturn(t) && !z.ducts.some((d) => d.type === 'return' && [0, d.points.length - 2].some((i) => Math.hypot(d.points[i] - t.x, d.points[i + 1] - t.y) < 3)))) ? ['Return grilles without a duct open into the ceiling void; the unit takes return air from the void through its return collar.'] : []),
    ...(m.zones.some((z) => z.freeReturn?.length) ? ['Units marked with a return grille on their side take the room air through that grille: there is no return duct. Rooftop units have the grille in the ceiling under the unit. Keep it clear.'] : []),
    ...(m.zones.some((z) => z.freeSupply) ? ['Units in rooms too small for ducts blow straight into the room through a supply grille on the other side.'] : [])
  ]);
  return v.P;
}

function ductLabel(v: View, d: DuctSegment, [p, q]: [Pt, Pt], u: string): void {
  const { s } = v;
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (l < 1) return;
  const size = sizeText(d.sizeLabel, v.m.metric);
  const texts = [`${size}  ${flowForDisplay(d.cfm, v.m.project.units)} ${u}`, size];
  let ang = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
  if (ang > 90.01 || ang <= -89.99) ang += ang > 0 ? -180 : 180;
  const nx = -(q[1] - p[1]) / l;
  const ny = (q[0] - p[0]) / l;
  const h = 2 * s;
  for (const text of texts) {
    if (textWidth(h, text) > l * 1.05) continue;
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      for (const side of [1, -1, 0]) {
        if (side === 0 && nominalWidth(d) < 4 * s) continue;
        const off = side * (nominalWidth(d) / 2 + 2 * s);
        const x = p[0] + (q[0] - p[0]) * t + nx * off;
        const y = p[1] + (q[1] - p[1]) * t + ny * off;
        const box = textBox(x, y, h, text, 'center', 'middle', ang);
        if (!v.P.free(box, 0.3 * s, side !== 0)) continue;
        v.c.b.text('FP-ANNO', x, y, 2, text, { align: 'center', vAlign: 'middle', rotationDeg: ang });
        v.P.addHard(box);
        return;
      }
    }
  }
  const mid: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const lines = [size, `${flowForDisplay(d.cfm, v.m.project.units)} ${u}`];
  if (!v.P.callout(mid, lines, 2)) label(v, mid, [nominalWidth(d) / 2, nominalWidth(d) / 2], lines);
}

/** Free stretch of the room through a point, along x or y. */
function span(p: Pt, room: readonly Pt[], axis: 0 | 1): [number, number] | null {
  const o = axis === 0 ? 1 : 0;
  const cuts: number[] = [];
  room.forEach((a, i) => {
    const q = room[(i + 1) % room.length];
    if (a[o] > p[o] !== q[o] > p[o]) cuts.push(a[axis] + ((q[axis] - a[axis]) * (p[o] - a[o])) / (q[o] - a[o]));
  });
  const lo = cuts.filter((t) => t <= p[axis]);
  const hi = cuts.filter((t) => t >= p[axis]);
  return lo.length && hi.length ? [Math.max(...lo), Math.min(...hi)] : null;
}

/** Wall - centre - centre - wall chains, one per different set of positions. */
function settingOut(v: View, points: Pt[], room: readonly Pt[]): void {
  for (const axis of [0, 1] as const) {
    const o = axis === 0 ? 1 : 0;
    const rows: Pt[][] = [];
    for (const p of points) {
      const row = rows.find((r) => Math.abs(r[0][o] - p[o]) < 60);
      if (row) row.push(p);
      else rows.push([p]);
    }
    const seen = new Set<string>();
    for (const row of rows.sort((a, b) => b.length - a.length)) {
      const w = span(row[0], room, axis);
      const at = [...new Set(row.map((p) => Math.round(p[axis])))].sort((a, b) => a - b);
      const fresh = at.some((t) => !seen.has(String(Math.round(t / 60))));
      if (!w || !fresh) continue;
      at.forEach((t) => seen.add(String(Math.round(t / 60))));
      const stops = [w[0], ...at, w[1]].filter((t, i, all) => i === 0 || t - all[i - 1] > 1);
      const boxes = (off: number): { strip: Box; texts: Box[] } => {
        const c = row[0][o] + (axis === 0 ? off : -off) * v.s;
        const mk = (a: number, q: number, lo: number, hi: number): Box => (axis === 0 ? { x0: a, x1: q, y0: c + lo * v.s, y1: c + hi * v.s } : { y0: a, y1: q, x0: c - hi * v.s, x1: c - lo * v.s });
        const texts = stops.slice(1).map((t, i) => {
          const half = Math.max(textWidth(2.5 * v.s, String(Math.round(t - stops[i]))) / 2, 1) + 0.4 * v.s;
          return mk((t + stops[i]) / 2 - half, (t + stops[i]) / 2 + half, 0.2, 4.2);
        });
        return { strip: mk(w[0] + v.s, w[1] - v.s, -0.4, 0.4), texts };
      };
      const free = (off: number): boolean => {
        const c = row[0][o] + (axis === 0 ? off : -off) * v.s;
        const wall = span(row[0], room, o);
        if (!wall || c < wall[0] + 5 * v.s || c > wall[1] - 5 * v.s) return false;
        const { strip, texts } = boxes(off);
        return v.P.free(strip, 0, false) && texts.every((t) => v.P.free(t, 0, true));
      };
      // on the side with more room first: a chain close to the wall would run through the texts of the crossing chains
      const across = span(row[0], room, o);
      const more = across && across[1] - row[0][o] >= row[0][o] - across[0] ? 1 : -1;
      const first = axis === 0 ? more : -more;
      const steps = [9, 12, 16, 20, 25, 32, 40].flatMap((n) => [n * first, -n * first]);
      const off = steps.find(free) ?? steps[0];
      for (let i = 0; i + 1 < stops.length; i++) {
        const [a, q]: [Pt, Pt] = axis === 0 ? [[stops[i], row[0][1]], [stops[i + 1], row[0][1]]] : [[row[0][0], stops[i]], [row[0][0], stops[i + 1]]];
        v.c.b.dimLinear(a[0], a[1], q[0], q[1], off);
      }
      const used = boxes(off);
      v.P.addSoft(used.strip);
      used.texts.forEach((t) => v.P.addHard(t));
    }
  }
}

export function drawSettingOutPlan(c: SheetCtx, m: PlanModel): Placer {
  const v = openPlan(c, m);
  drawBase(v);
  for (const z of m.zones) drawTerminals(v, z);
  for (const z of m.zones) if (z.systemType === 'cassette') drawUnits(v, z);
  for (const z of m.zones) {
    const pts = z.systemType === 'cassette' ? unitsOf(z) : terminalsOf(z);
    if (pts.length) settingOut(v, pts.map((d) => v.at(d.x, d.y)), poly(v, z));
  }
  for (const z of m.zones) {
    for (const d of terminalsOf(z)) {
      const w = terminalWidth(d.size) / 2;
      label(v, v.at(d.x, d.y), [w, w], [m.marks.get(terminalKey(d))!, sizeText(d.size, m.metric)]);
    }
    if (z.systemType === 'cassette') unitsOf(z).forEach((p, i) => label(v, v.at(p.x, p.y), unitHalf(unitShape(z), unitTurn(z, p)), [m.tags.get(z.id)![i]]));
  }
  roomNames(v, (z) => [`CEILING HT. ${m.metric ? `${z.ceilingHeight.toFixed(2)} m` : `${z.ceilingHeight} ft`}`]);
  finish(v, 'AIR TERMINAL SETTING-OUT PLAN', [
    'Dimensions are in millimetres, from the inside face of the wall to the centre of the air terminal.',
    'Adjust terminals to the ceiling grid; keep them at the centre of a tile. Do not move a terminal more than 300 mm without the engineer\'s approval.',
    'Coordinate with lights, sprinklers, detectors and access panels on the reflected ceiling plan.',
    'Type marks refer to the air terminal schedule on M-601.'
  ]);
  return v.P;
}

/** Condensate drains: dashed pipes with fall arrows and sizes, and the riser. */
function drawCondensate(v: View): void {
  const q = v.m.condensate;
  if (!q?.level.drops.length) return;
  const { b } = v.c;
  const quads = v.m.zones.flatMap((z) => unitQuads(v, z));
  const big = new Map<number, { len: number; at: Pt }>();
  for (const e of q.level.pipes) {
    const [p, o] = [v.at(e.a.x, e.a.y), v.at(e.b.x, e.b.y)];
    const len = Math.hypot(o[0] - p[0], o[1] - p[1]);
    if (len < 1) continue;
    for (const [f, g] of outside(p, o, quads)) b.line('M-CNDS-PIPE', f[0], f[1], g[0], g[1]);
    v.P.addSoft({ x0: Math.min(p[0], o[0]) - 0.5 * v.s, y0: Math.min(p[1], o[1]) - 0.5 * v.s, x1: Math.max(p[0], o[0]) + 0.5 * v.s, y1: Math.max(p[1], o[1]) + 0.5 * v.s });
    const mid: Pt = [(p[0] + o[0]) / 2, (p[1] + o[1]) / 2];
    if (len > 8 * v.s) {
      // arrow towards the riser
      const [ux, uy] = [(p[0] - o[0]) / len, (p[1] - o[1]) / len];
      const s = 1.1 * v.s;
      b.solid('M-CNDS-PIPE', [[mid[0] + ux * s, mid[1] + uy * s], [mid[0] - ux * s - uy * s * 0.45, mid[1] - uy * s + ux * s * 0.45], [mid[0] - ux * s + uy * s * 0.45, mid[1] - uy * s - ux * s * 0.45]]);
    }
    if (len > (big.get(e.mm)?.len ?? 6 * v.s)) big.set(e.mm, { len, at: [mid[0] + (o[0] - p[0]) * 0.2, mid[1] + (o[1] - p[1]) * 0.2] });
  }
  for (const [mm, { at }] of big) v.P.callout(at, [`CD Ø${mm} 1 %`], 2);
  const r = v.at(q.design.riser.x, q.design.riser.y);
  const rad = Math.max(60, 0.9 * v.s);
  b.circle('M-CNDS-PIPE', r[0], r[1], rad);
  b.circle('M-CNDS-PIPE', r[0], r[1], rad * 0.45);
  v.P.addHard({ x0: r[0] - rad, y0: r[1] - rad, x1: r[0] + rad, y1: r[1] + rad });
  const words = [`CDR-1 Ø${q.design.mm}`, q.lowest ? 'TO FLOOR DRAIN, AIR GAP' : 'DOWN'];
  if (!v.P.callout(r, words, 2)) label(v, r, [rad, rad], words);
}

export function drawEquipmentPlan(c: SheetCtx, m: PlanModel): Placer {
  const v = openPlan(c, m);
  const { b } = c;
  drawBase(v);
  for (const z of m.zones) {
    drawUnits(v, z);
    const odus = outdoorUnitsOf(z);
    if (!m.cuTags.get(z.id)!.length) continue;
    const idus = unitsOf(z);
    odus.forEach((o, i) => {
      const [x, y] = v.at(o.x, o.y);
      const turn = wallTurn(z, o);
      const box = boxOf([x, y], unitHalf(CONDENSER, turn));
      b.insert(CONDENSER.block, x, y, turn, { TAG: m.cuTags.get(z.id)![i] }, CONDENSER.w, 'M-HVAC-EQPM');
      v.P.addHard(box);
      const targets = odus.length === idus.length ? [idus[i]] : i === 0 ? idus : [];
      const blocked: Quad[] = [...unitQuads(v, z), quadOf(box)];
      for (const sg of refrigerantRoute(z, o, targets, m.project).segments) {
        for (let j = 0; j + 3 < sg.length; j += 2) {
          const p = v.at(sg[j], sg[j + 1]);
          const q = v.at(sg[j + 2], sg[j + 3]);
          if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1) continue;
          for (const [f, g] of outside(p, q, blocked)) b.line('M-REFG-PIPE', f[0], f[1], g[0], g[1]);
          v.P.addSoft({ x0: Math.min(p[0], q[0]) - 0.5 * v.s, y0: Math.min(p[1], q[1]) - 0.5 * v.s, x1: Math.max(p[0], q[0]) + 0.5 * v.s, y1: Math.max(p[1], q[1]) + 0.5 * v.s });
        }
      }
    });
  }
  for (const z of m.zones) settingOut(v, unitsOf(z).map((d) => v.at(d.x, d.y)), poly(v, z));
  for (const z of m.zones) {
    unitsOf(z).forEach((p, i) => {
      label(v, v.at(p.x, p.y), unitHalf(unitShape(z), unitTurn(z, p)), [m.tags.get(z.id)![i], ...(z.catalogModel ? [z.catalogModel] : [])]);
    });
    if (m.cuTags.get(z.id)!.length) outdoorUnitsOf(z).forEach((p, i) => label(v, v.at(p.x, p.y), unitHalf(CONDENSER, wallTurn(z, p)), [m.cuTags.get(z.id)![i]]));
  }
  drawCondensate(v);
  roomNames(v, () => []);
  finish(v, 'EQUIPMENT AND REFRIGERANT PIPING PLAN', [
    'Dimensions are in millimetres, from the inside face of the wall to the centre of the unit.',
    'Keep the manufacturer\'s service clearances around every unit. Provide an access panel below concealed units.',
    'Refrigerant line sizes, length and height limits: to the manufacturer\'s data for the selected unit. Insulate the gas and liquid lines.',
    'Refrigerant routes are schematic. Condensing unit positions are to be confirmed on site.',
    ...(m.condensate?.level.drops.length ? [
      `Condensate drains: uPVC, 1 percent minimum fall to riser CDR-1, sizes from the connected cooling load of ${m.condensate.level.tons.toFixed(1)} tons on this level (IMC 307.2, Table 307.2.2). Trap at each unit.`,
      ...(m.condensate.level.drops.some((d) => d.lift === 'built-in pump') ? ['Cassette units lift the condensate with their built-in pump to the high end of the pipe.'] : []),
      ...(m.condensate.level.drops.some((d) => d.lift === 'drain pump') ? ['High wall units need a condensate drain pump to reach the pipe above the ceiling, or a separate gravity drain through the wall.'] : [])
    ] : ['Condensate drain: 20 mm (3/4 in) minimum, 1 percent minimum slope to an approved place of disposal (IMC 307.2).']),
    'Seal and fire stop all pipe and duct penetrations of rated walls and floors.'
  ]);
  return v.P;
}

/** Chilled water supply and return of one level. The return is drawn beside the supply, both run in one trapeze. */
export function drawChilledWaterPlan(c: SheetCtx, m: PlanModel): Placer {
  const v = openPlan(c, m);
  const { b } = c;
  const q = m.chilledWater!;
  const d = q.design;
  drawBase(v);
  for (const z of m.zones) if (unitsOf(z).length) drawUnits(v, z);
  const quads = m.zones.flatMap((z) => unitQuads(v, z));
  const gap = 0.7 * v.s;
  const big = new Map<number, { len: number; at: Pt }>();
  const mains = [{ ...d.main, b: { x: d.riser.x, y: d.plant.y } }, { ...d.main, a: { x: d.riser.x, y: d.plant.y } }];
  const pipes = [...q.level.pipes, ...(q.plantHere && d.settings.place === 'ground' ? mains : [])];
  for (const e of pipes) {
    const [p, o] = [v.at(e.a.x, e.a.y), v.at(e.b.x, e.b.y)];
    const len = Math.hypot(o[0] - p[0], o[1] - p[1]);
    if (len < 1) continue;
    for (const [layer, g] of [['M-CHWS-PIPE', gap], ['M-CHWR-PIPE', -gap]] as const) for (const [f, t] of outside([p[0] + g, p[1] + g], [o[0] + g, o[1] + g], quads)) b.line(layer, f[0], f[1], t[0], t[1]);
    v.P.addSoft({ x0: Math.min(p[0], o[0]) - gap * 1.6, y0: Math.min(p[1], o[1]) - gap * 1.6, x1: Math.max(p[0], o[0]) + gap * 1.6, y1: Math.max(p[1], o[1]) + gap * 1.6 });
    if (len > (big.get(e.dn)?.len ?? 6 * v.s)) big.set(e.dn, { len, at: [(p[0] + o[0]) / 2, (p[1] + o[1]) / 2] });
  }
  for (const [dn, { at }] of big) v.P.callout(at, [`CHWS&R DN ${dn}`], 2);
  const r = v.at(d.riser.x, d.riser.y);
  const rad = Math.max(60, 0.9 * v.s);
  for (const [layer, g] of [['M-CHWS-PIPE', gap * 1.4], ['M-CHWR-PIPE', -gap * 1.4]] as const) b.circle(layer, r[0] + g, r[1] + g, rad);
  v.P.addHard({ x0: r[0] - rad * 2, y0: r[1] - rad * 2, x1: r[0] + rad * 2, y1: r[1] + rad * 2 });
  const riserDn = Math.max(...d.risers.map((x) => x.pipe.dn));
  if (!v.P.callout(r, ['CHW RISER', `DN ${riserDn} MAX.`], 2)) label(v, r, [rad, rad], ['CHW RISER', `DN ${riserDn} MAX.`]);
  for (const z of m.zones) unitsOf(z).forEach((p, i) => {
    const u = q.level.units.find((x) => x.zoneId === z.id && x.index === i);
    label(v, v.at(p.x, p.y), unitHalf(unitShape(z), unitTurn(z, p)), [m.tags.get(z.id)![i], ...(u ? [`${u.kw.toFixed(1)} kW, ${u.flow.toFixed(2)} L/s`] : [])]);
  });
  roomNames(v, () => []);
  finish(v, 'CHILLED WATER PIPING PLAN', [
    `Water ${d.settings.supplyC} / ${d.settings.returnC} deg C. Flow on this level: ${q.level.flow.toFixed(2)} L/s through all coils.`,
    'Pipe: steel, ASME B36.10M schedule 40. Sizes keep friction below 392 Pa/m, and velocity below 1.2 m/s to DN 50.',
    `Insulation: ${d.insulationMm} mm closed cell rubber with sealed joints, on pipes, valves and strainers. It keeps the surface dry in air of 32 deg C and 80 % humidity.`,
    'At each unit: isolating valves, strainer, two-way control valve with pressure independent balancing, flexible connectors, drain and air vent.',
    'Automatic air vents at the high points, drain valves at the low points. Flush the pipes before the coils are opened.',
    ...(q.plantHere ? [`Plant on the ${d.settings.place}: ${d.chillersTotal} chillers of ${d.chillerKw} kW, ${d.pumps.total} pumps. See the schematic.`] : []),
    'Routes are schematic. Coordinate them with the ducts and the structure before fabrication.'
  ]);
  return v.P;
}

function outside(p: Pt, q: Pt, holes: readonly Quad[]): [Pt, Pt][] {
  let parts: [Pt, Pt][] = [[p, q]];
  for (const h of holes) {
    const b: Box = { x0: h[0][0], y0: h[0][1], x1: h[2][0], y1: h[2][1] };
    parts = parts.flatMap(([a, z]): [Pt, Pt][] => {
      const c = clipLine(a, z, b);
      if (!c) return [[a, z]];
      return ([[a, c[0]], [c[1], z]] as [Pt, Pt][]).filter(([m, n]) => Math.hypot(n[0] - m[0], n[1] - m[1]) > 1);
    });
  }
  return parts;
}
