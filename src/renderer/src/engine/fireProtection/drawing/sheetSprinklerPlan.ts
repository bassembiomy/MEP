/**
 * FP-111 … — Sprinkler plan, one sheet per owner level with fresh floor piping (sub-project 3): the level drawing's
 * walls as a thin underlay, the sprinkler heads, feed / cross main / branch lines with size tags, the floor valve,
 * the hatched hydraulically remote area, a legend, the demand notes and the penetration note.
 * NFPA 13-2019 §10.2 (heads), §28.2 (hydraulic calculation); IBC §714 (penetrations).
 */
import { agentLabel, agentOverlay } from '../agent/agentOverlay';
import { freshOwnerAgents } from '../agent/agentDesign';
import { floorPipingOverlay } from '../floor/floorPipingOverlay';
import { feedMainOverlay } from '../routing/feedMainOverlay';
import type { FireProject, Id, OverlayPrimitive } from '../project/fireProjectTypes';
import { type Box, type Ctx, FRAME, Placer, PX, PY, drawNotes, drawSymbolLegend, sheetTitle, textBox } from './sheetKit';

type Pt = [number, number];

/** Everything the sheet needs from one level, in drawing units (extracted from the project by `sprinklerPlanData`). */
export interface SprinklerPlanData {
  levelId: Id;
  levelName: string;
  /** Metres per drawing unit. */
  mpu: number;
  /** Wall polylines of the level drawing (flat x,y lists) — the underlay. */
  walls: number[][];
  /** Room and stair outlines (flat x,y lists, closed). */
  outlines: number[][];
  /** floorPipingOverlay primitives (FP-SPKR, FP-PIPE-MAIN, FP-PIPE-BRANCH, FP-VALVE, FP-REMOTE, FP-SIZE), feedMainOverlay primitives (FP-FEED, FP-VALVE, FP-SIZE) and agentOverlay primitives (FP-AGENT). */
  overlay: OverlayPrimitive[];
  /** One demand line per sprinkler system, one line per FM-200 / CO2 room. */
  demandNotes: string[];
}

const MAX_WALL_POINTS = 60000;
const WALL_LAYER_RE = /wall|mur|a-wall|muro/i;

/** Sprinkler plan data for every owner level with fresh piping or fresh FM-200 / CO2 designs (empty when none). */
export function sprinklerPlanData(p: FireProject): SprinklerPlanData[] {
  const out: SprinklerPlanData[] = [];
  for (const level of p.levels) {
    const fp = level.generated.stale ? null : level.generated.floorPiping;
    const agents = level.typicalOf === null ? (freshOwnerAgents(p, level.id) ?? []) : [];
    const feed = level.typicalOf === null ? feedMainOverlay(p, level.id) : [];
    if (level.typicalOf !== null || (!fp && agents.length === 0 && feed.length === 0) || !level.drawing) continue;
    const d = level.drawing;
    const wallLayers = new Set(d.layers.filter((l) => WALL_LAYER_RE.test(l.name)).map((l) => l.name));
    const useAll = wallLayers.size === 0;
    const walls: number[][] = [];
    let n = 0;
    for (const e of d.entities) {
      if (!useAll && !wallLayers.has(e.layer || '0')) continue;
      if (e.type === 'LINE') {
        walls.push([e.x ?? 0, e.y ?? 0, e.points?.[0] ?? 0, e.points?.[1] ?? 0]);
        n += 2;
      } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.points && e.points.length >= 4) {
        walls.push(e.points);
        n += e.points.length / 2;
      }
      if (n > MAX_WALL_POINTS) break;
    }
    const outlines = [...level.rooms.map((r) => r.polygon), ...level.stairAreas.map((s) => s.polygon)].filter((q) => q.length >= 6);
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
      walls,
      outlines,
      overlay: [...floorPipingOverlay(p, level.id).filter((o) => o.layer !== 'FP-CHECK'), ...agentOverlay(p, level.id), ...feed],
      demandNotes
    });
  }
  return out;
}

// Drawing zone on the paper (mm): plan left, legend / notes right of x = 651.
const ZONE = { x0: 28, y0: 16, x1: 640, y1: 546 };
const SCALES = [50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 1000, 1500, 2000, 3000, 5000];

function extents(d: SprinklerPlanData): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  const flat = (q: number[]): void => {
    for (let i = 0; i + 1 < q.length; i += 2) add(q[i], q[i + 1]);
  };
  d.walls.forEach(flat);
  d.outlines.forEach(flat);
  for (const o of d.overlay) {
    if (o.points) flat(o.points);
    if (o.center) add(o.center.x, o.center.y);
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 1 / d.mpu, maxY: 1 / d.mpu };
  return { minX, minY, maxX, maxY };
}

/** Smallest standard scale at which the level fits the drawing zone. */
export function pickSprinklerPlanScale(d: SprinklerPlanData): number {
  const e = extents(d);
  const wMm = (e.maxX - e.minX) * d.mpu * 1000;
  const hMm = (e.maxY - e.minY) * d.mpu * 1000;
  const availW = ZONE.x1 - ZONE.x0 - 12;
  const availH = ZONE.y1 - ZONE.y0 - 12;
  for (const s of SCALES) if (wMm / s <= availW && hMm / s <= availH) return s;
  return SCALES[SCALES.length - 1];
}

/** 45° hatch of a polygon (even-odd clip), model mm. */
function hatch(c: Ctx, poly: Pt[], spacing: number, layer: string): void {
  const { b } = c;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  // lines x - y = k, k from (minX - maxY) to (maxX - minY)
  for (let k = minX - maxY + spacing; k < maxX - minY; k += spacing) {
    const xs: number[] = []; // parameter along the line: x (y = x - k)
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % poly.length];
      const f1 = x1 - y1 - k;
      const f2 = x2 - y2 - k;
      if ((f1 < 0 && f2 >= 0) || (f1 >= 0 && f2 < 0)) {
        const t = f1 / (f1 - f2);
        xs.push(x1 + t * (x2 - x1));
      }
    }
    xs.sort((a, bb) => a - bb);
    for (let i = 0; i + 1 < xs.length; i += 2) b.line(layer, xs[i], xs[i] - k, xs[i + 1], xs[i + 1] - k);
  }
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

export function drawSprinklerPlanSheet(c: Ctx, d: SprinklerPlanData): void {
  const { b, sheet } = c;
  const s = sheet.scale;
  const e = extents(d);
  const k = (d.mpu * 1000) / s; // paper mm per drawing unit
  const w = (e.maxX - e.minX) * k;
  const h = (e.maxY - e.minY) * k;
  const offX = ZONE.x0 + (ZONE.x1 - ZONE.x0 - w) / 2;
  const offY = ZONE.y0 + (ZONE.y1 - ZONE.y0 - h) / 2;
  const P = (x: number, y: number): Pt => [PX(c, offX + (x - e.minX) * k), PY(c, offY + (y - e.minY) * k)];
  const flatPts = (q: number[]): Pt[] => {
    const o: Pt[] = [];
    for (let i = 0; i + 1 < q.length; i += 2) o.push(P(q[i], q[i + 1]));
    return o;
  };
  const placer = new Placer(c, { x0: PX(c, ZONE.x0), y0: PY(c, ZONE.y0), x1: PX(c, ZONE.x1), y1: PY(c, ZONE.y1) });

  sheetTitle(c, 32, 572, `SPRINKLER PLAN — ${d.levelName.toUpperCase()}`, `SCALE 1:${s}`);

  // underlay
  for (const wl of d.walls) b.polyline('FP-WALL-HTCH', flatPts(wl), false);
  for (const o of d.outlines) b.polyline('FP-WALL-HTCH', flatPts(o), true);

  // remote areas (hatched)
  for (const o of d.overlay) {
    if (o.layer !== 'FP-REMOTE' || !o.points || o.points.length < 6) continue;
    const poly = flatPts(o.points);
    b.polyline('FP-REMOTE', poly, true);
    hatch(c, poly, 4 * s, 'FP-REMOTE');
  }

  // pipes
  for (const o of d.overlay) {
    if ((o.layer !== 'FP-PIPE-MAIN' && o.layer !== 'FP-PIPE-BRANCH') || !o.points || o.points.length < 4) continue;
    const a = P(o.points[0], o.points[1]);
    const z = P(o.points[2], o.points[3]);
    if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6) continue;
    b.line(o.layer, a[0], a[1], z[0], z[1]);
  }

  // feed main: polylines of the pump-room feed and the FDC line
  for (const o of d.overlay) {
    if (o.layer !== 'FP-FEED' || !o.points || o.points.length < 4) continue;
    b.polyline('FP-FEED', flatPts(o.points), false);
  }

  // library symbols (heads, trim, FDC, valves, riser symbols, agent nozzles and cylinders) as block inserts
  for (const o of d.overlay) {
    if (o.kind !== 'symbol' || !o.center || !o.block) continue;
    const [x, y] = P(o.center.x, o.center.y);
    const scale = planSymbolScale(o.sizeM ?? 0.1, s);
    const attrs = o.attrs ?? {};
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

  drawLegendAndNotes(c, d);
}

function drawLegendAndNotes(c: Ctx, d: SprinklerPlanData): void {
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
        hatch(c, poly, 3 * s, 'FP-REMOTE');
      }
    },
    { label: 'PIPE SIZE, NOMINAL (INCHES)', draw: (x, y) => b.text('FP-ANNO', x, y, 1.8, '1-1/2"', { align: 'center', vAlign: 'middle' }) },
    { label: 'WALLS AND ROOMS (UNDERLAY)', draw: (x, y) => b.line('FP-WALL-HTCH', x - 8 * s, y, x + 8 * s, y) }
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
    'Heads are laid out to NFPA 13-2019 §10.2 and §10.3; pipe sizes follow the hydraulic calculation (NFPA 13-2019 §28.2) and the pipe schedule (§28.5).',
    'Zone control valve assembly (OS&Y valve with tamper switch, waterflow switch, gauge, inspector\'s test and drain) per NFPA 13-2019 §16.9-§16.14; symbols are defined on FP-001.',
    ...d.demandNotes
  ];
  void X;
  void Y;
  drawNotes(c, x0 - 3, yTop - lg.h - 8, FRAME.x1 - (x0 - 3) - 4, 'NOTES', notes);
}
