/** Coordination drawings from the model: plans with levels, sections, 3D views, clash and builder's work schedules, families used. */
import { DrawingBuilder } from '../fireProtection/drawing/drawingBuilder';
import type { Drawing, LayerDef, Linetype, SheetInfo } from '../fireProtection/drawing/drawingTypes';
import { type Box, type SheetCtx, type Tbl, autoCols, drawNotes, drawTable, packTables, textBox, textWidth as measureText } from '../fireProtection/drawing/sheetKit';
import { titleBlock } from '../fireProtection/drawing/symbols';
import { type BimElement, type BimLevel, type BimModel, type V2, BAND_NAMES, SYSTEMS, boundsOf } from './bimTypes';
import { type ClashGroup, clashView } from './clash';
import { inside } from './geom2';
import { type HiddenLineView, hiddenLineView, trimSpan, viewFrom } from './mesh';

const L = (name: string, color: number, linetype: Linetype, lineweightMm: number, description: string): LayerDef => ({ name, color, linetype, lineweightMm, description });
const RENAMED: Record<string, string> = { 'FP-ANNO': 'G-ANNO-TEXT', 'FP-TABL': 'G-ANNO-TABL', 'FP-TBLK': 'G-ANNO-TTLB', 'FP-DIMS': 'G-ANNO-DIMS' };
export const BIM_LAYERS: LayerDef[] = [
  ...Object.values(SYSTEMS).map((s) => L(s.layer, s.aci, 'CONTINUOUS', s.disc === 'BUILDING' ? 0.13 : 0.3, s.name)),
  L('A-ROOM', 9, 'CONTINUOUS', 0.18, 'Room outline'), L('S-BEAM', 8, 'DASHED', 0.18, 'Zone of the beams'), L('A-CLNG', 8, 'CENTER', 0.18, 'Suspended ceiling'), L('G-DETL-BACK', 8, 'CONTINUOUS', 0.13, 'Supports and parts behind'), L('G-CLSH', 1, 'CONTINUOUS', 0.5, 'Clash marks'),
  L('FP-DIMS', 7, 'CONTINUOUS', 0.18, 'Dimensions'), L('FP-ANNO', 7, 'CONTINUOUS', 0.25, 'Text and leaders'), L('FP-TABL', 7, 'CONTINUOUS', 0.25, 'Schedules'), L('FP-TBLK', 7, 'CONTINUOUS', 0.5, 'Sheet frame and title block')
];
const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000];
const mk = (title: string, rows: string[][], th = 2.5): Tbl => ({ title, rows, th, cols: autoCols(rows, th) });
const lvl = (z: number): string => `${z >= 0 ? '+' : '-'}${Math.abs(z).toFixed(3)}`;
const FIELD = { x0: 28, y0: 80, x1: 825, y1: 560 };

/** Levels with the same content at the same heights share a sheet. */
export function levelGroups(m: BimModel): { level: BimLevel; same: BimLevel[] }[] {
  const out: { level: BimLevel; same: BimLevel[]; key: string }[] = [];
  for (const l of m.levels) {
    const own = m.elements.filter((e) => e.levelId === l.id && e.disc !== 'BUILDING' && e.cat !== 'support');
    if (!own.length) continue;
    const key = `${l.height}|${l.ceiling}|${own.map((e) => { const b = boundsOf(e.parts); return `${e.type}${[b[0], b[1], b[2] - l.elev].map((v) => v.toFixed(2)).join()}`; }).sort().join('|')}`;
    const twin = out.find((q) => q.key === key);
    if (twin) twin.same.push(l);
    else out.push({ level: l, same: [l], key });
  }
  return out;
}
const groupName = (g: { same: BimLevel[] }): string => (g.same.length > 1 ? `${g.same[0].name} TO ${g.same[g.same.length - 1].name}` : g.same[0].name).toUpperCase();

export function generateBimDrawings(m: BimModel, clashes: readonly ClashGroup[], info: { number?: string; designer?: string } = {}, date = new Date().toISOString().slice(0, 10)): Drawing {
  const b = new DrawingBuilder(`BIM - ${m.name}`, BIM_LAYERS);
  const sheets: SheetInfo[] = [];
  let ox = 0;
  const open = (number: string, title: string, scale: number, scaleText = `1:${scale}`): SheetCtx => {
    const sheet: SheetInfo = { number, title, scale, paper: 'A1', paperWidthMm: 841, paperHeightMm: 594, originX: ox, originY: 0 };
    ox += 841 * scale + 5000;
    sheets.push(sheet);
    titleBlock(b, sheet, { project: m.name, projectNumber: info.number ?? '', drawingTitle: title, sheetNumber: number, scaleText, date, drawnBy: info.designer ?? '', checkedBy: '', standards: 'ISO 16739 (IFC4) / ISO 19650 / SMACNA / NFPA / IPC' });
    return { b, sheet };
  };
  const services = m.elements.filter((e) => e.disc !== 'BUILDING' && e.cat !== 'support');
  const groups = levelGroups(m);

  // cover: the whole building in 3D
  const front = open('B-001', 'BUILDING MODEL - 3D VIEW, LEVELS AND NOTES', 10, 'NTS');
  view3d(front, hiddenLineView([...services, ...m.elements.filter((e) => e.cat === 'column')], viewFrom(35, 30), { pixels: 1500, sides: 8 }), { x0: 28, y0: 80, x1: 480, y1: 560 }, 'BUILDING SERVICES, 3D VIEW FROM THE SOUTH EAST');
  const lt = mk('LEVELS', [['LEVEL', 'FFL m', 'FLOOR TO FLOOR m', 'SLAB ABOVE mm', 'BEAMS mm', 'CEILING m', 'SERVICES NEED mm', 'SPACE mm'], ...m.levels.map((l) => { const z = m.zones.find((q) => q.levelId === l.id)!; return [l.name.toUpperCase(), lvl(l.elev), l.height.toFixed(2), String(Math.round(l.slab * 1000)), String(Math.round(l.beam * 1000)), l.ceiling === null ? 'NONE' : lvl(l.elev + l.ceiling), z.bands.length ? String(Math.round(z.needed * 1000)) : '-', String(Math.round(z.available * 1000))]; })]);
  const h1 = drawTable(front, 500, 574, lt.cols, lt.rows, { title: lt.title, th: lt.th }).h;
  const used = [...new Set(m.elements.map((e) => e.system))];
  const sy = mk('SYSTEMS', [['SYSTEM', 'LAYER', 'PARTS'], ...used.map((s) => [SYSTEMS[s].name.toUpperCase(), SYSTEMS[s].layer, String(m.elements.filter((e) => e.system === s && e.cat !== 'support').length)])]);
  drawTable(front, 500, 574 - h1 - 8, sy.cols, sy.rows, { title: sy.title, th: sy.th });
  drawNotes(front, 500 + Math.max(sy.cols.reduce((a, c) => a + c, 0) + 12, 110), 574 - h1 - 8, 200, 'NOTES', [
    'All views are cut from one model. Heights are from the project zero; BOD = bottom of duct, CL = centre line, with insulation not included.',
    'Services run in layers below the beams. Gravity drains of a floor hang in the void of the floor below, between the beams: check them against the structural drawings.',
    'Beams are a reserved zone only, because the plans hold no beam positions. Columns and walls are read from the architectural layers.',
    'Openings are 50 mm larger than the insulated service on every side. Fire stop them to the rating of the wall or slab.',
    'Sizes of units, pumps, valves and fixtures are typical where the schedule says so. Replace them with the approved submittals.',
    'Issued for coordination. A licensed engineer must check and approve these drawings before construction.'
  ], 2.5);

  const cuts = groups.map((g) => cutsOf(m, g, clashes));
  groups.forEach((g, i) => {
    plan(m, g, clashes, cuts[i], (scale) => open(`B-${101 + i}`, `COORDINATION PLAN - ${groupName(g)}`, scale));
  });
  groups.forEach((g, i) => sections(m, g, cuts[i], (scale) => open(`B-${201 + i}`, `COORDINATION SECTIONS - ${groupName(g)}`, scale)));
  groups.forEach((g, i) => {
    const own = services.filter((e) => e.levelId === g.level.id);
    const c = open(`B-${301 + i}`, `3D VIEW - ${groupName(g)}`, 10, 'NTS');
    view3d(c, hiddenLineView([...own, ...m.elements.filter((e) => e.cat === 'column' && e.levelId === g.level.id)], viewFrom(35, 35.26), { pixels: 2000 }), FIELD, 'ISOMETRIC VIEW FROM THE SOUTH EAST');
  });

  // schedules
  const chunk = (title: string, head: string[], rows: string[][], n = 42): Tbl[] => (rows.length ? Array.from({ length: Math.ceil(rows.length / n) }, (_, i) => mk(rows.length > n ? `${title} (${i + 1})` : title, [head, ...rows.slice(i * n, (i + 1) * n)], 2.2)) : []);
  const name = new Map(m.levels.map((l) => [l.id, l.name.toUpperCase()]));
  const typical = new Set(groups.flatMap((g) => g.same.slice(1).map((l) => l.id)));
  let page = 0;
  const pager = (no: string, title: string) => (): SheetCtx => open(page++ ? `${no}${String.fromCharCode(64 + page)}` : no, page > 1 ? `${title} (${page})` : title, 10, 'NTS');
  const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}.` : s);
  const what = (e: BimElement): string => cut(`${SYSTEMS[e.system].name}, ${e.cat.replace('-', ' ')} ${e.type}`.toUpperCase(), 46);
  const cl = chunk('CLASHES', ['NO.', 'KIND', 'LEVEL', 'ROOM', 'X m', 'Y m', 'Z m', 'PART 1', 'PART 2', 'BY mm', 'STATUS'], clashes.map((c) => [c.tag, c.kind.toUpperCase(), cut(name.get(c.levelId) ?? '', 24), cut(c.room.toUpperCase(), 18), c.at[0].toFixed(2), c.at[1].toFixed(2), lvl(c.at[2]), what(c.a), what(c.b), String(Math.round(c.depth * 1000)), c.status.toUpperCase()]));
  if (!cl.length) cl.push(mk('CLASHES', [['RESULT'], ['NO CLASHES FOUND AT THE TOLERANCE AND CLEARANCE OF THE REPORT']]));
  let next = pager('B-401', 'CLASH SCHEDULE');
  packTables(next(), cl, next);
  // a small 3D picture of each clash
  const PER = 24;
  for (let i = 0; i < Math.min(clashes.length, 4 * PER); i += PER) {
    const c = open(`B-402${i ? String.fromCharCode(65 + i / PER) : ''}`, i ? `CLASH VIEWS (${i / PER + 1})` : 'CLASH VIEWS', 10, 'NTS');
    clashes.slice(i, i + PER).forEach((q, k) => {
      const [x, y] = [28 + (k % 6) * 133, 444 - Math.floor(k / 6) * 122];
      const X = (v: number): number => c.sheet.originX + v * 10;
      const Y = (v: number): number => c.sheet.originY + v * 10;
      b.rect('FP-TABL', X(x), Y(y), 1290, 1180);
      const v = clashView(m, q);
      const f = 1290 / (v.box[2] - v.box[0]);
      for (const l of v.lines) b.line(l.e === q.a || l.e === q.b ? SYSTEMS[l.e.system].layer : 'G-DETL-BACK', X(x) + (l.pts[0][0] - v.box[0]) * f, Y(y + 24) + (l.pts[0][1] - v.box[1]) * f, X(x) + (l.pts[1][0] - v.box[0]) * f, Y(y + 24) + (l.pts[1][1] - v.box[1]) * f);
      b.circle('G-CLSH', X(x + 64.5), Y(y + 24 + ((v.box[3] - v.box[1]) * f) / 20), 60);
      b.line('FP-TABL', X(x), Y(y + 24), X(x + 129), Y(y + 24));
      b.text('G-CLSH', X(x + 2), Y(y + 18.5), 3, `${q.tag} ${q.kind.toUpperCase()} ${Math.round(q.depth * 1000)} mm`);
      wrapLines(q.advice.toUpperCase(), 124, 2).slice(0, 4).forEach((t, n) => b.text('FP-ANNO', X(x + 2), Y(y + 13.5 - n * 3.8), 2, t));
    });
  }
  page = 0;
  const ow = chunk("BUILDER'S WORK OPENINGS", ['NO.', 'LEVEL', 'IN', 'X m', 'Y m', 'CENTRE / FFL m', 'W x H mm', 'SERVICE', 'SIZE'], m.openings.filter((o) => !typical.has(o.levelId)).map((o) => [o.tag, cut(name.get(o.levelId) ?? '', 24), o.kind.toUpperCase(), o.x.toFixed(2), o.y.toFixed(2), lvl(o.z), `${up25(o.w)} x ${up25(o.h)}`, SYSTEMS[o.system].name.toUpperCase(), cut(o.size.toUpperCase(), 22)]));
  if (ow.length) { next = pager('B-501', "BUILDER'S WORK OPENINGS"); packTables(next(), ow, next); }
  page = 0;
  const fam = new Map<string, { e: BimElement; n: number; len: number }>();
  for (const e of m.elements) {
    if (e.disc === 'BUILDING') continue;
    const k = `${e.system}|${e.family}|${e.type}`;
    const q = fam.get(k) ?? { e, n: 0, len: 0 };
    q.n++;
    q.len += Number(e.props?.['Length m'] ?? 0);
    fam.set(k, q);
  }
  const fr = [...fam.values()].sort((p, q) => p.e.system.localeCompare(q.e.system) || p.e.family.localeCompare(q.e.family) || p.e.type.localeCompare(q.e.type, undefined, { numeric: true })).map(({ e, n, len }) => [SYSTEMS[e.system].name.toUpperCase(), cut(e.family.toUpperCase(), 44), cut(e.type.toUpperCase(), 34), String(n), len ? len.toFixed(1) : '-', cut(e.ref.toUpperCase(), 70)]);
  next = pager('B-601', 'FAMILIES AND QUANTITIES');
  packTables(next(), chunk('FAMILIES USED IN THE MODEL', ['SYSTEM', 'FAMILY', 'TYPE', 'PCS', 'LENGTH m', 'REFERENCE'], fr), next);

  const d = b.build(sheets);
  const on = new Set(d.entities.map((e) => e.layer));
  const rn = (s: string): string => RENAMED[s] ?? s;
  return { ...d, layers: d.layers.filter((l) => on.has(l.name)).map((l) => ({ ...l, name: rn(l.name) })), entities: d.entities.map((e) => ({ ...e, layer: rn(e.layer) })) };
}
export const up25 = (v: number): number => Math.ceil((v * 1000 - 0.5) / 25) * 25;

type Rect = { x0: number; y0: number; x1: number; y1: number };
/** Picture of a view, as large as the field allows. */
function view3d(c: SheetCtx, v: HiddenLineView, f: Rect, title: string): void {
  const { b, sheet } = c;
  const s = sheet.scale;
  const k = Math.min((f.x1 - f.x0) / (v.box[2] - v.box[0]), (f.y1 - f.y0 - 14) / (v.box[3] - v.box[1])) * s;
  const [w, h] = [((v.box[2] - v.box[0]) * k) / s, ((v.box[3] - v.box[1]) * k) / s];
  const X = (x: number): number => sheet.originX + (f.x0 + (f.x1 - f.x0 - w) / 2) * s + (x - v.box[0]) * k;
  const Y = (y: number): number => sheet.originY + (f.y0 + 14 + (f.y1 - f.y0 - 14 - h) / 2) * s + (y - v.box[1]) * k;
  for (const l of v.lines) b.line(SYSTEMS[l.e.system].layer, X(l.pts[0][0]), Y(l.pts[0][1]), X(l.pts[1][0]), Y(l.pts[1][1]));
  b.text('FP-ANNO', sheet.originX + f.x0 * s, sheet.originY + (f.y0 + 3) * s, 5, title);
}

const hits = (a: Box, l: readonly Box[]): boolean => l.some((q) => a.x0 < q.x1 && a.x1 > q.x0 && a.y0 < q.y1 && a.y1 > q.y0);

function plan(m: BimModel, g: { level: BimLevel; same: BimLevel[] }, clashes: readonly ClashGroup[], cuts: Cuts | null, open: (scale: number) => SheetCtx): void {
  const l = g.level;
  const own = m.elements.filter((e) => e.levelId === l.id && e.disc !== 'BUILDING' && e.cat !== 'support' && !e.nets.includes('P-site'));
  const rooms = m.rooms.filter((r) => r.levelId === l.id);
  const near: V2[] = [...rooms.flatMap((r) => r.pts), ...own.flatMap((e): V2[] => { const q = boundsOf(e.parts); return [[q[0], q[1]], [q[3], q[4]]]; })];
  const lim = [Math.min(...near.map((p) => p[0])) - 6, Math.min(...near.map((p) => p[1])) - 6, Math.max(...near.map((p) => p[0])) + 6, Math.max(...near.map((p) => p[1])) + 6];
  const back = m.elements.filter((e) => { if (e.levelId !== l.id || (e.cat !== 'wall' && e.cat !== 'column')) return false; const q = boundsOf(e.parts); return q[0] < lim[2] && q[3] > lim[0] && q[1] < lim[3] && q[4] > lim[1]; });
  const pts: V2[] = [...rooms.flatMap((r) => r.pts), ...[...own, ...back].flatMap((e): V2[] => { const q = boundsOf(e.parts); return [[q[0], q[1]], [q[3], q[4]]]; })];
  const [x0, x1, y0, y1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  const scale = SCALES.find((s) => ((x1 - x0) * 1000) / s <= FIELD.x1 - FIELD.x0 - 20 && ((y1 - y0) * 1000) / s <= FIELD.y1 - FIELD.y0 - 20) ?? 1000;
  const c = open(scale);
  const { b, sheet } = c;
  const X = (x: number): number => sheet.originX + ((FIELD.x0 + FIELD.x1) / 2) * scale + (x - (x0 + x1) / 2) * 1000;
  const Y = (y: number): number => sheet.originY + ((FIELD.y0 + FIELD.y1) / 2) * scale + (y - (y0 + y1) / 2) * 1000;
  const taken: Box[] = [];
  // drawn lines on a grid of paper millimetres: text looks for a free place first
  const ink = new Set<number>();
  const cell = (x: number, y: number): number => Math.floor((x - sheet.originX) / scale) * 1000 + Math.floor((y - sheet.originY) / scale);
  const trace = (x1: number, y1: number, x2: number, y2: number): void => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / scale / 0.7) || 1; for (let i = 0; i <= n; i++) ink.add(cell(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n)); };
  const inked = (q: Box): number => { let n = 0; for (let x = q.x0; x <= q.x1; x += scale) for (let y = q.y0; y <= q.y1; y += scale) if (ink.has(cell(x, y))) n++; return n; };
  const put = (x: number, y: number, h: number, t: string, rot = 0, layer = 'FP-ANNO', align: 'left' | 'center' = 'center', allow = 0): boolean => {
    const box = textBox(x, y, h * scale, t, align, 'middle', rot);
    const grown = { x0: box.x0 - 0.6 * scale, x1: box.x1 + 0.6 * scale, y0: box.y0 - 0.6 * scale, y1: box.y1 + 0.6 * scale };
    if (hits(grown, taken) || inked(box) > allow) return false;
    taken.push(grown);
    b.text(layer, x, y, h, t, { rotationDeg: rot, align, vAlign: 'middle' });
    return true;
  };
  for (const r of rooms) b.polyline('A-ROOM', r.pts.map(([x, y]) => [X(x), Y(y)]), true);
  for (const w of back) { const p = w.parts[0]; if (p.k !== 'prism') continue; if (w.cat === 'column') b.polyline('S-COLS', p.pts.map(([x, y]) => [X(x), Y(y)]), true); else b.line('A-WALL', X((p.pts[0][0] + p.pts[3][0]) / 2), Y((p.pts[0][1] + p.pts[3][1]) / 2), X((p.pts[1][0] + p.pts[2][0]) / 2), Y((p.pts[1][1] + p.pts[2][1]) / 2)); }
  // seen from above, the higher service covers the lower one
  const v = hiddenLineView(own, viewFrom(0, 90), { pixels: 2600, sides: 8 });
  for (const q of v.lines) {
    const line = [X(q.pts[0][0]), Y(q.pts[0][1]), X(q.pts[1][0]), Y(q.pts[1][1])] as const;
    b.line(SYSTEMS[q.e.system].layer, ...line);
    trace(...line);
  }
  if (cuts) for (const q of cuts.list) {
    const [u0, u1] = [cuts.zone[q.k ? 0 : 1], cuts.zone[q.k ? 2 : 3]];
    const ends = q.k ? [[X(u0) - 9 * scale, Y(q.v)], [X(u1) + 9 * scale, Y(q.v)]] : [[X(q.v), Y(u0) - 9 * scale], [X(q.v), Y(u1) + 9 * scale]];
    ends.forEach(([x, y], e) => {
      const s = e ? -1 : 1;
      if (q.k) b.line('FP-ANNO', x, y, x + s * 7 * scale, y); else b.line('FP-ANNO', x, y, x, y + s * 7 * scale);
      // the arrow points the way the section looks: A to the north, B to the west
      b.solid('FP-ANNO', q.k ? [[x - scale, y], [x + scale, y], [x, y + 2.5 * scale]] : [[x, y - scale], [x, y + scale], [x - 2.5 * scale, y]]);
      const [cx, cy] = q.k ? [x - s * 5 * scale, y] : [x, y - s * 5 * scale];
      b.circle('FP-ANNO', cx, cy, 3.5 * scale);
      trace(cx - 3 * scale, cy, cx + 3 * scale, cy);
      put(cx, cy, 3.5, q.letter, 0, 'FP-ANNO', 'center', 99);
    });
  }
  const mine = clashes.filter((q) => q.levelId === l.id);
  for (const q of mine) {
    const [x, y] = [X(q.at[0]), Y(q.at[1])];
    b.circle('G-CLSH', x, y, 4 * scale);
    search: for (const allow of [0, 3]) for (const r of [8, 13, 18, 24, 31, 40, 52]) for (let a = 0; a < 16; a++) {
      const [dx, dy] = [Math.sin((a * Math.PI) / 8) * r * 1.3, Math.cos((a * Math.PI) / 8) * r];
      if (!put(x + dx * scale, y + dy * scale, 2.5, q.tag, 0, 'G-CLSH', 'center', allow)) continue;
      const k = 4 / Math.hypot(dx, dy);
      b.line('G-CLSH', x + dx * k * scale, y + dy * k * scale, x + dx * scale, y + (dy - Math.sign(dy) * (Math.abs(dy) > 3 ? 2 : 0)) * scale);
      break search;
    }
  }
  for (const r of rooms) {
    const cx = (Math.min(...r.pts.map((p) => p[0])) + Math.max(...r.pts.map((p) => p[0]))) / 2;
    const cy = (Math.min(...r.pts.map((p) => p[1])) + Math.max(...r.pts.map((p) => p[1]))) / 2;
    nameTag: for (const allow of [0, 2, 99]) for (let q = 0; q < 14; q++) for (const dx of [0, 14, -14, 28, -28, 42, -42]) {
      const dy = (q % 2 ? 1 : -1) * Math.ceil(q / 2) * 4;
      if (inside([cx + (dx * scale) / 1000, cy + (dy * scale) / 1000], r.pts) && put(X(cx) + dx * scale, Y(cy) + dy * scale, 3, r.name.toUpperCase(), 0, 'FP-ANNO', 'center', allow)) break nameTag;
    }
  }
  // size and height along the runs
  const seen: { t: string; x: number; y: number }[] = [];
  const runs = own.filter((e) => e.cat === 'duct' || e.cat === 'pipe').flatMap((e) => {
    const p = e.parts[0];
    const [a, q] = p.k === 'rod' ? [p.a, p.b] : p.pts.length === 4 ? [[(p.pts[0][0] + p.pts[3][0]) / 2, (p.pts[0][1] + p.pts[3][1]) / 2, p.z0], [(p.pts[1][0] + p.pts[2][0]) / 2, (p.pts[1][1] + p.pts[2][1]) / 2, p.z0]] : [[0, 0, 0], [0, 0, 0]];
    const len = Math.hypot(q[0] - a[0], q[1] - a[1]);
    const half = p.k === 'rod' ? p.r : p.pts.length === 4 ? Math.hypot(p.pts[3][0] - p.pts[0][0], p.pts[3][1] - p.pts[0][1]) / 2 : 0;
    return len > 0.4 ? [{ e, a, q, len, half }] : [];
  }).sort((p, q) => q.half - p.half || q.len - p.len);
  for (const { e, a, q, half } of runs) {
    const len = Math.hypot(q[0] - a[0], q[1] - a[1]);
    const z = Math.min(a[2], q[2]) - l.elev;
    const t = `${e.type.toUpperCase()} ${e.cat === 'duct' ? 'BOD' : 'CL'} ${lvl(z)}`;
    const [mx, my] = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2];
    if (seen.some((s) => s.t === t && Math.hypot(s.x - mx, s.y - my) < (scale * 90) / 1000)) continue;
    let rot = (Math.atan2(q[1] - a[1], q[0] - a[0]) * 180) / Math.PI;
    if (rot > 90.01 || rot <= -89.99) rot += rot > 0 ? -180 : 180;
    const n: V2 = [-Math.sin((rot * Math.PI) / 180), Math.cos((rot * Math.PI) / 180)];
    const h = e.cat === 'duct' ? 2.5 : 2;
    const wide = textBox(0, 0, h * scale, t, 'center', 'middle');
    if (len * 1000 < (wide.x1 - wide.x0) * 0.8) continue;
    const side = half * 1000 + (h + 0.4) * scale;
    const along: V2 = [Math.cos((rot * Math.PI) / 180), Math.sin((rot * Math.PI) / 180)];
    if ([0, 0.2, -0.2, 0.35, -0.35].some((k) => [side, -side].some((d) => put(X(mx) + n[0] * d + along[0] * k * len * 1000, Y(my) + n[1] * d + along[1] * k * len * 1000, h, t, rot, SYSTEMS[e.system].layer)))) seen.push({ t, x: mx, y: my });
  }
  const s = scale;
  const z = m.zones.find((q) => q.levelId === l.id)!;
  const rows = [['LAYER', 'DEPTH mm', 'CENTRE / FFL m'], ...z.bands.map((q) => [BAND_NAMES[q.band].toUpperCase(), String(Math.round(q.depth * 1000)), lvl(q.z - l.elev)]), ['BEAM BOTTOM', '-', lvl(z.beamBottom - l.elev)], ['CEILING', '-', z.ceiling === null ? 'NONE' : lvl(z.ceiling - l.elev)]];
  drawTable(c, 28, 74, autoCols(rows, 2.2), rows, { title: 'HEIGHTS ON THIS LEVEL', th: 2.2 });
  drawNotes(c, 150, 74, 250, 'NOTES', ['Heights on this plan are above the finished floor: BOD = bottom of duct, CL = centre line.', `${mine.length} clash marks on this level, see the clash schedule.`, 'The higher service covers the lower one.'], 2.5);
  b.text('FP-ANNO', sheet.originX + FIELD.x0 * s, sheet.originY + (FIELD.y1 + 8) * s, 5, `COORDINATION PLAN - ${groupName(g)}, FFL ${lvl(l.elev)}`);
}

interface Cuts { zone: number[]; list: { letter: string; k: 0 | 1; v: number }[] }
/** The two lines, one along each axis, that meet most services; clashes count more. */
function cutsOf(m: BimModel, g: { level: BimLevel }, clashes: readonly ClashGroup[]): Cuts | null {
  const l = g.level;
  const at = m.elements.filter((e) => e.levelId === l.id && e.system !== 'FIRE-PUMP' && !e.nets.includes('P-site') && ['duct', 'pipe', 'unit', 'duct-fitting', 'fixture'].includes(e.cat)).map((e) => boundsOf(e.parts));
  if (!at.length) return null;
  const zone = [Math.min(...at.map((q) => q[0])), Math.min(...at.map((q) => q[1])), Math.max(...at.map((q) => q[3])), Math.max(...at.map((q) => q[4]))];
  const best = (k: 0 | 1): number => {
    let top = { n: -1, v: 0 };
    for (let v = zone[k] + 0.25; v < zone[k + 2]; v += 0.25) {
      const n = at.filter((q) => q[k] < v && q[k + 3] > v).length + 3 * clashes.filter((c) => c.levelId === l.id && Math.abs(c.at[k] - v) < 0.3).length;
      if (n > top.n) top = { n, v };
    }
    return top.v;
  };
  return { zone, list: [{ letter: 'A', k: 1, v: best(1) }, { letter: 'B', k: 0, v: best(0) }] };
}

function sections(m: BimModel, g: { level: BimLevel; same: BimLevel[] }, cuts: Cuts | null, open: (scale: number) => SheetCtx): void {
  if (!cuts) return;
  const l = g.level;
  const { zone } = cuts;
  const z = m.zones.find((q) => q.levelId === l.id)!;
  const own = m.elements.filter((e) => e.disc !== 'BUILDING' && e.cat !== 'chamber' && !e.nets.includes('P-site'));
  const len = Math.max(zone[2] - zone[0], zone[3] - zone[1]) + 2;
  const scale = SCALES.find((s) => (len * 1000) / s <= 760 && ((l.height + 1) * 1000) / s <= 205) ?? 500;
  const c = open(scale);
  const { b, sheet } = c;
  cuts.list.forEach((cut, i) => {
    const across = cut.k === 1 ? 0 : 1;
    const [u0, u1] = [zone[across] - 0.6, zone[across + 2] + 0.6];
    const baseY = sheet.originY + (i ? 96 : 330) * scale;
    const left = sheet.originX + (FIELD.x0 + 30) * scale + ((760 * scale - (u1 - u0) * 1000) / 2);
    const X = (u: number): number => left + (u - u0) * 1000;
    const Y = (h: number): number => baseY + (h - l.elev) * 1000;
    // look north on A, west on B: the horizontal axis of the view is x, or y
    const w = cut.k === 1 ? viewFrom(0, 0) : { right: [0, 1, 0] as [number, number, number], up: [0, 0, 1] as [number, number, number], back: [1, 0, 0] as [number, number, number] };
    const clip: [number, number, number, number, number, number] = [-1e6, -1e6, l.elev - 0.05, 1e6, 1e6, l.elev + l.height];
    [clip[cut.k], clip[cut.k + 3]] = cut.k === 1 ? [cut.v - 0.05, cut.v + 1] : [cut.v - 1, cut.v + 0.05];
    const v = hiddenLineView(own.concat(m.elements.filter((e) => e.cat === 'support' && e.levelId === l.id)), w, { pixels: 2400, clip });
    const [zl, zh] = [l.elev - 0.02, l.elev + l.height];
    for (const q of v.lines) {
      // long parts are cut at the sheet of the section
      const line = trim(q.pts, u0, u1, zl, zh);
      if (line) b.line(q.e.cat === 'support' ? 'G-DETL-BACK' : SYSTEMS[q.e.system].layer, X(line[0][0]), Y(line[0][1]), X(line[1][0]), Y(line[1][1]));
    }
    const s0 = z.soffit;
    const slab = (y0: number, y1: number): void => { b.polyline('S-SLAB', [[X(u0), Y(y0)], [X(u1), Y(y0)], [X(u1), Y(y1)], [X(u0), Y(y1)]], true); for (let u = u0 + 0.1; u < u1 - (y1 - y0); u += 0.25) b.line('S-SLAB', X(u), Y(y0), X(u + (y1 - y0)), Y(y1)); };
    slab(s0, s0 + l.slab);
    slab(l.elev - 0.15, l.elev);
    if (l.beam) b.line('S-BEAM', X(u0), Y(z.beamBottom), X(u1), Y(z.beamBottom));
    if (z.ceiling !== null) b.line('A-CLNG', X(u0), Y(z.ceiling), X(u1), Y(z.ceiling));
    // heights at the left side; close ones step aside
    const marks = [[s0 + l.slab, 'TOP OF SLAB'], [s0, 'SOFFIT'], ...(l.beam ? [[z.beamBottom, 'BEAMS'] as const] : []), ...z.bands.map((q) => [q.z, `CL ${BAND_NAMES[q.band].toUpperCase()}`] as const), ...(z.ceiling === null ? [] : [[z.ceiling, 'CEILING'] as const]), [l.elev, 'FFL']] as [number, string][];
    marks.sort((p, q) => q[0] - p[0]);
    let last = Infinity;
    for (const [h, t] of marks) {
      const y = Math.min(Y(h), last - 3.4 * scale);
      last = y;
      b.line('FP-DIMS', X(u0) - 1.5 * scale, Y(h), X(u0) - 5 * scale, y);
      b.text('FP-ANNO', X(u0) - 6 * scale, y, 2.2, `${t} ${lvl(h)}`, { align: 'right', vAlign: 'middle' });
    }
    // sizes of the services that are cut
    const tags: Box[] = [];
    for (const e of own) {
      if (!['duct', 'pipe', 'unit'].includes(e.cat)) continue;
      const q = boundsOf(e.parts);
      if (q[cut.k] > cut.v || q[cut.k + 3] < cut.v || q[2] < zl || q[5] > zh + 0.01 || q[5] - q[2] > 1.4) continue;
      const wide = q[across + 3] - q[across];
      if (wide > 1.6 || (e.cat === 'pipe' && wide < 0.012)) continue;
      const u = (q[across] + q[across + 3]) / 2;
      const t = `${(e.cat === 'unit' ? String(e.props?.Tag ?? e.type) : e.type).toUpperCase()}`;
      for (const [dx, dy] of [[0, -5], [0, -9], [8, -5], [-8, -5], [0, -13], [12, -9], [-12, -9], [0, -17], [16, -13], [-16, -13]]) {
        const [x, y] = [X(u) + dx * scale, Y(q[2]) + dy * scale];
        const box = textBox(x, y, 2 * scale, t, 'center', 'middle');
        const grown = { x0: box.x0 - 0.5 * scale, x1: box.x1 + 0.5 * scale, y0: box.y0 - 0.5 * scale, y1: box.y1 + 0.5 * scale };
        if (hits(grown, tags)) continue;
        tags.push(grown);
        b.line('FP-DIMS', X(u), Y(q[2]), x, y + 1.4 * scale);
        b.text(SYSTEMS[e.system].layer, x, y, 2, t, { align: 'center', vAlign: 'middle' });
        break;
      }
    }
    b.text('FP-ANNO', sheet.originX + (FIELD.x0 + 30) * scale, baseY - 14 * scale, 5, `SECTION ${cut.letter}-${cut.letter}   1:${scale}   AT ${cut.k === 1 ? 'Y' : 'X'} = ${cut.v.toFixed(2)} m, ${groupName(g)}`);
  });
}
function trim(p: [V2, V2], u0: number, u1: number, z0: number, z1: number): [V2, V2] | null {
  const t = trimSpan(p[0], p[1], [u0, z0, u1, z1]);
  const at = (k: number): V2 => [p[0][0] + (p[1][0] - p[0][0]) * k, p[0][1] + (p[1][1] - p[0][1]) * k];
  return t && [at(t[0]), at(t[1])];
}
const wrapLines = (s: string, width: number, h: number): string[] => s.split(' ').reduce((a, w) => (measureText(h, `${a[a.length - 1]} ${w}`) < width ? [...a.slice(0, -1), `${a[a.length - 1]} ${w}`.trim()] : [...a, w]), ['']);
