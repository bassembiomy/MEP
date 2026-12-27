/** Water, drainage and site plans. */
import { type ArchBackground, archBackground } from '../../fireProtection/drawing/archBackground';
import { type Box, PX, PY, Placer, type Pt, type SheetCtx, clipLine, drawNotes, drawSymbolLegend, drawTable, sheetTitle, textWidth } from '../../fireProtection/drawing/sheetKit';
import { drawGrid } from '../../fireProtection/drawing/sheetSprinklerPlan';
import { drawPipes, odOfLabel } from '../../pipes/pipeGeometry';
import { FIXTURES, clause } from '../codes';
import { buildingBox, interceptorPoint, outfallPoint, plantPoint, sewerPoint, sumpPoint, trapPoint } from '../drainage';
import { connections } from '../floors';
import { TANK_FAMILIES, balancePipes, roundTanks } from '../plantRoom';
import { pickWater, drainLabel } from '../pipes';
import type { FixtureType, FloorPipe, MainPipe, PlLevel, PlUnderlay, Point } from '../plTypes';
import { visible } from '../wallSnap';
import { type PlSheetData, fixtureBlock, lvl, mk } from './plKit';

const ZONE = { x0: 24, y0: 20, x1: 640, y1: 556 };
const M = 1000; // mm per m

interface Base { arch: ArchBackground; area: Box }
/** y is turned up for the sheet. */
function base(u: PlUnderlay | null, points: Point[]): Base {
  const pts = points.length ? points : [{ x: 0, y: 0 }, { x: 10, y: 10 }];
  const x = pts.map((q) => q.x);
  const y = pts.map((q) => -q.y);
  const own = [Math.min(...x) - 1, Math.min(...y) - 1, Math.max(...x) + 1, Math.max(...y) + 1];
  const rect = [own[0], own[1], own[2], own[1], own[2], own[3], own[0], own[3], own[0], own[1]];
  if (!u) return { arch: { area: { x0: own[0], y0: own[1], x1: own[2], y1: own[3] }, walls: [rect], other: [], circles: [], axesX: [], axesY: [], reduced: false }, area: { x0: own[0], y0: own[1], x1: own[2], y1: own[3] } };
  const entities = visible(u).map((e) => ({ ...e, ...(e.y === undefined ? {} : { y: -e.y }), ...(e.points ? { points: e.points.map((v, i) => (i % 2 ? -v : v)) } : {}) }));
  const arch = archBackground({ fileName: u.fileName, sourceFormat: 'dxf', entities, layers: [], insUnits: null, metresPerUnit: 1, scaleSource: 'insunits' as never }, [points.flatMap((q) => [q.x, -q.y])].filter((q) => q.length >= 4));
  return { arch, area: arch.area };
}
const margins = (a: ArchBackground): { left: number; top: number } => ({ left: a.axesY.length ? 40 : 4, top: a.axesX.length ? 40 : 4 });
const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000];
function pickScale(b: Base): number {
  const g = margins(b.arch);
  return SCALES.find((s) => ((b.area.x1 - b.area.x0) * M) / s <= ZONE.x1 - ZONE.x0 - g.left - 12 && ((b.area.y1 - b.area.y0) * M) / s <= ZONE.y1 - ZONE.y0 - g.top - 12) ?? 2000;
}
const WATER = new Set<MainPipe['service']>(['cold', 'hot', 'return']);
const contentOf = (x: PlSheetData, l: PlLevel): Point[] => [
  ...l.fixtures, ...x.p.shafts, ...x.d.mains.filter((q) => q.levelId === l.id && WATER.has(q.service)).flatMap((q) => [q.a, q.b]),
  ...[x.d.plant.ground, x.d.plant.roof].flatMap((r) => (r?.levelId === l.id ? r.room : [])), ...(l.id === x.p.levels[0].id && x.d.drainage.interceptor ? [trapPoint(x.p), plantPoint(x.p, 'sump')] : []), ...(l.use === 'roof' ? x.d.leaders.flatMap((q) => [q.at, q.drain]) : [])
];
export const planScale = (x: PlSheetData, l: PlLevel): number => pickScale(base(l.underlay, contentOf(x, l)));

class Plan {
  readonly P: Placer;
  readonly pt: (q: Point) => Pt;
  constructor(readonly c: SheetCtx, b: Base) {
    const s = c.sheet.scale;
    const g = margins(b.arch);
    const k = M / s;
    const a = b.area;
    const ox = ZONE.x0 + g.left + (ZONE.x1 - ZONE.x0 - g.left - (a.x1 - a.x0) * k) / 2;
    const oy = ZONE.y0 + (ZONE.y1 - ZONE.y0 - g.top - (a.y1 - a.y0) * k) / 2;
    const up = (x: number, y: number): Pt => [PX(c, ox + (x - a.x0) * k), PY(c, oy + (y - a.y0) * k)];
    this.pt = (q) => up(q.x, -q.y);
    this.P = new Placer(c, { x0: PX(c, ZONE.x0), y0: PY(c, ZONE.y0), x1: PX(c, ZONE.x1), y1: PY(c, ZONE.y1) });
    const [x0, y0] = up(a.x0, a.y0);
    const [x1, y1] = up(a.x1, a.y1);
    const clip: Box = { x0: x0 - s, y0: y0 - s, x1: x1 + s, y1: y1 + s };
    const lines = (layer: string, list: number[][]): void => {
      for (const flat of list) {
        for (let i = 2; i + 1 < flat.length; i += 2) {
          const seg = clipLine(up(flat[i - 2], flat[i - 1]), up(flat[i], flat[i + 1]), clip);
          if (seg) c.b.line(layer, ...seg[0], ...seg[1]);
        }
      }
    };
    lines('A-BKGD', b.arch.other);
    for (const q of b.arch.circles) c.b.circle('A-BKGD', ...up(q.x, q.y), q.r * M);
    lines('A-WALL', b.arch.walls);
    drawGrid(c as never, b.arch, up, this.P);
  }
  /** Pipes of one service with their fittings. */
  pipes(layer: string, list: readonly { a: Point; b: Point; label: string }[], drain = false): void {
    const m = 0.4 * this.c.sheet.scale;
    const runs = list.map((q) => ({ a: this.pt(q.a), b: this.pt(q.b), odMm: odOfLabel(q.label), drain }));
    const g = drawPipes(runs, this.c.sheet.scale);
    for (const l of g.lines) this.c.b.polyline(layer, l.points);
    for (const l of g.joints) this.c.b.polyline('P-PIPE-FITG', l.points);
    for (const { a, b, odMm } of runs) {
      const h = Math.max(m, odMm / 2);
      this.P.addSoft({ x0: Math.min(a[0], b[0]) - h, y0: Math.min(a[1], b[1]) - h, x1: Math.max(a[0], b[0]) + h, y1: Math.max(a[1], b[1]) + h });
    }
  }
  /** Text along a pipe; false when the pipe is too short or the place is taken. */
  along(q: { a: Point; b: Point; label?: string }, text: string, h = 2.5): boolean {
    const s = this.c.sheet.scale;
    const [ax, ay] = this.pt(q.a);
    const [bx, by] = this.pt(q.b);
    const len = Math.hypot(bx - ax, by - ay);
    const w = textWidth(h * s, text);
    if (len < w + 2 * s) return false;
    const flat = Math.abs(bx - ax) >= Math.abs(by - ay);
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const at = Math.min(Math.max(t * len, w / 2 + s), len - w / 2 - s) / len;
      for (const side of [1, -1]) {
        const off = side * ((h / 2 + 1) * s + (q.label ? odOfLabel(q.label) / 2 : 0));
        const x = ax + (bx - ax) * at + (flat ? 0 : -off);
        const y = ay + (by - ay) * at + (flat ? off : 0);
        const hw = (flat ? w : h * s) / 2;
        const hh = (flat ? h * s : w) / 2;
        if (!this.P.free({ x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh })) continue;
        this.P.text('FP-ANNO', x, y, h, text, { align: 'center', vAlign: 'middle', rotationDeg: flat ? 0 : 90 });
        return true;
      }
    }
    return false;
  }
}

const LAYER: Record<FloorPipe['service'], string> = { cold: 'P-DOMW-COLD', hot: 'P-DOMW-HOTW', return: 'P-DOMW-RETN', drain: 'P-SANR-PIPE', garage: 'P-SANR-PIPE' };

function drawFixtures(v: Plan, l: PlLevel, keep: (t: FixtureType) => boolean): Set<string> {
  const used = new Set<string>();
  for (const f of l.fixtures) {
    if (!keep(f.type)) continue;
    const at = v.pt(f);
    const { w, d } = FIXTURES[f.type];
    const turned = Math.round(f.rot / 90) % 2 !== 0;
    const [hw, hh] = turned ? [d / 2, w / 2] : [w / 2, d / 2];
    v.c.b.insert(fixtureBlock(f.type), ...at, (360 - f.rot) % 360, { TAG: FIXTURES[f.type].tag }, M, 'P-SANR-FIXT');
    v.P.addHard({ x0: at[0] - hw * M, y0: at[1] - hh * M, x1: at[0] + hw * M, y1: at[1] + hh * M });
    used.add(fixtureBlock(f.type));
  }
  return used;
}

/** Size texts: along the pipe where there is room, else a leader; single connections are in the table. */
function labels(v: Plan, pipes: FloorPipe[], text: (q: FloorPipe) => string): void {
  const s = v.c.sheet.scale;
  const seen: { x: number; y: number; t: string }[] = [];
  for (const q of [...pipes].sort((a, b) => b.length - a.length)) {
    const t = text(q);
    const mid = v.pt({ x: (q.a.x + q.b.x) / 2, y: (q.a.y + q.b.y) / 2 });
    if (seen.some((o) => o.t === t && Math.hypot(o.x - mid[0], o.y - mid[1]) < 35 * s)) continue;
    if (q.ends === 1 && q.length < 1.5) continue;
    if (v.along(q, t) || (q.ends > 1 && q.length > 0.3 && v.P.callout(mid, [t], 2.5))) seen.push({ x: mid[0], y: mid[1], t });
  }
}

function drawShafts(v: Plan, x: PlSheetData, text: (tag: string) => string[]): void {
  const s = v.c.sheet.scale;
  for (const q of x.p.shafts) {
    const [cx, cy] = v.pt(q);
    v.c.b.rect('P-SHFT', cx - 350, cy - 300, 700, 600);
    v.P.addHard({ x0: cx - 350, y0: cy - 300, x1: cx + 350, y1: cy + 300 });
  }
  for (const q of x.p.shafts) {
    const at = v.pt(q);
    if (!v.P.callout([at[0] + 350, at[1] + 300], [q.tag, ...text(q.tag)], 2.5, [45, 30, 60, 135, 150, 0, 315, 225, 90, 270])) v.P.text('FP-ANNO', at[0], at[1] + 300 + 3 * s, 2.5, q.tag, { align: 'center', vAlign: 'middle' });
  }
}

const storeysOfLevel = (x: PlSheetData, l: PlLevel): typeof x.d.storeys => x.d.storeys.filter((q) => q.levelId === l.id);
const subtitle = (x: PlSheetData, l: PlLevel, s: number): string => {
  const st = storeysOfLevel(x, l);
  const zs = st.map((q) => lvl(q.z));
  return `SCALE 1:${s}   FLOOR LEVEL ${st.length > 1 ? `${zs[0]} TO ${zs[zs.length - 1]}, TYPICAL FOR ${st.length} FLOORS` : zs[0]}`;
};

function side(c: SheetCtx, blocks: Set<string>, lines: [string, string][], notes: string[], extra?: ReturnType<typeof mk>): void {
  let y = 574;
  y -= drawSymbolLegend(c, 651, y, 86, { blocks: [...blocks], lines }).h + 6;
  if (extra && y - extra.rows.length * 6 - 12 > 150) y -= drawTable(c, 651, y, extra.cols, extra.rows, { title: extra.title, th: extra.th }).h + 8;
  drawNotes(c, 651, y, 178, 'NOTES', notes, 2.5);
}

export const hasWater = (x: PlSheetData, l: PlLevel): boolean => (x.d.floorPipes[l.id] ?? []).some((q) => q.service === 'cold' || q.service === 'hot') || x.d.mains.some((q) => q.levelId === l.id && q.service === 'cold');
export const hasDrains = (x: PlSheetData, l: PlLevel): boolean => l.fixtures.some((f) => f.type === 'rd' || f.type === 'gd') || (x.d.floorPipes[l.id] ?? []).some((q) => q.service === 'drain');

function mainLabels(v: Plan, list: MainPipe[]): void {
  const done = new Set<string>();
  for (const q of [...list].sort((a, b) => Math.hypot(b.a.x - b.b.x, b.a.y - b.b.y) - Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y))) {
    if (done.has(q.label)) continue;
    if (v.along(q, q.label) || v.P.callout(v.pt({ x: (q.a.x + q.b.x) / 2, y: (q.a.y + q.b.y) / 2 }), [q.label], 2.5)) done.add(q.label);
  }
}

/** The tank room of the level: outline, tank in its material, pump sets, heaters and suction pipes. */
function drawPlant(v: Plan, x: PlSheetData, l: PlLevel): void {
  const quad = (b: { x: number; y: number; rot: number; w: number; d: number }): Pt[] => {
    const a = (b.rot * Math.PI) / 180;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, w]) => v.pt({ x: b.x + ((u * b.w) / 2) * Math.cos(a) - ((w * b.d) / 2) * Math.sin(a), y: b.y + ((u * b.w) / 2) * Math.sin(a) + ((w * b.d) / 2) * Math.cos(a) }));
  };
  const boxOf = (q: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } => ({ x0: Math.min(...q.map((t) => t[0])), y0: Math.min(...q.map((t) => t[1])), x1: Math.max(...q.map((t) => t[0])), y1: Math.max(...q.map((t) => t[1])) });
  for (const r of [x.d.plant.ground, x.d.plant.roof]) {
    if (!r || r.levelId !== l.id) continue;
    const t = r.tank;
    const all = r.kind === 'ground' ? x.d.water : null;
    if (r.drawn) v.c.b.polyline('P-SHFT', r.room.map((q) => v.pt(q)), true);
    const body = quad(r.body);
    if (t.round) for (const q of roundTanks(r)) { const [cx, cy] = v.pt(q); v.c.b.circle('P-EQPM', cx, cy, q.dia * 500); }
    else {
      v.c.b.polyline('P-EQPM', body, true);
      v.c.b.polyline('P-EQPM', quad({ ...r.body, w: r.body.w - 2 * t.wall, d: r.body.d - 2 * t.wall }), true);
      if (t.compartments > 1) { const m = quad({ ...r.body, w: 0.001 }); v.c.b.line('P-EQPM', m[0][0], m[0][1], m[3][0], m[3][1]); }
    }
    v.P.addHard(boxOf(body));
    for (const b of r.blocks) {
      if (!b.placed) continue;
      for (const q of b.items) {
        const [cx, cy] = v.pt(q);
        if (b.kind === 'pumps' && !q.vessel) v.c.b.insert('P-PUMP', cx, cy, 90 - b.rot, {}, 400, 'P-EQPM');
        else v.c.b.circle('P-EQPM', cx, cy, q.dia * 500);
      }
      v.P.addHard(boxOf(quad(b)));
    }
    v.pipes('P-DOMW-COLD', [...r.suction, ...balancePipes(r)].map((q) => ({ ...q, label: r.suctionPipe.label })));
    const name = `${t.tag}, ${t.volumeM3} m3 ${TANK_FAMILIES[t.material].short}${t.round ? ` (${t.round} TANKS)` : ''}`;
    v.P.callout([(body[0][0] + body[2][0]) / 2, (body[0][1] + body[2][1]) / 2], [name], 2.5, [180, 200, 160, 0, 270, 225, 315, 135, 45]);
    const sets = [...(all?.transfer ? [all.transfer] : []), ...x.d.water.zones.flatMap((z) => [...(z.pumps ? [z.pumps] : [])])];
    for (const b of r.blocks) if (b.placed) {
      const s = sets.find((q) => q.tag === b.tag);
      v.P.callout(v.pt(b), [s ? `${b.tag}: ${s.duty}+${s.standby}` : b.tag], 2.5, [90, 60, 120, 45, 135, 0, 180, 270, 300, 240]);
    }
  }
}

export function drawWaterPlan(c: SheetCtx, x: PlSheetData, l: PlLevel): void {
  const { p, d } = x;
  const s = c.sheet.scale;
  const v = new Plan(c, base(l.underlay, contentOf(x, l)));
  sheetTitle(c, 28, 574, `WATER SUPPLY PLAN - ${l.name.toUpperCase()}`, subtitle(x, l, s));
  const used = drawFixtures(v, l, (t) => FIXTURES[t].supplyIn > 0);
  const pipes = (d.floorPipes[l.id] ?? []).filter((q) => q.service === 'cold' || q.service === 'hot');
  for (const k of ['cold', 'hot'] as const) v.pipes(LAYER[k], pipes.filter((q) => q.service === k));
  // from the drop in the wall to the fixture, a dot at the drop
  for (const q of connections(l, pipes)) {
    const [m, n] = [v.pt(q.a), v.pt(q.b)];
    c.b.line(LAYER[q.service], m[0], m[1], n[0], n[1]);
    c.b.circle(LAYER[q.service], m[0], m[1], 0.6 * s);
  }
  const mains = d.mains.filter((q) => q.levelId === l.id && WATER.has(q.service));
  v.pipes('P-DOMW-COLD', mains.filter((q) => q.service === 'cold'));
  v.pipes('P-DOMW-HOTW', mains.filter((q) => q.service === 'hot'));
  v.pipes('P-DOMW-RETN', mains.filter((q) => q.service === 'return'));
  drawPlant(v, x, l);
  // isolating valve at the shaft
  for (const q of pipes) {
    const shaft = p.shafts.find((t) => t.id === q.shaftId);
    if (q.service !== 'cold' || !shaft || Math.hypot(q.a.x - shaft.x, q.a.y - shaft.y) > 0.3 || q.length < 0.8) continue;
    const [ax, ay] = v.pt(q.a);
    const [bx, by] = v.pt(q.b);
    const u = Math.min(0.55, q.length / 2) * M;
    const k = Math.hypot(bx - ax, by - ay);
    c.b.insert('P-VALV-GATE', ax + ((bx - ax) / k) * u, ay + ((by - ay) / k) * u, bx === ax ? 90 : 0, {}, 3 * s, 'P-DOMW-VALV');
    used.add('P-VALV-GATE');
  }
  const st = new Set(storeysOfLevel(x, l).map((q) => q.index));
  drawShafts(v, x, (tag) => d.water.zones.flatMap((z) => z.risers.filter((r) => r.shaftTag === tag && r.segments.some((q) => st.has(q.storey))).map((r) => {
    const own = r.segments.filter((q) => st.has(q.storey));
    const [a, b] = [own[0].label, own[own.length - 1].label];
    return `${z.tag} ${r.service === 'hot' ? 'HWS' : 'CWS'} ${a === b ? a : `${a} TO ${b}`}`;
  })));
  mainLabels(v, mains);
  labels(v, pipes, (q) => q.label);
  const types = [...new Set(l.fixtures.map((f) => f.type))].filter((t) => FIXTURES[t].supplyIn > 0);
  const hot = pipes.some((q) => q.service === 'hot') || mains.some((q) => q.service === 'hot');
  const type = new Map(l.fixtures.map((f) => [f.id, f.type]));
  const size = (t: FixtureType, service: 'cold' | 'hot'): string => {
    if (FIXTURES[t].ipc[1][service === 'hot' ? 1 : 0] === 0 && !(t === 'heater' && service === 'cold')) return '-';
    // the largest connection of this type on the floor
    const own = pipes.filter((q) => q.service === service && q.fixtureId && type.get(q.fixtureId) === t).sort((a, b) => b.sizeIn - a.sizeIn)[0];
    return (own ?? pickWater(0, p.settings.pipe, 1, FIXTURES[t].supplyIn)).label;
  };
  side(c, used, [['P-DOMW-COLD', 'COLD WATER'], ...(hot ? [['P-DOMW-HOTW', 'HOT WATER'] as [string, string]] : [])], [
    ...(types.length ? ['Pipes are at high level above the ceiling, with drops to the fixtures.', 'Pipes without a size are fixture connections; see the table.'] : ['Tanks, pumps and headers are shown to their design size. See the pump room sheet.']),
    'Fit an isolating valve at each shaft, wet room and fixture.',
    ...(hot ? [`Insulate hot water pipes. Mixing valves at showers and public lavatories (${clause(p.code, p.settings, 'hot')}).`] : []),
    'Pipe positions are diagrammatic. Coordinate them on site with the other services.'
  ], types.length ? mk('FIXTURE CONNECTIONS', [['FIXTURE', 'CWS', ...(hot ? ['HWS'] : [])], ...types.map((t) => [FIXTURES[t].label.toUpperCase(), size(t, 'cold'), ...(hot ? [size(t, 'hot')] : [])])], 2.5) : undefined);
}

export function drawDrainPlan(c: SheetCtx, x: PlSheetData, l: PlLevel): void {
  const { p, d } = x;
  const s = c.sheet.scale;
  const v = new Plan(c, base(l.underlay, contentOf(x, l)));
  sheetTitle(c, 28, 574, `DRAINAGE PLAN - ${l.name.toUpperCase()}`, subtitle(x, l, s));
  const used = drawFixtures(v, l, (t) => FIXTURES[t].trapIn > 0 || t === 'rd');
  const pipes = (d.floorPipes[l.id] ?? []).filter((q) => q.service === 'drain' || q.service === 'garage');
  for (const k of ['drain', 'garage'] as const) v.pipes(LAYER[k], pipes.filter((q) => q.service === k), true);
  // fall arrow on the pipes long enough for it
  for (const q of pipes) {
    if ((q.length * M) / s < 14) continue;
    const [ax, ay] = v.pt(q.a);
    const [bx, by] = v.pt(q.b);
    const L = Math.hypot(bx - ax, by - ay);
    const [ux, uy] = [(ax - bx) / L, (ay - by) / L];
    const [mx, my] = [bx + ux * L * 0.12, by + uy * L * 0.12];
    c.b.solid('P-SANR-PIPE', [[mx + ux * 2.5 * s, my + uy * 2.5 * s], [mx - uy * s, my + ux * s], [mx + uy * s, my - ux * s]]);
  }
  const isLow = l.id === p.levels[0].id;
  if (d.drainage.sumps.length && isLow) {
    d.drainage.sumps.forEach((q, i) => {
      const [cx, cy] = v.pt(sumpPoint(p, d.drainage.sumps, i));
      const x0 = cx - 500 * q.width;
      c.b.rect('P-EQPM', x0, cy - 500 * q.width, q.width * M, q.width * M);
      v.P.addHard({ x0, y0: cy - 500 * q.width, x1: x0 + q.width * M, y1: cy + 500 * q.width });
      v.P.callout([x0, cy + 500 * q.width], [`${q.tag} ${q.width.toFixed(1)} x ${q.width.toFixed(1)} x ${q.depth.toFixed(2)} DEEP`], 2.5, [135, 150, 120, 180, 90, 45, 225]);
    });
  }
  if (isLow) v.pipes('P-SANR-PIPE', d.mains.filter((q) => q.service === 'drain' && q.levelId === l.id && d.drainage.sumps.some((e) => e.tag === q.to)), true);
  const oi = d.drainage.interceptor;
  if (oi && isLow) {
    v.pipes('P-SANR-PIPE', d.mains.filter((q) => q.service === 'garage' && q.levelId === l.id), true);
    const put = (q: Point, w: number, h: number, text: string): void => {
      const [cx, cy] = v.pt(q);
      const r = { x0: cx - w * 500, y0: cy - h * 500, x1: cx + w * 500, y1: cy + h * 500 };
      c.b.rect('P-EQPM', r.x0, r.y0, w * M, h * M);
      v.P.addHard(r);
      v.P.callout([cx, r.y1], [text], 2.5, [90, 60, 120, 45, 135, 270, 0, 180]);
    };
    put(trapPoint(p), 0.6, 0.6, 'SAND TRAP 600 x 600');
    put(interceptorPoint(p, oi.length), oi.length, oi.width, `${oi.tag} ${oi.volumeM3.toFixed(1)} m3`);
  }
  const st = new Set(storeysOfLevel(x, l).map((q) => q.index));
  const above = !storeysOfLevel(x, l)[0].below;
  drawShafts(v, x, (tag) => (above ? d.drainage.stacks.filter((q) => q.shaftTag === tag).map((q) => `${q.tag} ${drainLabel(q.sizeIn)}${q.loads.some((n) => st.has(n.storey)) ? '' : ' (PASSING)'} + VENT ${drainLabel(q.ventIn)}`) : []));
  if (d.leaders.length && l.use !== 'garage') for (const q of d.leaders) {
    // on the roof: the drain, the pipe under the slab and the leader; below: the leader that passes
    const [cx, cy] = v.pt(q.at);
    if (l.use === 'roof') {
      const c1 = { x: q.at.x, y: q.drain.y };
      v.pipes('P-STRM-PIPE', [{ a: q.drain, b: c1, label: '' }, { a: c1, b: q.at, label: '' }].filter((e) => Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y) > 0.02), true);
      if (q.id.startsWith('auto-')) c.b.insert(fixtureBlock('rd'), ...v.pt(q.drain), 0, {}, 1000, 'P-SANR-FIXT');
    }
    c.b.circle('P-STRM-PIPE', cx, cy, 80);
    v.P.addHard({ x0: cx - 80, y0: cy - 80, x1: cx + 80, y1: cy + 80 });
    v.P.callout([cx, cy], [`${q.tag} ${drainLabel(d.drainage.storm!.leaderIn)}`], 2.5);
  }
  labels(v, pipes, (q) => `${q.label} ${q.slope}%`);
  const types = [...new Set(l.fixtures.map((f) => f.type))].filter((t) => FIXTURES[t].trapIn > 0);
  const garage = l.use === 'garage';
  side(c, used, l.use === 'roof' ? [['P-STRM-PIPE', 'RAIN WATER PIPE']] : [['P-SANR-PIPE', garage ? 'GARAGE DRAIN' : 'SOIL AND WASTE']], garage ? [
    `Garage drains run to the sand trap, the oil interceptor and the sump pit (${clause(p.code, p.settings, 'oil')}).`,
    'Lay the garage floor to a fall of at least 1 % towards the drains. Heavy duty covers.',
    'Provide cleanouts at changes of direction and at the end of each run.',
    'Pipe positions are diagrammatic. Coordinate them on site with the structure.'
  ] : l.use === 'roof' ? [
    `Rainfall ${p.settings.rainfall} mm/h (${clause(p.code, p.settings, 'storm')}). The pipe from the drain to its leader hangs under the roof slab at 1 %.`,
    'Lay the roof to a fall of at least 1 % towards the drains.',
    'Provide overflow openings in the parapet 50 mm above the drain level.',
    'Rain water runs in its own pipes and does not enter the soil drain.'
  ] : [
    'Drains of this floor hang below its slab.',
    'Pipes without a size are fixture connections; see the table.',
    `Falls: ${clause(p.code, p.settings, 'slope')}. Arrows show the flow.`,
    `Provide cleanouts at the end of each branch and at changes of direction (${clause(p.code, p.settings, 'cleanout')}).`,
    'Pipe positions are diagrammatic. Coordinate them on site with the structure.'
  ], types.length ? mk('FIXTURE CONNECTIONS', [['FIXTURE', 'DRAIN'], ...types.map((t) => [FIXTURES[t].label.toUpperCase(), drainLabel(FIXTURES[t].trapIn)])], 2.5) : undefined);
}

// ── site ──
const siteBase = (x: PlSheetData): Base => {
  const b = buildingBox(x.p);
  const l = x.p.levels.find((q) => !q.below) ?? x.p.levels[0];
  const inner = base(l.underlay, [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y1 }, ...x.p.shafts]);
  const far = [...x.d.drainage.chambers, sewerPoint(x.p), ...x.d.mains.filter((q) => q.service === 'storm').flatMap((q) => [q.a, q.b])];
  const a = inner.area;
  const area = { x0: Math.min(a.x0, ...far.map((q) => q.x - 1.5)), x1: Math.max(a.x1, ...far.map((q) => q.x + 1.5)), y0: Math.min(a.y0, ...far.map((q) => -q.y - 1.5)), y1: Math.max(a.y1, ...far.map((q) => -q.y + 1.5)) };
  // the grid belongs to the floor plans
  return { arch: { ...inner.arch, axesX: [], axesY: [], area }, area };
};
export const siteScale = (x: PlSheetData): number => pickScale(siteBase(x));

export function drawSitePlan(c: SheetCtx, x: PlSheetData): void {
  const { p, d } = x;
  const s = c.sheet.scale;
  const v = new Plan(c, siteBase(x));
  sheetTitle(c, 28, 574, 'OUTSIDE DRAINAGE PLAN', `SCALE 1:${s}   LEVELS IN METRES FROM THE GROUND FLOOR`);
  const ch = d.drainage.chambers;
  const sewer = sewerPoint(p);
  const mains = d.mains.filter((q) => (q.service === 'drain' && !d.drainage.sumps.some((e) => e.tag === q.to)) || q.service === 'pumped');
  const storm = d.mains.filter((q) => q.service === 'storm');
  v.pipes('P-STRM-PIPE', storm, true);
  v.pipes('P-SANR-PIPE', mains.filter((q) => q.service === 'drain'), true);
  v.pipes('P-SANR-PUMP', mains.filter((q) => q.service === 'pumped'));
  // each run between two chambers is its own straight pipe
  ch.forEach((q, i) => v.pipes('P-SANR-PIPE', [{ a: q, b: ch[i + 1] ?? sewer, label: drainLabel(q.next.sizeIn) }], true));
  for (const q of p.shafts) {
    const [cx, cy] = v.pt(q);
    c.b.rect('P-SHFT', cx - 350, cy - 300, 700, 600);
    v.P.addHard({ x0: cx - 350, y0: cy - 300, x1: cx + 350, y1: cy + 300 });
  }
  const r = Math.max(400, 2 * s);
  for (const q of ch) {
    const [cx, cy] = v.pt(q);
    c.b.rect('P-SITE', cx - r, cy - r, 2 * r, 2 * r);
    c.b.rect('P-SITE', cx - 0.7 * r, cy - 0.7 * r, 1.4 * r, 1.4 * r);
    v.P.addHard({ x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r });
  }
  const [sx, sy] = v.pt(sewer);
  c.b.circle('P-SITE', sx, sy, r);
  v.P.addHard({ x0: sx - r, y0: sy - r, x1: sx + r, y1: sy + r });
  if (storm.length) {
    const [ox, oy] = v.pt(outfallPoint(p));
    c.b.circle('P-SITE', ox, oy, r);
    v.P.addHard({ x0: ox - r, y0: oy - r, x1: ox + r, y1: oy + r });
    v.P.callout([ox, oy], ['STORM OUTFALL', 'CONFIRM LEVEL ON SITE'], 2.5, [270, 0, 300, 45, 90, 180, 135]);
    for (const q of d.leaders) v.P.callout(v.pt(q.at), [q.tag], 2.5);
  }
  for (const q of ch) {
    const [cx, cy] = v.pt(q);
    v.P.callout([cx, cy - r], [`${q.tag}  ${q.size}`, `CL ${lvl(q.ground)}  IL ${lvl(q.invert)}`, `DEPTH ${q.depth.toFixed(2)} m`], 2.5, [270, 250, 290, 235, 305, 90, 45, 135, 0, 180]);
  }
  v.P.callout([sx, sy - r], ['PUBLIC SEWER', `IL ${lvl(p.settings.sewerInvert)}`], 2.5, [270, 0, 300, 45, 90, 180, 135]);
  for (const q of p.shafts) {
    const at = v.pt(q);
    v.P.callout([at[0], at[1] + 300], [q.tag, ...d.drainage.stacks.filter((t) => t.shaftTag === q.tag).map((t) => `${t.tag} TO ${drainLabel(t.baseIn)}`)], 2.5);
  }
  ch.forEach((q, i) => {
    const to = ch[i + 1] ?? sewer;
    const t = `${drainLabel(q.next.sizeIn)}  ${q.next.slope}%  ${q.next.length.toFixed(1)} m`;
    if ((q.x !== to.x && q.y !== to.y) || !v.along({ a: q, b: to }, t)) v.P.callout(v.pt({ x: (q.x + to.x) / 2, y: (q.y + to.y) / 2 }), [t], 2.5, [45, 30, 60, 90, 135, 0, 270, 300]);
  });
  mainLabels(v, [...mains.filter((q) => q.service === 'pumped'), ...storm]);
  side(c, new Set(), [['P-SANR-PIPE', 'DRAIN'], ...(storm.length ? [['P-STRM-PIPE', 'RAIN WATER DRAIN'] as [string, string]] : []), ...(d.drainage.sumps.length ? [['P-SANR-PUMP', 'PUMPED DISCHARGE'] as [string, string]] : [])], [
    'Check the level and position of the public sewer on site before any work starts.',
    `Drain sizes and falls: ${clause(p.code, p.settings, 'drain')}.`,
    'Chamber sizes by depth are usual practice, not code values.',
    'Rain water runs in its own system and is not connected to these chambers.',
    ...(storm.length ? ['Fit a gully or an inspection chamber at each foot and change of direction of the rain water drain.'] : []),
    'CL = cover level, IL = invert level.'
  ], mk('CHAMBER SCHEDULE', [['TAG', 'CL', 'IL', 'DEPTH', 'SIZE'], ...ch.slice(0, 26).map((q) => [q.tag, lvl(q.ground), lvl(q.invert), q.depth.toFixed(2), q.size])], 2.5));
}

/** Longitudinal section of the outside drain. */
export function drawProfile(c: SheetCtx, x: PlSheetData, vs: number): void {
  const { p, d } = x;
  const ch = d.drainage.chambers;
  const s = c.sheet.scale;
  const total = ch.reduce((a, q) => a + q.next.length, 0);
  sheetTitle(c, 28, 574, 'OUTSIDE DRAINAGE - LONGITUDINAL SECTION', `HORIZONTAL 1:${s}   VERTICAL 1:${vs}   LEVELS IN METRES FROM THE GROUND FLOOR`);
  const low = Math.min(p.settings.sewerInvert, ch[ch.length - 1].next.invertEnd);
  const datum = Math.floor(low - 0.5);
  const x0 = 100;
  const rows = [['COVER LEVEL', 16], ['INVERT LEVEL', 16], ['DEPTH, m', 16], ['DISTANCE, m', 16], ['PIPE AND FALL', 14]] as const;
  const yT = 250;
  const X = (m: number): number => PX(c, x0 + (m * M) / s);
  const Y = (z: number): number => PY(c, yT + 6) + ((z - datum) * M * s) / vs;
  const P = new Placer(c, { x0: PX(c, 24), y0: PY(c, 80), x1: PX(c, 826), y1: PY(c, 550) });
  const xe = X(total);
  c.b.line('P-SITE', X(0) - 10 * s, Y(p.settings.siteLevel), xe + 10 * s, Y(p.settings.siteLevel));
  P.text('FP-ANNO', X(0) - 12 * s, Y(p.settings.siteLevel), 2.5, `GROUND ${lvl(p.settings.siteLevel)}`, { align: 'right', vAlign: 'middle' });
  c.b.line('P-SITE', X(0), Y(datum), xe, Y(datum));
  P.text('FP-ANNO', X(0) - 3 * s, Y(datum) + 2 * s, 2.5, `DATUM ${lvl(datum)}`, { align: 'right', vAlign: 'middle' });
  let y = yT;
  const mid: number[] = [];
  for (const [t, h] of rows) {
    c.b.line('FP-TABL', PX(c, 28), PY(c, y), xe + 12 * s, PY(c, y));
    c.b.text('FP-TABL', PX(c, 31), PY(c, y - h / 2), 2.5, t, { vAlign: 'middle' });
    mid.push(PY(c, y - h / 2));
    y -= h;
  }
  c.b.line('FP-TABL', PX(c, 28), PY(c, y), xe + 12 * s, PY(c, y));
  for (const q of [PX(c, 28), xe + 12 * s]) c.b.line('FP-TABL', q, PY(c, yT), q, PY(c, y));
  let at = 0;
  const w = 3 * s;
  const cell = (row: number, px: number, t: string): void => c.b.text('FP-TABL', px, mid[row], 2.5, t, { rotationDeg: 90, align: 'center', vAlign: 'middle' });
  ch.forEach((q) => {
    const px = X(at);
    c.b.rect('P-SITE', px - w, Y(q.invert), 2 * w, Y(q.ground) - Y(q.invert));
    P.addHard({ x0: px - w, y0: Y(q.invert), x1: px + w, y1: Y(q.ground) });
    P.text('FP-ANNO', px, Y(q.ground) + 4 * s, 3, q.tag, { align: 'center', vAlign: 'middle' });
    c.b.line('A-GRID', px, Y(datum), px, PY(c, y));
    cell(0, px - 2.2 * s, lvl(q.ground));
    cell(1, px - 2.2 * s, lvl(q.invert));
    cell(2, px - 2.2 * s, q.depth.toFixed(2));
    cell(3, px - 2.2 * s, at.toFixed(1));
    const nx = X(at + q.next.length);
    const top = q.next.sizeIn * 0.0254;
    c.b.line('P-SANR-PIPE', px + w, Y(q.invert), nx - w, Y(q.next.invertEnd));
    c.b.line('P-SANR-PIPE', px + w, Y(q.invert + top), nx - w, Y(q.next.invertEnd + top));
    const t = `${drainLabel(q.next.sizeIn)} ${q.next.slope}%`;
    const fits = nx - px > textWidth(2.5 * s, t) + 3 * s;
    c.b.text('FP-TABL', (px + nx) / 2, mid[4], fits ? 2.5 : 1.8, fits ? t : drainLabel(q.next.sizeIn), { align: 'center', vAlign: 'middle' });
    at += q.next.length;
  });
  const arrive = Y(ch[ch.length - 1].next.invertEnd);
  if (arrive - Y(p.settings.sewerInvert) > 9 * s) for (const o of [-w, 0]) c.b.line('P-SANR-PIPE', xe + o, arrive, xe + o, Y(p.settings.sewerInvert) + 7.5 * s);
  c.b.circle('P-SITE', xe, Y(p.settings.sewerInvert) + 4 * s, 4 * s);
  P.addHard({ x0: xe - 4 * s, x1: xe + 4 * s, y0: Y(p.settings.sewerInvert), y1: Y(p.settings.sewerInvert) + 8 * s });
  P.callout([xe + 4 * s, Y(p.settings.sewerInvert) + 4 * s], ['PUBLIC SEWER', `IL ${lvl(p.settings.sewerInvert)}`, `DRAIN ARRIVES ${lvl(ch[ch.length - 1].next.invertEnd)}`], 2.5, [0, 30, 330, 45, 90]);
  c.b.line('A-GRID', xe, Y(datum), xe, PY(c, y));
  cell(1, xe - 2.2 * s, lvl(ch[ch.length - 1].next.invertEnd));
  cell(3, xe - 2.2 * s, at.toFixed(1));
}
/** Horizontal and vertical scale of the section. */
export function profileScale(x: PlSheetData): [number, number] {
  const total = x.d.drainage.chambers.reduce((a, q) => a + q.next.length, 0);
  const deep = Math.max(1, x.p.settings.siteLevel - Math.min(x.p.settings.sewerInvert, ...x.d.drainage.chambers.map((q) => q.next.invertEnd))) + 1.5;
  return [[50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 1000, 2000].find((s) => (total * M) / s <= 640) ?? 5000, [10, 15, 20, 25, 30, 40, 50, 75, 100].find((s) => (deep * M) / s <= 270) ?? 200];
}
