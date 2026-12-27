/**
 * FP-111 … — Sprinkler plan, one sheet per owner level with fresh floor piping (sub-project 3): the architectural
 * background and grid of the level drawing, room tags, head spacing dimensions, the sprinkler heads, feed / cross main / branch lines with size tags, the floor valve,
 * the hatched hydraulically remote area, a legend, the demand notes and the penetration note.
 * NFPA 13-2019 §10.2 (heads), §27.1.3 (working plans), §27.2 (hydraulic calculation); IBC §714 (penetrations).
 */
import { type PipeRun, drawPipes } from '../../pipes/pipeGeometry';
import { agentLabel, agentOverlay } from '../agent/agentOverlay';
import { freshOwnerAgents } from '../agent/agentDesign';
import { floorPipingOverlay } from '../floor/floorPipingOverlay';
import { feedMainOverlay } from '../routing/feedMainOverlay';
import type { FireProject, Id, OverlayPrimitive } from '../project/fireProjectTypes';
import type { HazardClass } from '../fpTypes';
import { type RoomSpacing, type SpacingChain, roomSpacing } from '../floor/headSpacing';
import { checkRoomHeads, headCoveragesM2, headRulesFor } from '../floor/sprinklerLayout';
import { pointInPolygon } from '../project/levelGeometry';
import { type ArchBackground, type PlanAxis, archBackground, boxOf } from './archBackground';
import { type Box, type Ctx, FRAME, Placer, PX, PY, clipLine, drawNotes, drawSymbolLegend, sheetTitle, textBox, textWidth, wrapText } from './sheetKit';

type Pt = [number, number];

/** Everything the sheet needs from one level, in drawing units (extracted from the project by `sprinklerPlanData`). */
export interface SprinklerPlanData {
  levelId: Id;
  levelName: string;
  /** Metres per drawing unit. */
  mpu: number;
  /** Floors with the same layout as this one. */
  typicalFor: string[];
  arch: ArchBackground;
  /** Rooms and stairs: outline (flat x,y list, closed) and tag lines. */
  outlines: { polygon: number[]; lines: string[] }[];
  /** Head setting-out of each sprinklered room. */
  spacing: RoomSpacing[];
  schedule: SprinklerRoomRow[];
  /** floorPipingOverlay primitives (FP-SPKR, FP-PIPE-MAIN, FP-PIPE-BRANCH, FP-VALVE, FP-REMOTE, FP-SIZE), feedMainOverlay primitives (FP-FEED, FP-VALVE, FP-SIZE) and agentOverlay primitives (FP-AGENT). */
  overlay: OverlayPrimitive[];
  /** One demand line per sprinkler system, one line per FM-200 / CO2 room. */
  demandNotes: string[];
}

/** One sprinklered room of the sprinkler schedule. Metres. */
export interface SprinklerRoomRow {
  name: string;
  hazard: string;
  system: string;
  heads: number;
  orientation: string;
  k: number;
  temp: 'ordinary' | 'intermediate';
  s: number;
  l: number;
  maxSpacing: number;
  area: number;
  maxArea: number;
  ok: boolean;
}

const HAZARD: Record<HazardClass, string> = { light: 'Light', 'ordinary-1': 'Ordinary 1', 'ordinary-2': 'Ordinary 2', 'extra-1': 'Extra 1', 'extra-2': 'Extra 2' };

/** Sprinkler plan data for every owner level with fresh piping or fresh FM-200 / CO2 designs (empty when none). */
export function sprinklerPlanData(p: FireProject): SprinklerPlanData[] {
  const out: SprinklerPlanData[] = [];
  for (const level of p.levels) {
    const fp = level.generated.stale ? null : level.generated.floorPiping;
    const agents = level.typicalOf === null ? (freshOwnerAgents(p, level.id) ?? []) : [];
    const feed = level.typicalOf === null ? feedMainOverlay(p, level.id) : [];
    if (level.typicalOf !== null || (!fp && agents.length === 0 && feed.length === 0) || !level.drawing) continue;
    const d = level.drawing;
    const overlay = [...floorPipingOverlay(p, level.id).filter((o) => o.layer !== 'FP-CHECK'), ...agentOverlay(p, level.id), ...feed];
    const outlines = [
      ...level.rooms.map((r) => ({ polygon: r.polygon, lines: [r.name.toUpperCase(), `${HAZARD[r.hazard].toUpperCase()}, H = ${r.ceilingHeightM.toFixed(2)} m`] })),
      ...level.stairAreas.map((q) => ({ polygon: q.polygon, lines: [`STAIR ${q.tag}`] }))
    ].filter((q) => q.polygon.length >= 6);
    const spacing: RoomSpacing[] = [];
    const schedule: SprinklerRoomRow[] = [];
    for (const r of fp ? level.rooms : []) {
      if (r.protection !== 'sprinkler' || r.sprinklers.length === 0) continue;
      const sys = level.systems.find((q) => q.id === r.systemId);
      const type = sys?.kind === 'sprinkler' ? sys.systemType : null;
      const rules = headRulesFor(r, type, p.settings);
      const sp = roomSpacing(r.polygon, r.sprinklers, d.metresPerUnit);
      spacing.push(sp);
      schedule.push({
        name: r.name,
        hazard: HAZARD[r.hazard],
        system: type ?? '-',
        heads: r.sprinklers.length,
        orientation: rules.orientation,
        k: rules.k,
        temp: rules.tempRating,
        s: sp.s,
        l: sp.l,
        maxSpacing: rules.maxSpacingM,
        area: Math.max(...Object.values(headCoveragesM2(r, r.sprinklers, d.metresPerUnit)), 0),
        maxArea: rules.maxCoverageM2,
        ok: checkRoomHeads(r, r.sprinklers, d.metresPerUnit, rules).length === 0
      });
    }
    const demandNotes = (fp?.systems ?? []).map((s) => {
      const name = level.systems.find((x) => x.id === s.systemId)?.name ?? 'Sprinkler system';
      const c = s.calc;
      return `${name}: ${c.flowAtFvGpm.toFixed(0)} gpm @ ${c.pressureAtFvPsi.toFixed(1)} psi at the floor valve (target ${c.targetPsi.toFixed(0)} psi, ${c.passes ? 'passes' : 'FAILS'}); remote area ${c.flowingHeads} heads.`;
    });
    for (const a of agents) {
      const std = a.agent === 'fm200' ? 'NFPA 2001-2018' : 'NFPA 12-2018';
      demandNotes.push(`${a.roomName}: ${agentLabel(a)}, ${a.nozzles.length} nozzles, discharge ${a.dischargeTimeS} s (${std}); estimated pipe sizes, verify with the manufacturer's listed flow calculation.`);
    }
    out.push({
      levelId: level.id,
      levelName: level.name,
      mpu: d.metresPerUnit,
      typicalFor: p.levels.filter((l) => l.typicalOf === level.id).map((l) => l.name),
      arch: archBackground(d, [...outlines.map((o) => o.polygon), ...overlay.flatMap((o) => (o.points ? [o.points] : o.center ? [[o.center.x, o.center.y]] : []))]),
      outlines,
      spacing,
      schedule,
      overlay,
      demandNotes
    });
  }
  return out;
}

// Drawing zone on the paper (mm): plan left, legend / notes right of x = 651.
const ZONE = { x0: 28, y0: 16, x1: 640, y1: 546 };
const SCALES = [50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 1000, 1500, 2000, 3000, 5000];

/** Paper kept free on the top and left for grid bubbles and grid dimensions, mm. */
const gridMargin = (d: SprinklerPlanData): { left: number; top: number } => ({ left: d.arch.axesY.length ? 30 : 0, top: d.arch.axesX.length ? 30 : 0 });

/** Smallest standard scale at which the level fits the drawing zone. */
export function pickSprinklerPlanScale(d: SprinklerPlanData): number {
  const e = d.arch.area;
  const wMm = (e.x1 - e.x0) * d.mpu * 1000;
  const hMm = (e.y1 - e.y0) * d.mpu * 1000;
  const g = gridMargin(d);
  const availW = ZONE.x1 - ZONE.x0 - 12 - g.left;
  const availH = ZONE.y1 - ZONE.y0 - 12 - g.top;
  for (const s of SCALES) if (wMm / s <= availW && hMm / s <= availH) return s;
  return SCALES[SCALES.length - 1];
}

/** Sheet layer of an overlay layer (symbols and drain lines). */
const SHEET_LAYER: Record<string, string> = { 'FP-SPKR': 'FP-SPKR', 'FP-VALVE': 'FP-VALV', 'FP-AGENT': 'FP-AGENT', 'FP-PIPE-DRAIN': 'FP-PIPE-DRAN', 'FP-STANDPIPE': 'FP-VALV' };

/**
 * Insert scale (model mm per block unit) of an overlay symbol: its real size (sizeM) enlarged by at most 1.5 so that it
 * plots 4-6 mm at 1:100 and stays legible at smaller plan scales, never more than the sheet scale (5 mm plotted).
 */
export function planSymbolScale(sizeM: number, sheetScale: number): number {
  const real = sizeM * 1000;
  return Math.max(real, Math.min(sheetScale, 1.5 * real));
}

/** Tag of a zone control valve assembly item: its floor part, null for anything else (FDC trim keeps its own tags). */
const assemblyOf = (tag: string | undefined): string | null => {
  const m = /^(?:ZCV|PRV|PG|RV|CV|FS|TD)-([^-]+)/.exec(tag ?? '');
  return m && m[1] !== 'FDC' ? m[1] : null;
};

/** `detailSheet`: sheet with the zone control valve details, when the set has one. */
export function drawSprinklerPlanSheet(c: Ctx, d: SprinklerPlanData, detailSheet?: string): void {
  const { b, sheet } = c;
  const s = sheet.scale;
  const e = d.arch.area;
  const g = gridMargin(d);
  const k = (d.mpu * 1000) / s; // paper mm per drawing unit
  const w = (e.x1 - e.x0) * k;
  const h = (e.y1 - e.y0) * k;
  const offX = ZONE.x0 + g.left + (ZONE.x1 - ZONE.x0 - g.left - w) / 2;
  const offY = ZONE.y0 + (ZONE.y1 - ZONE.y0 - g.top - h) / 2;
  const P = (x: number, y: number): Pt => [PX(c, offX + (x - e.x0) * k), PY(c, offY + (y - e.y0) * k)];
  const flatPts = (q: number[]): Pt[] => {
    const o: Pt[] = [];
    for (let i = 0; i + 1 < q.length; i += 2) o.push(P(q[i], q[i + 1]));
    return o;
  };
  const placer = new Placer(c, { x0: PX(c, ZONE.x0), y0: PY(c, ZONE.y0), x1: PX(c, ZONE.x1), y1: PY(c, ZONE.y1) });

  sheetTitle(c, 32, 572, `SPRINKLER PLAN — ${d.levelName.toUpperCase()}`, `SCALE 1:${s}${d.typicalFor.length ? ` - TYPICAL FOR ${d.typicalFor.join(', ').toUpperCase()}` : ''}`);

  // architectural background, cut at the edge of the level
  const [ax0, ay0] = P(e.x0, e.y0);
  const [ax1, ay1] = P(e.x1, e.y1);
  const area: Box = { x0: ax0 - s, y0: ay0 - s, x1: ax1 + s, y1: ay1 + s };
  const inside = (q: Pt): boolean => q[0] >= area.x0 && q[0] <= area.x1 && q[1] >= area.y0 && q[1] <= area.y1;
  const background = (layer: string, list: number[][]): void => {
    for (const flat of list) {
      const pts = flatPts(flat);
      if (pts.every(inside)) b.polyline(layer, pts, false);
      else {
        for (let i = 0; i + 1 < pts.length; i++) {
          const seg = clipLine(pts[i], pts[i + 1], area);
          if (seg) b.line(layer, seg[0][0], seg[0][1], seg[1][0], seg[1][1]);
        }
      }
    }
  };
  background('A-BKGD', d.arch.other);
  for (const q of d.arch.circles) b.circle('A-BKGD', ...P(q.x, q.y), q.r * k * s);
  background('A-WALL', d.arch.walls);
  if (d.arch.walls.length === 0) for (const o of d.outlines) b.polyline('A-WALL', flatPts(o.polygon), true);
  drawGrid(c, d.arch, P, placer);

  // remote areas (hatched)
  for (const o of d.overlay) {
    if (o.layer !== 'FP-REMOTE' || !o.points || o.points.length < 6) continue;
    const poly = flatPts(o.points);
    b.polyline('FP-REMOTE', poly, true);
    c.b.hatch('FP-REMOTE', poly, 8 * s);
  }

  // pipes: text keeps clear of them where it can
  const keepClear = (q: Pt[]): void => {
    for (let i = 0; i + 1 < q.length; i++) {
      const n = Math.max(1, Math.ceil(Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]) / (4 * s)));
      for (let j = 0; j < n; j++) {
        const at = (t: number): Pt => [q[i][0] + (q[i + 1][0] - q[i][0]) * t, q[i][1] + (q[i + 1][1] - q[i][1]) * t];
        const [m0, m1] = [at(j / n), at((j + 1) / n)];
        placer.addSoft({ x0: Math.min(m0[0], m1[0]), y0: Math.min(m0[1], m1[1]), x1: Math.max(m0[0], m1[0]), y1: Math.max(m0[1], m1[1]) });
      }
    }
  };
  const pipes: PipeRun[] = [];
  for (const o of d.overlay) {
    if ((o.layer !== 'FP-PIPE-MAIN' && o.layer !== 'FP-PIPE-BRANCH') || !o.points || o.points.length < 4) continue;
    const a = P(o.points[0], o.points[1]);
    const z = P(o.points[2], o.points[3]);
    if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6) continue;
    if (o.kind === 'line' && o.odMm) pipes.push({ a, b: z, odMm: o.odMm, tag: o.layer });
    else b.line(o.layer, a[0], a[1], z[0], z[1]);
    keepClear([a, z]);
  }
  // pipes with their tees, elbows and reducers
  const network = drawPipes(pipes, s);
  for (const l of [...network.lines, ...network.joints]) b.polyline(l.tag, l.points, false);

  // feed main: polylines of the pump-room feed and the FDC line
  for (const o of d.overlay) {
    if (o.layer !== 'FP-FEED' || !o.points || o.points.length < 4) continue;
    b.polyline('FP-FEED', flatPts(o.points), false);
    keepClear(flatPts(o.points));
  }

  // The valve assembly is built much closer than its tags need: one callout names all its items instead.
  const assemblies: { floor: string; at: Pt; tags: string[] }[] = [];
  // library symbols (heads, trim, FDC, valves, riser symbols, agent nozzles and cylinders) as block inserts
  for (const o of d.overlay) {
    if (o.kind !== 'symbol' || !o.center || !o.block) continue;
    const [x, y] = P(o.center.x, o.center.y);
    const scale = planSymbolScale(o.sizeM ?? 0.1, s);
    let attrs = o.attrs ?? {};
    const floor = o.layer === 'FP-VALVE' ? assemblyOf(attrs.TAG) : null;
    if (floor) {
      let g = assemblies.find((q) => q.floor === floor && Math.hypot(q.at[0] - x, q.at[1] - y) < 6000);
      if (!g) assemblies.push((g = { floor, at: [x, y], tags: [] }));
      if (!g.tags.includes(attrs.TAG)) g.tags.push(attrs.TAG);
      if (attrs.TAG.startsWith('ZCV')) g.at = [x, y];
      attrs = { ...attrs, TAG: '', SIZE: '' };
    }
    b.insert(o.block, x, y, o.rotationDeg ?? 0, attrs, scale, SHEET_LAYER[o.layer] ?? 'FP-VALV');
    placer.addInsert(o.block, x, y, o.rotationDeg ?? 0, attrs, scale);
  }
  // FM-200 / CO2: estimated pipes, nozzles, cylinder banks, labels
  for (const o of d.overlay) {
    if (o.layer !== 'FP-AGENT') continue;
    if (o.kind === 'line' && o.points && o.points.length >= 4) {
      const a = P(o.points[0], o.points[1]);
      const z = P(o.points[2], o.points[3]);
      if (Math.hypot(a[0] - z[0], a[1] - z[1]) > 1e-6) b.line('FP-AGENT', a[0], a[1], z[0], z[1]);
    } else if (o.kind === 'polygon' && o.points && o.points.length >= 6) {
      b.polyline('FP-AGENT', flatPts(o.points), true);
    }
  }
  for (const o of d.overlay) {
    if (o.layer !== 'FP-AGENT' || o.kind !== 'text' || !o.center || !o.text) continue;
    const [mx, my] = P(o.center.x, o.center.y);
    const label = /^(FM-200|CO2) /.test(o.text);
    const th = label ? 2.2 : 1.8;
    const spots: [number, number][] = label ? [[0, 0], [0, 3], [0, -3], [0, 6], [0, -6]] : [[0, 2], [0, -2], [3, 0], [-3, 0], [2, 2], [-2, 2], [2, -2], [-2, -2], [0, 0]];
    for (const [dx, dy] of spots) {
      const x = mx + dx * s;
      const y = my + dy * s;
      const box: Box = textBox(x, y, th * s, o.text, 'center', 'middle');
      if (!placer.free(box, 0.3 * s)) continue;
      placer.text('FP-AGENT', x, y, th, o.text, { align: 'center', vAlign: 'middle' });
      break;
    }
  }

  // drain lines of the test and drain assemblies
  for (const o of d.overlay) {
    if (o.layer !== 'FP-PIPE-DRAIN' || o.kind !== 'line' || !o.points || o.points.length < 4) continue;
    const a = P(o.points[0], o.points[1]);
    const z = P(o.points[2], o.points[3]);
    if (Math.hypot(a[0] - z[0], a[1] - z[1]) > 1e-6) b.line('FP-PIPE-DRAN', a[0], a[1], z[0], z[1]);
  }
  for (const g of assemblies) {
    const lines = ['ZONE CONTROL VALVE ASSEMBLY', ...wrapText(g.tags.join(', '), 34), ...(detailSheet ? [`DETAILS: ${detailSheet}`] : [])];
    placer.callout(g.at, lines, 2, [315, 45, 225, 135, 0, 180, 270, 90]);
  }
  const skipped = drawSpacing(c, d, P, placer);

  // valve and trim tags, FDC label (first free spot around the symbol)
  for (const o of d.overlay) {
    if ((o.layer !== 'FP-VALVE' && o.layer !== 'FP-PIPE-DRAIN') || o.kind !== 'text' || !o.center || !o.text) continue;
    const [mx, my] = P(o.center.x, o.center.y);
    const spots: [number, number][] = [[0, 0], [0, 2.4], [0, -2.4], [0, 4.8], [0, -4.8], [5, 0], [-5, 0], [5, 3], [-5, 3], [0, 7.2], [0, -7.2]];
    for (const [dx, dy] of spots) {
      const x = mx + dx * s;
      const y = my + dy * s;
      const box: Box = textBox(x, y, 1.8 * s, o.text, 'center', 'middle');
      if (!placer.free(box, 0.3 * s)) continue;
      placer.text('FP-ANNO', x, y, 1.8, o.text, { align: 'center', vAlign: 'middle' });
      break;
    }
  }

  drawRoomTags(c, d, P, placer);

  // pipe size tags at segment midpoints (skipped where no free spot exists)
  const th = 1.8;
  const off = 2.0;
  const cand: [number, number][] = [
    [0, off], [0, -off], [off * 1.6, 0], [-off * 1.6, 0],
    [off, off], [-off, off], [off, -off], [-off, -off], [0, 0]
  ];
  for (const o of d.overlay) {
    if (o.layer !== 'FP-SIZE' || !o.center || !o.text) continue;
    const [mx, my] = P(o.center.x, o.center.y);
    for (const [dx, dy] of cand) {
      const x = mx + dx * s;
      const y = my + dy * s;
      const box: Box = textBox(x, y, th * s, o.text, 'center', 'middle');
      if (!placer.free(box, 0.3 * s)) continue;
      placer.text('FP-ANNO', x, y, th, o.text, { align: 'center', vAlign: 'middle' });
      break;
    }
  }

  drawLegendAndNotes(c, d, skipped);
}

/** Grid lines through the plan, bubbles on the top and left, distances between axes and overall. */
export function drawGrid(c: Ctx, a: ArchBackground, P: (x: number, y: number) => Pt, placer: Placer): void {
  const { b } = c;
  const s = c.sheet.scale;
  const [x0, y0] = P(a.area.x0, a.area.y0);
  const [x1, y1] = P(a.area.x1, a.area.y1);
  const R = 4 * s;
  const axes = (list: PlanAxis[], vertical: boolean): void => {
    const at = list.map((q) => (vertical ? P(q.at, 0)[0] : P(0, q.at)[1]));
    const end = vertical ? y1 + 22 * s : x0 - 22 * s;
    let last = -Infinity;
    list.forEach((q, i) => {
      if (vertical) b.line('A-GRID', at[i], y0 - 3 * s, at[i], end);
      else b.line('A-GRID', x1 + 3 * s, at[i], end, at[i]);
      if (!q.label) return;
      // axes closer than a bubble: the next bubble steps outwards
      const out = at[i] - last < 2 * R ? 3 * R : R;
      if (out === R) last = at[i];
      const [bx, by] = vertical ? [at[i], end + out] : [end - out, at[i]];
      if (out > R) b.line('A-GRID', ...(vertical ? ([at[i], end, at[i], by - R] as const) : ([end, at[i], bx + R, at[i]] as const)));
      b.circle('A-GRID-IDEN', bx, by, R);
      placer.text('A-GRID-IDEN', bx, by, 3, q.label, { align: 'center', vAlign: 'middle' });
    });
    // a distance too short for its text goes to the outer line of its own
    const dim = (p: number, q: number, off: number): void => (vertical ? b.dimLinear(p, y1 + 3 * s, q, y1 + 3 * s, off) : b.dimLinear(x0 - 3 * s, p, x0 - 3 * s, q, off));
    for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] >= textWidth(2.5 * s, String(Math.round(at[i] - at[i - 1]))) + s) dim(at[i - 1], at[i], 6);
    if (at.length > 2) dim(at[0], at[at.length - 1], 13);
  };
  axes(a.axesX, true);
  axes(a.axesY, false);
}

/** Head spacing dimensions. Returns how many lines had no free place for them. */
function drawSpacing(c: Ctx, d: SprinklerPlanData, P: (x: number, y: number) => Pt, placer: Placer): number {
  const s = c.sheet.scale;
  let skipped = 0;
  const label = (p: Pt, q: Pt, off: number): Box => {
    // text above the dimension line, turned like the drafting engine turns it
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    let ang = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
    if (ang > 90.01 || ang <= -89.99) ang += ang > 0 ? -180 : 180;
    const t = (ang * Math.PI) / 180;
    const n: Pt = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
    const m: Pt = [(p[0] + q[0]) / 2 + n[0] * off * s - Math.sin(t) * 2 * s, (p[1] + q[1]) / 2 + n[1] * off * s + Math.cos(t) * 2 * s];
    return textBox(m[0], m[1], 2.5 * s, String(Math.round(len)), 'center', 'middle', ang);
  };
  const place = (chain: SpacingChain): boolean => {
    for (const soft of [true, false]) {
      for (const line of [chain.points, ...chain.alternatives]) {
        const pts = line.map(([x, y]) => P(x, y));
        for (const off of [5, -5, 8, -8, 11, -11, 14, -14]) {
          const segs: { p: Pt; q: Pt; off: number; box: Box }[] = [];
          let step = false;
          for (let i = 1; i < pts.length; i++) {
            const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
            const narrow = len < textWidth(2.5 * s, String(Math.round(len))) + 0.5 * s;
            // neighbours that are both narrow: every second one steps out to its own line
            step = narrow && !step;
            const o = step ? off + Math.sign(off) * 4 : off;
            segs.push({ p: pts[i - 1], q: pts[i], off: o, box: label(pts[i - 1], pts[i], o) });
          }
          const clash = segs.some((g, i) => segs.some((o, j) => j > i && g.box.x0 < o.box.x1 && g.box.x1 > o.box.x0 && g.box.y0 < o.box.y1 && g.box.y1 > o.box.y0));
          if (clash || !segs.every((g) => placer.free(g.box, 0.2 * s, soft))) continue;
          for (const g of segs) {
            c.b.dimLinear(g.p[0], g.p[1], g.q[0], g.q[1], g.off);
            placer.addHard(g.box);
          }
          return true;
        }
      }
    }
    return false;
  };
  for (const r of d.spacing) for (const ch of [...r.along, ...r.across]) if (!place(ch)) skipped++;
  return skipped;
}

/** Name, hazard and ceiling height at the free place nearest to the middle of the room; the name alone in a small room. */
function drawRoomTags(c: Ctx, d: SprinklerPlanData, P: (x: number, y: number) => Pt, placer: Placer): void {
  const s = c.sheet.scale;
  const N = 24;
  for (const o of d.outlines) {
    const bb = boxOf([o.polygon])!;
    const spots: Pt[] = [];
    for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) spots.push([i / N, j / N]);
    spots.sort((p, q) => Math.hypot(p[0] - 0.5, p[1] - 0.5) - Math.hypot(q[0] - 0.5, q[1] - 0.5));
    const poly = o.polygon.flatMap((_, i) => (i % 2 ? [] : P(o.polygon[i], o.polygon[i + 1])));
    const put = (lines: string[], soft: boolean): boolean => {
      const wd = Math.max(...lines.map((t, i) => textWidth((i ? 1.8 : 2.5) * s, t))) / 2;
      const up = lines.length > 1 ? 3.2 * s : 1.5 * s;
      for (const [u, v] of spots) {
        const [x, y] = P(bb.x0 + (bb.x1 - bb.x0) * u, bb.y0 + (bb.y1 - bb.y0) * v);
        const box: Box = { x0: x - wd, x1: x + wd, y0: y - up, y1: y + up };
        if (![[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]].every(([q, r]) => pointInPolygon(q, r, poly)) || !placer.free(box, 0.6 * s, soft)) continue;
        lines.forEach((t, i) => placer.text('FP-ANNO', x, y + (lines.length > 1 ? (i ? -1.7 : 1.3) * s : 0), i ? 1.8 : 2.5, t, { align: 'center', vAlign: 'middle', register: false }));
        placer.addHard(box);
        return true;
      }
      return false;
    };
    void (put(o.lines, true) || put(o.lines.slice(0, 1), true) || put(o.lines, false) || put(o.lines.slice(0, 1), false));
  }
}

function drawLegendAndNotes(c: Ctx, d: SprinklerPlanData, skipped: number): void {
  const { b, sheet } = c;
  const s = sheet.scale;
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  const x0 = 655;
  const yTop = 576;
  const extra: { label: string; draw: (x: number, y: number) => void }[] = [
    {
      label: 'HYDRAULICALLY REMOTE AREA',
      draw: (x, y) => {
        const poly: Pt[] = [[x - 8 * s, y - 3 * s], [x + 8 * s, y - 3 * s], [x + 8 * s, y + 3 * s], [x - 8 * s, y + 3 * s]];
        b.polyline('FP-REMOTE', poly, true);
        c.b.hatch('FP-REMOTE', poly, (3 * s) / Math.SQRT2);
      }
    },
    { label: 'PIPE SIZE, NOMINAL (INCHES)', draw: (x, y) => b.text('FP-ANNO', x, y, 1.8, '1-1/2"', { align: 'center', vAlign: 'middle' }) },
    { label: 'WALLS AND COLUMNS', draw: (x, y) => b.line('A-WALL', x - 8 * s, y, x + 8 * s, y) },
    ...(d.arch.axesX.length + d.arch.axesY.length ? [{ label: 'GRID LINE', draw: (x: number, y: number) => b.line('A-GRID', x - 8 * s, y, x + 8 * s, y) }] : [])
  ];
  const lines: [string, string][] = [
    ['FP-PIPE-MAIN', 'FEED / CROSS MAIN'],
    ...(d.overlay.some((o) => o.layer === 'FP-FEED') ? ([['FP-FEED', 'FEED MAIN FROM PUMP ROOM / FDC LINE']] as [string, string][]) : []),
    ['FP-PIPE-BRANCH', 'BRANCH LINE / ARM'],
    ...(d.overlay.some((o) => o.layer === 'FP-PIPE-DRAIN') ? ([['FP-PIPE-DRAN', 'TEST AND DRAIN TO DRAIN RISER']] as [string, string][]) : []),
    ...(d.overlay.some((o) => o.layer === 'FP-AGENT') ? ([['FP-AGENT', 'FM-200 / CO2 ESTIMATED PIPE']] as [string, string][]) : [])
  ];
  const lg = drawSymbolLegend(c, x0 - 3, yTop, 86, { lines, extra });
  const notes = [
    'Sleeve all wall penetrations; fire-stop rated walls (IBC §714).',
    'Heads are laid out to NFPA 13-2019 §10.2 and §10.3; pipe sizes follow the hydraulic calculation (NFPA 13-2019 §27.2) and the pipe schedule (§27.5).',
    'Zone control valve assembly (OS&Y valve with tamper switch, waterflow switch, gauge, inspector\'s test and drain) per NFPA 13-2019 §16.9-§16.14; symbols are defined on FP-001.',
    'Dimensions are in mm, from the centre of a sprinkler to the next one or to the face of the wall. Lines with the same spacing are dimensioned once.',
    ...(skipped ? [`${skipped} line${skipped > 1 ? 's' : ''} of sprinklers ${skipped > 1 ? 'have' : 'has'} no room for dimensions at this scale: take the spacing from FP-203.`] : []),
    ...(d.arch.axesX.length + d.arch.axesY.length === 0 ? ['The architectural file has no grid that could be read. Add grid references before issue.'] : []),
    ...(d.arch.reduced ? ['The architectural background is reduced: part of the linework of the file is left out.'] : []),
    ...d.demandNotes
  ];
  void X;
  void Y;
  drawNotes(c, x0 - 3, yTop - lg.h - 8, FRAME.x1 - (x0 - 3) - 4, 'NOTES', notes);
}
