/** Water and drainage riser diagrams, not to scale. Equal storeys are drawn once when the building is high. */
import { PX, PY, Placer, type SheetCtx, drawNotes, drawSymbolLegend, sheetTitle, textWidth } from '../../fireProtection/drawing/sheetKit';
import { clause } from '../codes';
import { plantPoint } from '../drainage';
import { drainLabel } from '../pipes';
import { range } from '../design';
import type { PumpSet, Riser, Shaft, Stack } from '../plTypes';
import { shaftsOf } from '../floors';
import { type PlSheetData, lvl } from './plKit';

interface Row { storeys: number[]; label: string }
const MAX_ROWS = 26;

/** Storeys as rows, lowest first; neighbours with the same key become one row in high buildings. */
function rowsOf(x: PlSheetData, key: (storey: number) => string): Row[] {
  const st = x.d.storeys;
  const rows: Row[] = [];
  for (const q of st) {
    const last = rows[rows.length - 1];
    if (st.length > MAX_ROWS && last && st[last.storeys[0]].levelId === q.levelId && key(last.storeys[0]) === key(q.index)) last.storeys.push(q.index);
    else rows.push({ storeys: [q.index], label: '' });
  }
  for (const r of rows) r.label = r.storeys.length > 1 ? `${range(x.d, r.storeys)}`.replace(/ \((\d+) of \d+\) to .*\((\d+) of \d+\)$/, ' ($1 to $2)') : st[r.storeys[0]].label;
  return rows;
}

const X0 = 26;
const X1 = 606;
const Y0 = 134;
const Y1 = 498;

class Frame {
  readonly P: Placer;
  readonly rh: number;
  constructor(readonly c: SheetCtx, readonly x: PlSheetData, readonly rows: Row[], title: string) {
    this.P = new Placer(c, { x0: PX(c, X0), y0: PY(c, 76), x1: PX(c, X1), y1: PY(c, 560) });
    this.rh = Math.min(26, (Y1 - Y0) / rows.length);
    sheetTitle(c, 28, 574, title, 'NOT TO SCALE   LEVELS IN METRES FROM THE GROUND FLOOR');
    rows.forEach((r, i) => {
      const y = PY(c, this.y(i));
      c.b.line('A-FLOR-LEVL', PX(c, X0), y, PX(c, X1), y);
      const zs = r.storeys.map((q) => x.d.storeys[q].z);
      this.P.text('FP-ANNO', PX(c, X0 + 1), y + 3 * c.sheet.scale, 2.5, r.label.toUpperCase(), { vAlign: 'middle' });
      if (this.rh > 9) this.P.text('FP-ANNO', PX(c, X0 + 1), y + 7 * c.sheet.scale, 2.5, zs.length > 1 ? `${lvl(zs[0])} TO ${lvl(zs[zs.length - 1])}` : lvl(zs[0]), { vAlign: 'middle' });
    });
    const top = PY(c, this.y(rows.length));
    c.b.line('A-FLOR-LEVL', PX(c, X0), top, PX(c, X1), top);
  }
  y = (row: number): number => Y0 + row * this.rh;
  rowOf = (storey: number): number => this.rows.findIndex((r) => r.storeys.includes(storey));
  /** Height of the branches of a storey. */
  at = (storey: number): number => this.y(this.rowOf(storey)) + 0.4 * this.rh;
  line(layer: string, x1: number, y1: number, x2: number, y2: number): void {
    const { c } = this;
    c.b.line(layer, PX(c, x1), PY(c, y1), PX(c, x2), PY(c, y2));
    this.P.addSoft({ x0: PX(c, Math.min(x1, x2) - 0.5), y0: PY(c, Math.min(y1, y2) - 0.5), x1: PX(c, Math.max(x1, x2) + 0.5), y1: PY(c, Math.max(y1, y2) + 0.5) });
  }
  sym(block: string, x: number, y: number, size: number, rot = 0, layer = 'P-DOMW-VALV'): void {
    this.c.b.insert(block, PX(this.c, x), PY(this.c, y), rot, {}, size * this.c.sheet.scale, layer);
    this.P.addHard({ x0: PX(this.c, x - size / 2), y0: PY(this.c, y - size / 2), x1: PX(this.c, x + size / 2), y1: PY(this.c, y + size / 2) });
  }
  text(x: number, y: number, t: string, align: 'left' | 'center' | 'right' = 'left'): void {
    this.P.text('FP-ANNO', PX(this.c, x), PY(this.c, y), 2.5, t, { align, vAlign: 'middle' });
  }
  /** Size text beside a vertical pipe. */
  beside(x: number, y1: number, y2: number, t: string): void {
    const [lo, hi] = [Math.min(y1, y2), Math.max(y1, y2)];
    const half = textWidth(2.5, t) / 2;
    for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const y = Math.max(lo + half, Math.min(hi - half, lo + (hi - lo) * f));
      if (hi - lo < 2 * half) break;
      for (const o of [-2.5, 2.5]) {
        const b = { x0: PX(this.c, x + o - 1.3), y0: PY(this.c, y - half), x1: PX(this.c, x + o + 1.3), y1: PY(this.c, y + half) };
        if (!this.P.free(b)) continue;
        this.P.text('FP-ANNO', PX(this.c, x + o), PY(this.c, y), 2.5, t, { align: 'center', vAlign: 'middle', rotationDeg: 90 });
        return;
      }
    }
    this.P.callout([PX(this.c, x), PY(this.c, (lo + hi) / 2)], [t], 2.5, [180, 160, 200, 0, 20, 340, 135, 45]);
  }
  tank(x: number, y: number, w: number, h: number, lines: string[]): void {
    const { c } = this;
    c.b.rect('P-EQPM', PX(c, x), PY(c, y), w * c.sheet.scale, h * c.sheet.scale);
    c.b.line('P-WATR', PX(c, x), PY(c, y + h - 4), PX(c, x + w), PY(c, y + h - 4));
    this.P.addHard({ x0: PX(c, x), y0: PY(c, y), x1: PX(c, x + w), y1: PY(c, y + h) });
    lines.forEach((t, i) => c.b.text('FP-ANNO', PX(c, x + w / 2), PY(c, y + h - 8 - i * 4.5), 2.5, t, { align: 'center', vAlign: 'middle' }));
  }
}

/** Runs of neighbouring segments with the same size. */
function runs(r: Riser): { label: string; from: number; to: number }[] {
  const out: { label: string; from: number; to: number }[] = [];
  r.segments.forEach((q, i) => {
    const last = out[out.length - 1];
    if (last && last.label === q.label) last.to = i;
    else out.push({ label: q.label, from: i, to: i });
  });
  return out;
}
const PER_PAGE = 13;

/** Shafts per sheet, so that the columns stay readable. */
export function waterPages(x: PlSheetData): Shaft[][] {
  const n = (s: Shaft): number => x.d.water.zones.reduce((a, z) => a + z.risers.filter((r) => r.shaftTag === s.tag).length, 0);
  return pages(x, n);
}
function pages(x: PlSheetData, n: (s: Shaft) => number): Shaft[][] {
  const out: Shaft[][] = [[]];
  let sum = 0;
  for (const s of shaftsOf(x.p)) {
    if (sum + n(s) > PER_PAGE && out[out.length - 1].length) {
      out.push([]);
      sum = 0;
    }
    out[out.length - 1].push(s);
    sum += n(s);
  }
  return out;
}

export function drawWaterRiser(c: SheetCtx, x: PlSheetData, shafts: Shaft[]): void {
  const { p, d } = x;
  const w = d.water;
  const zoneAt = (i: number): (typeof w.zones)[number] | undefined => w.zones.find((z) => z.storeys.includes(i));
  const mine = new Set(shafts.map((q) => q.tag));
  const rows = rowsOf(x, (i) => `${zoneAt(i)?.tag}|${w.zones.flatMap((z) => z.risers.filter((r) => mine.has(r.shaftTag)).map((r) => r.segments.find((q) => q.storey === i)?.label ?? (r.segments.length ? '-' : ''))).join()}`);
  const f = new Frame(c, x, rows, `WATER RISER DIAGRAM - ${shafts.map((q) => q.tag).join(', ')}`);
  const cols = w.zones.flatMap((z) => z.risers.filter((r) => mine.has(r.shaftTag)).map((r) => ({ z, r })));
  const step = Math.min(56, 455 / Math.max(1, cols.length));
  const xOf = (i: number): number => 146 + i * step;
  const roofY = f.y(rows.length) + 34;
  // tanks
  f.tank(30, 88, 46, 30, [w.ground.tag, `${w.ground.volumeM3} m3`, ...(d.plant.ground && d.plant.ground.levelId !== p.levels[0].id ? [`ON ${(p.levels.find((l) => l.id === d.plant.ground!.levelId)?.name ?? '').toUpperCase()}`] : [])]);
  if (w.roof) f.tank(30, roofY - 12, 46, 24, [w.roof.tag, `${w.roof.volumeM3} m3`]);
  const low: { set: PumpSet; done: (y: number) => void }[] = [];
  const pumpOn = (px: number, y: number, set: PumpSet): void => {
    f.sym('P-VALV-GATE', px - 7, y, 3);
    f.sym('P-PUMP', px, y, 5, 0, 'P-EQPM');
    f.sym('P-VALV-CHCK', px + 7, y, 3);
    f.sym('P-VALV-GATE', px + 12, y, 3);
    f.text(px + 16, y + 2.6, set.tag);
  };
  if (w.transfer && w.roof) {
    low.push({ set: w.transfer, done: (y) => {
      const tx = 126;
      f.line('P-DOMW-COLD', 76, y, tx, y);
      f.line('P-DOMW-COLD', tx, y, tx, roofY + 6);
      f.line('P-DOMW-COLD', tx, roofY + 6, 76, roofY + 6);
      f.beside(tx, f.y(0), f.y(rows.length), `TRANSFER ${w.transferMain!.label}`);
    } });
  }
  let roofNo = 0;
  const legs = new Map<string, number>();
  for (const z of w.zones) {
    const own = cols.map((q, i) => ({ ...q, i })).filter((q) => q.z === z);
    if (own.length === 0) continue;
    const end = xOf(own[own.length - 1].i);
    if (z.kind === 'booster') {
      low.push({ set: z.pumps!, done: (y) => {
        f.line('P-DOMW-COLD', 76, y, end, y);
        legs.set(z.tag, y);
      } });
    } else {
      const y = f.y(rows.length) + 22 - 9 * roofNo++;
      f.line('P-DOMW-COLD', 76, y, end, y);
      if (z.pumps) pumpOn(92, y, z.pumps);
      legs.set(z.tag, y);
    }
  }
  const gap = Math.min(9, 34 / Math.max(1, low.length));
  low.forEach((q, i) => {
    const y = 122 - gap * (i + 0.6);
    q.done(y);
    pumpOn(92, y, q.set);
  });
  cols.forEach(({ z, r }, i) => {
    const cx = xOf(i);
    const layer = r.service === 'hot' ? 'P-DOMW-HOTW' : 'P-DOMW-COLD';
    const start = legs.get(z.tag)!;
    if (r.service === 'hot' && z.heater) {
      f.c.b.circle('P-EQPM', PX(c, cx), PY(c, start), 4 * c.sheet.scale);
      f.P.addHard({ x0: PX(c, cx - 4), y0: PY(c, start - 4), x1: PX(c, cx + 4), y1: PY(c, start + 4) });
    }
    const y = r.segments.map((q) => f.at(q.storey));
    if (r.service === 'hot' && z.heater) {
      // return from the last storey to the heater
      const [end, ry] = [y[y.length - 1], start + (y[0] > start ? 2 : -2)];
      const rx = cx - 6;
      f.line('P-DOMW-RETN', cx, end, rx, end);
      f.line('P-DOMW-RETN', rx, end, rx, ry);
      f.line('P-DOMW-RETN', rx, ry, cx - 3.4, ry);
      f.beside(rx, y[0], end === y[0] ? start : end, `RETURN ${z.heater.returnLabel}`);
      if (!f.P.callout([PX(c, cx + 4), PY(c, start)], [z.heater.tag, z.heater.pump.tag], 2.5, [300, 315, 45, 60, 330, 30, 270, 90])) f.text(cx + 5, start - 5, z.heater.tag);
    }
    f.line(layer, cx, start, cx, y[y.length - 1]);
    const seen = new Set<number>();
    r.segments.forEach((q, k) => {
      if (seen.has(y[k])) return;
      seen.add(y[k]);
      f.line(layer, cx, y[k], cx + 11, y[k]);
      f.sym('P-VALV-GATE', cx + 5, y[k], 3);
      const branch = (d.floorPipes[d.storeys[q.storey].levelId] ?? []).filter((t) => t.service === r.service && p.shafts.find((o) => o.id === t.shaftId)?.tag === r.shaftTag).sort((a, b) => b.sizeIn - a.sizeIn)[0];
      if (branch && step > 24) f.text(cx + 12, y[k], branch.label);
    });
    for (const q of runs(r)) f.beside(cx, q.from === 0 ? start : y[q.from - 1], y[q.to], q.label);
    const tip = y[y.length - 1];
    const dir = tip > start ? 1 : -1;
    f.text(cx, tip + dir * 3.5, `${r.shaftTag} ${z.tag}`, 'center');
  });
  // table beside the floors
  const s = c.sheet.scale;
  const tx = [612, 632, 656, 680];
  const head = PY(c, f.y(rows.length) + 7);
  ['ZONE', 'STATIC', 'FLOW', 'NEEDED'].forEach((t, i) => c.b.text('FP-TABL', PX(c, tx[i]), head, 2.5, t, { vAlign: 'middle' }));
  c.b.text('FP-TABL', PX(c, tx[1]), head + 4.5 * s, 2.5, 'PRESSURE, bar', { vAlign: 'middle' });
  rows.forEach((r, i) => {
    const list = r.storeys.flatMap((q) => w.zones.flatMap((z) => z.pressures.filter((t) => t.storey === q).map((t) => ({ ...t, tag: z.tag }))));
    if (list.length === 0) return;
    const y = PY(c, f.y(i) + 0.4 * f.rh);
    [list[0].tag, Math.max(...list.map((q) => q.staticBar)).toFixed(2), Math.min(...list.map((q) => q.residualBar)).toFixed(2), Math.max(...list.map((q) => q.needBar)).toFixed(2)].forEach((t, k) => c.b.text('FP-TABL', PX(c, tx[k]), y, 2.5, t, { vAlign: 'middle' }));
  });
  const hot = cols.some((q) => q.r.service === 'hot');
  const lg = drawSymbolLegend(c, 712, 574, 56, { blocks: ['P-VALV-GATE', 'P-VALV-CHCK', 'P-PUMP'], lines: [['P-DOMW-COLD', 'COLD WATER'], ...(hot ? [['P-DOMW-HOTW', 'HOT WATER'], ['P-DOMW-RETN', 'HOT WATER RETURN']] as [string, string][] : [])] });
  drawNotes(c, 712, 574 - lg.h - 8, 114, 'NOTES', [
    'One pump symbol stands for the whole set with its standby pump; see the pump schedule.',
    `Static pressure limit ${p.settings.maxStaticBar} bar (${clause(p.code, p.settings, 'pressure')}).`,
    d.water.zones.some((z) => z.pressures.some((q) => q.prv)) ? 'Fit a pressure reducing valve on the storeys above the limit.' : 'The pressure zones keep every storey under the limit without pressure reducing valves.',
    'Fit an isolating valve and a drain cock at the foot of each riser, and an air valve at its top.',
    ...(hot ? ['WH = water heater, RP = return pump; see the schedules. Fit a balancing valve at the foot of each return.'] : []),
    'Pressures are at outlet height, 1 m above the floor, at the design flow.'
  ], 2.5);
}

export const drainPages = (x: PlSheetData): Shaft[][] => {
  const all = pages(x, (s) => x.d.drainage.stacks.filter((q) => q.shaftTag === s.tag).length * 1.6);
  return all.filter((l) => x.d.drainage.stacks.some((q) => l.some((s) => s.tag === q.shaftTag)));
};

export function drawDrainRiser(c: SheetCtx, x: PlSheetData, shafts: Shaft[], first: boolean): void {
  const { p, d } = x;
  const g = d.drainage;
  const mine = shafts.map((q) => q.tag);
  const stacks = g.stacks.filter((q) => mine.includes(q.shaftTag));
  const relief = (st: Stack, i: number): boolean => {
    const at = st.loads.length - 1 - st.loads.findIndex((q) => q.storey === i);
    return st.loads.length > 10 && st.loads.some((q) => q.storey === i) && at > 0 && at % 10 === 0;
  };
  const rows = rowsOf(x, (i) => stacks.map((q) => `${q.loads.find((t) => t.storey === i)?.units ?? '-'}${relief(q, i)}`).join());
  const f = new Frame(c, x, rows, `DRAINAGE RISER DIAGRAM - ${mine.join(', ')}`);
  const garage = first ? g.sumps : [];
  const leaders = first && g.storm ? 1 : 0;
  const n = stacks.length + garage.length + leaders;
  const step = Math.min(80, 470 / Math.max(1, n));
  const xOf = (i: number): number => 134 + i * step;
  const ground = d.storeys.findIndex((q) => !q.below);
  const yG = f.y(f.rowOf(ground));
  const roof = f.y(rows.length) + (d.storeys[d.storeys.length - 1].use === 'roof' ? -f.rh + 10 : 10);
  const yMain = yG - Math.min(8, 0.6 * f.rh);
  const near = (tag: string): string => {
    const s = tag ? p.shafts.find((q) => q.tag === tag) : p.shafts.length ? plantPoint(p, 'sump') : undefined;
    const ch = g.chambers;
    return ch.length === 0 ? 'SEWER' : s ? ch.reduce((a, b) => (Math.hypot(b.x - s.x, b.y - s.y) < Math.hypot(a.x - s.x, a.y - s.y) ? b : a)).tag : ch[0].tag;
  };
  stacks.forEach((st, i) => {
    const cx = xOf(i);
    const v = cx + 11;
    const ys = st.loads.map((q) => f.at(q.storey));
    const top = ys[ys.length - 1];
    f.line('P-SANR-PIPE', cx, yMain, cx, top);
    f.line('P-SANR-PIPE', cx, yMain, cx + 24, yMain);
    f.text(cx + 25, yMain, `TO ${near(st.shaftTag)}`);
    f.line('P-SANR-VENT', cx, top, cx, roof + 6);
    f.line('P-SANR-VENT', v, ys[0] - 0.25 * f.rh, v, top + 0.45 * f.rh);
    f.line('P-SANR-VENT', v, ys[0] - 0.25 * f.rh, cx, ys[0] - 0.25 * f.rh);
    f.line('P-SANR-VENT', v, top + 0.45 * f.rh, cx, top + 0.45 * f.rh);
    const seen = new Set<number>();
    st.loads.forEach((q, k) => {
      if (relief(st, q.storey)) f.line('P-SANR-VENT', cx, ys[k] - 0.2 * f.rh, v, ys[k] - 0.2 * f.rh);
      if (seen.has(ys[k])) return;
      seen.add(ys[k]);
      f.line('P-SANR-PIPE', cx, ys[k], cx - 9, ys[k]);
      f.line('P-SANR-VENT', v, ys[k] + 0.2 * f.rh, v + 7, ys[k] + 0.2 * f.rh);
      const branch = (d.floorPipes[d.storeys[q.storey].levelId] ?? []).filter((t) => t.service === 'drain' && p.shafts.find((o) => o.id === t.shaftId)?.tag === st.shaftTag).sort((a, b) => b.sizeIn - a.sizeIn)[0];
      if (step > 38) f.text(cx - 10, ys[k], branch ? branch.label : `${Math.round(q.units)} DFU`, 'right');
    });
    f.beside(cx, ys[0], Math.max(top, ys[0] + 20), drainLabel(st.sizeIn));
    f.beside(v, ys[0], Math.max(top, ys[0] + 20), `VENT ${drainLabel(st.ventIn)}`);
    f.text(cx, roof + 9, `${st.tag} VTR ${drainLabel(st.sizeIn)}`, 'center');
    f.text(cx + 12, yMain - 4, drainLabel(st.baseIn), 'center');
  });
  if (leaders && g.storm) {
    const cx = xOf(stacks.length);
    f.line('P-STRM-PIPE', cx, yMain, cx, roof);
    f.line('P-STRM-PIPE', cx, yMain, cx + 24, yMain);
    f.text(cx + 25, yMain, 'TO STORM');
    f.beside(cx, yG, roof, drainLabel(g.storm.leaderIn));
    f.text(cx, roof + 4, `RL-1 TO RL-${g.storm.leaders}`, 'center');
  }
  garage.forEach((q, i) => {
    const cx = xOf(stacks.length + leaders + i);
    const s = c.sheet.scale;
    c.b.rect('P-EQPM', PX(c, cx - 11), PY(c, 92), 22 * s, 26 * s);
    f.P.addHard({ x0: PX(c, cx - 11), y0: PY(c, 92), x1: PX(c, cx + 11), y1: PY(c, 118) });
    c.b.line('P-WATR', PX(c, cx - 11), PY(c, 107), PX(c, cx + 11), PY(c, 107));
    for (const o of [-5, 5]) c.b.insert('P-PUMP', PX(c, cx + o), PY(c, 97), 90, {}, 5 * s, 'P-EQPM');
    f.line('P-SANR-PUMP', cx, 100, cx, yMain);
    f.line('P-SANR-PUMP', cx, yMain, cx + 24, yMain);
    f.text(cx + 25, yMain, `TO ${near('')}`);
    f.text(cx, 88, `${q.tag} ${drainLabel(q.dischargeIn)}`, 'center');
    if (q.kind === 'garage') {
      const list = d.storeys.filter((t) => t.use === 'garage');
      const hi = Math.max(...list.map((t) => f.at(t.index)));
      f.line('P-SANR-PIPE', cx - 14, hi, cx - 14, 112);
      f.line('P-SANR-PIPE', cx - 14, 112, cx - 11, 112);
      for (const t of new Set(list.map((o) => f.at(o.index)))) f.line('P-SANR-PIPE', cx - 14, t, cx - 22, t);
    }
  });
  const lg = drawSymbolLegend(c, 651, 574, 86, { blocks: [], lines: [['P-SANR-PIPE', 'SOIL AND WASTE'], ['P-SANR-VENT', 'VENT'], ...(leaders ? [['P-STRM-PIPE', 'RAIN WATER'] as [string, string]] : []), ...(garage.length ? [['P-SANR-PUMP', 'PUMPED DISCHARGE'] as [string, string]] : [])] });
  drawNotes(c, 651, 574 - lg.h - 8, 178, 'NOTES', [
    `Stacks: ${clause(p.code, p.settings, 'stack')}. Vents: ${clause(p.code, p.settings, 'vent')}.`,
    'Extend the vents at least 150 mm above the roof, and 3 m away from openings and air intakes (check the code in force).',
    `Connect the vent stack to the soil stack at every tenth storey, counted from the top (${clause(p.code, p.settings, 'relief')}).`,
    `Provide a cleanout at the foot of each stack (${clause(p.code, p.settings, 'cleanout')}).`,
    'Turn the foot of each stack with two 45 degree bends. Do not connect the lowest storey to the stack within its pressure zone.',
    'Expansion joints on each storey and fire collars at each fire rated floor.',
    ...(garage.length ? ['Pumped discharge: check valve and isolating valve on each pump; loop above the ground level before the chamber.'] : [])
  ], 2.5);
}
