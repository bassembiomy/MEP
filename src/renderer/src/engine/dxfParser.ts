/**
 * DXF text reader. Tokenises the group-code / value pairs (empty values are real values!), builds the shared
 * CAD model (layers, blocks, model-space entities) and hands it to the common exploder (cad/cadExplode.ts),
 * which is the same code the DWG import uses.
 */
import { BoundingBox, DxfEntity } from '../store/projectStore';
import { aciToHexColor } from './cad/aci';
import { explodeCad } from './cad/cadExplode';
import { cleanText, stripMText } from './cad/cadGeometry';
import type {
  BulgePt, CadBase, CadBlock, CadDoc, CadEntity, CadLayer, HatchEdge, HatchPath, Pt
} from './cad/cadModel';

export { aciToHexColor };

export interface ParsedDxf {
  entities: DxfEntity[];
  /** Box around every inserted block, see cadExplode. */
  blocks: DxfEntity[];
  bbox: BoundingBox;
  /** $INSUNITS from the HEADER section (1 in, 2 ft, 4 mm, 5 cm, 6 m …), null when absent. */
  insUnits: number | null;
}

type Group = [code: number, value: string];
/** One entity / table record: its type (group 0 value) and the groups that follow it. */
interface Rec { type: string; g: Group[] }
/** A record together with the records that belong to it (VERTEX of a POLYLINE, ATTRIB of an INSERT). */
interface Item { rec: Rec; subs: Rec[] }

const DEG = Math.PI / 180;

// ── tokenizer ─────────────────────────────────────────────────────────────────────────────────────
/** Text-carrying codes keep their spaces; everything else is trimmed. Empty values are kept. */
function tokenize(text: string): Group[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const out: Group[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const raw = lines[i].trim();
    if (!/^-?\d+$/.test(raw)) {
      i--; // not a group code (blank or stray line): try the next line, so the pairing recovers
      continue;
    }
    const code = parseInt(raw, 10);
    let v = lines[i + 1] ?? '';
    v = v.replace(/\r$/, '');
    out.push([code, code === 1 || code === 3 ? v : v.trim()]);
  }
  return out;
}

/** Split a flat group list into records (each starts at a group 0). */
function toRecords(groups: Group[]): Rec[] {
  const recs: Rec[] = [];
  let cur: Rec | null = null;
  for (const gr of groups) {
    if (gr[0] === 0) {
      cur = { type: gr[1].toUpperCase(), g: [] };
      recs.push(cur);
    } else if (cur) cur.g.push(gr);
  }
  return recs;
}

/** Attach VERTEX / ATTRIB records (up to SEQEND) to their POLYLINE / INSERT. */
function structure(recs: Rec[]): Item[] {
  const items: Item[] = [];
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    const item: Item = { rec, subs: [] };
    const follow = rec.type === 'POLYLINE' ? 'VERTEX' : rec.type === 'INSERT' ? 'ATTRIB' : null;
    if (follow) {
      while (i + 1 < recs.length && recs[i + 1].type === follow) item.subs.push(recs[++i]);
      if (i + 1 < recs.length && recs[i + 1].type === 'SEQEND') i++;
    } else if (rec.type === 'SEQEND') continue;
    items.push(item);
  }
  return items;
}

// ── group helpers ─────────────────────────────────────────────────────────────────────────────────
const str = (g: Group[], code: number, d = ''): string => g.find((x) => x[0] === code)?.[1] ?? d;
const num = (g: Group[], code: number, d = 0): number => {
  const s = g.find((x) => x[0] === code)?.[1];
  const v = s === undefined ? NaN : parseFloat(s);
  return Number.isFinite(v) ? v : d;
};
const nums = (g: Group[], code: number): number[] => g.filter((x) => x[0] === code).map((x) => parseFloat(x[1])).filter(Number.isFinite);
const has = (g: Group[], code: number): boolean => g.some((x) => x[0] === code);
const pt = (g: Group[], cx: number, cy: number): Pt => ({ x: num(g, cx), y: num(g, cy) });

/** Sequence of (x-code, y-code[, bulge-code]) points in file order, e.g. LWPOLYLINE vertices or SPLINE control points. */
function pointList(g: Group[], cx: number, cy: number, cb?: number): BulgePt[] {
  const pts: BulgePt[] = [];
  for (const [c, v] of g) {
    const f = parseFloat(v);
    if (c === cx) pts.push({ x: f, y: 0, bulge: 0 });
    else if (c === cy && pts.length) pts[pts.length - 1].y = f;
    else if (cb !== undefined && c === cb && pts.length) pts[pts.length - 1].bulge = f;
  }
  return pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

function common(g: Group[]): CadBase {
  const base: CadBase = { layer: str(g, 8, '0') || '0' };
  if (has(g, 62)) base.color = parseInt(str(g, 62), 10);
  if (has(g, 420)) {
    const n = parseInt(str(g, 420), 10);
    if (Number.isFinite(n)) base.rgb = `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
  }
  if (num(g, 230, 1) < 0) base.flip = true;
  return base;
}

// ── HATCH ─────────────────────────────────────────────────────────────────────────────────────────
function hatchPaths(g: Group[]): HatchPath[] {
  const paths: HatchPath[] = [];
  type RawEdge = { t: number; g: Group[] };
  let poly: { pts: BulgePt[]; closed: boolean } | null = null;
  let edges: RawEdge[] | null = null;
  const flush = (): void => {
    if (poly) paths.push({ kind: 'poly', pts: poly.pts, closed: poly.closed });
    if (edges) paths.push({ kind: 'edges', edges: edges.map(finishEdge).filter((e): e is HatchEdge => !!e) });
    poly = null;
    edges = null;
  };
  let seen91 = false;
  for (let i = 0; i < g.length; i++) {
    const [c, v] = g[i];
    if (c === 91) { seen91 = true; continue; }
    if (!seen91) continue;
    if (c === 92) {
      flush();
      if (parseInt(v, 10) & 2) poly = { pts: [], closed: true };
      else edges = [];
      continue;
    }
    if (c === 75 || c === 98) { flush(); break; } // style / seed points: boundary data is over
    if (c === 97) {
      // end of one path (source objects) — except as "fit data count" inside a spline edge
      const last = edges && edges.length ? edges[edges.length - 1] : null;
      if (last && last.t === 4 && g[i + 1] && g[i + 1][0] >= 11 && g[i + 1][0] <= 13) { last.g.push(g[i]); continue; }
      flush();
      continue;
    }
    if (poly) {
      if (c === 73) poly.closed = parseInt(v, 10) !== 0;
      else if (c === 10) poly.pts.push({ x: parseFloat(v), y: 0, bulge: 0 });
      else if (c === 20 && poly.pts.length) poly.pts[poly.pts.length - 1].y = parseFloat(v);
      else if (c === 42 && poly.pts.length) poly.pts[poly.pts.length - 1].bulge = parseFloat(v);
    } else if (edges) {
      if (c === 72) edges.push({ t: parseInt(v, 10), g: [] });
      else if (edges.length) edges[edges.length - 1].g.push(g[i]);
    }
  }
  flush();
  return paths.filter((p) => (p.kind === 'poly' ? p.pts.length >= 2 : p.edges.length > 0));

  function finishEdge(e: RawEdge): HatchEdge | null {
    const eg = e.g;
    const ccw = num(eg, 73, 1) !== 0;
    switch (e.t) {
      case 1: return { kind: 'line', a: pt(eg, 10, 20), b: pt(eg, 11, 21) };
      case 2: return { kind: 'arc', c: pt(eg, 10, 20), r: num(eg, 40), a0: num(eg, 50) * DEG, a1: num(eg, 51, 360) * DEG, ccw };
      case 3: return { kind: 'ellipse', c: pt(eg, 10, 20), major: pt(eg, 11, 21), ratio: num(eg, 40, 1), t0: num(eg, 50) * DEG, t1: num(eg, 51, 360) * DEG, ccw };
      case 4: {
        const ctrl = pointList(eg, 10, 20);
        return { kind: 'spline', degree: num(eg, 94, 3), knots: nums(eg, 40), ctrl, weights: nums(eg, 42) };
      }
      default: return null;
    }
  }
}

// ── entity builder ────────────────────────────────────────────────────────────────────────────────
function buildEntity(item: Item): CadEntity | null {
  const { rec, subs } = item;
  const g = rec.g;
  const base = common(g);
  switch (rec.type) {
    case 'LINE':
      return { ...base, kind: 'LINE', a: pt(g, 10, 20), b: pt(g, 11, 21) };
    case 'CIRCLE':
      return num(g, 40) > 0 ? { ...base, kind: 'CIRCLE', c: pt(g, 10, 20), r: num(g, 40) } : null;
    case 'ARC':
      return num(g, 40) > 0 ? { ...base, kind: 'ARC', c: pt(g, 10, 20), r: num(g, 40), a0: num(g, 50) * DEG, a1: num(g, 51, 360) * DEG } : null;
    case 'LWPOLYLINE': {
      const pts = pointList(g, 10, 20, 42);
      return pts.length >= 2 ? { ...base, kind: 'POLY', pts, closed: !!(num(g, 70) & 1) } : null;
    }
    case 'POLYLINE': {
      const flag = num(g, 70);
      if (flag & (16 | 64)) return null; // 3D mesh / polyface mesh
      const pts: BulgePt[] = [];
      for (const v of subs) {
        if (num(v.g, 70) & 16) continue; // spline frame control point
        pts.push({ x: num(v.g, 10), y: num(v.g, 20), bulge: num(v.g, 42) });
      }
      return pts.length >= 2 ? { ...base, kind: 'POLY', pts, closed: !!(flag & 1) } : null;
    }
    case 'ELLIPSE':
      return {
        ...base, flip: undefined, kind: 'ELLIPSE', c: pt(g, 10, 20), major: pt(g, 11, 21),
        ratio: num(g, 40, 1), t0: num(g, 41, 0), t1: num(g, 42, 2 * Math.PI)
      };
    case 'SPLINE': {
      const ctrl = pointList(g, 10, 20);
      const fit = pointList(g, 11, 21);
      if (ctrl.length < 2 && fit.length < 2) return null;
      return {
        ...base, flip: undefined, kind: 'SPLINE', degree: num(g, 71, 3), knots: nums(g, 40), ctrl, weights: nums(g, 41), fit,
        closed: !!(num(g, 70) & 1)
      };
    }
    case 'HATCH': {
      const paths = hatchPaths(g);
      return paths.length ? { ...base, kind: 'HATCH', paths } : null;
    }
    case 'SOLID':
    case 'TRACE': {
      const pts: Pt[] = [pt(g, 10, 20), pt(g, 11, 21), pt(g, 12, 22)];
      if (has(g, 13)) pts.push(pt(g, 13, 23));
      return { ...base, kind: 'SOLID', pts };
    }
    case 'TEXT': {
      const text = cleanText(str(g, 1));
      return text ? { ...base, kind: 'TEXT', p: pt(g, 10, 20), text } : null;
    }
    case 'MTEXT': {
      // text arrives as 250-character chunks: any number of group 3 followed by the final group 1
      const raw = g.filter((x) => x[0] === 3).map((x) => x[1]).join('') + str(g, 1);
      const text = stripMText(raw);
      return text ? { ...base, kind: 'TEXT', p: pt(g, 10, 20), text } : null;
    }
    case 'DIMENSION':
      return str(g, 2) ? { ...base, flip: undefined, kind: 'DIMENSION', block: str(g, 2) } : null;
    case 'INSERT': {
      const attribs = subs
        .map((s) => {
          const text = cleanText(str(s.g, 1));
          return text ? { ...common(s.g), kind: 'TEXT' as const, p: pt(s.g, 10, 20), text } : null;
        })
        .filter((a): a is NonNullable<typeof a> => !!a);
      return {
        ...base, kind: 'INSERT', name: str(g, 2), p: pt(g, 10, 20), sx: num(g, 41, 1), sy: num(g, 42, 1), rot: num(g, 50) * DEG,
        cols: num(g, 70, 1), rows: num(g, 71, 1), colSp: num(g, 44), rowSp: num(g, 45), attribs
      };
    }
    default:
      return null;
  }
}

const buildAll = (items: Item[], skipPaper: boolean): CadEntity[] => {
  const out: CadEntity[] = [];
  for (const it of items) {
    if (skipPaper && num(it.rec.g, 67) === 1) continue;
    const e = buildEntity(it);
    if (e) out.push(e);
  }
  return out;
};

// ── document ──────────────────────────────────────────────────────────────────────────────────────
/** Parse DXF text (any version, ASCII, LF or CRLF) into the entities shown on the level canvas. */
export function parseDxfText(dxfText: string): ParsedDxf {
  const groups = tokenize(dxfText);

  // split into sections
  const sections = new Map<string, Group[]>();
  for (let i = 0; i < groups.length; i++) {
    if (groups[i][0] === 0 && groups[i][1].toUpperCase() === 'SECTION' && groups[i + 1]?.[0] === 2) {
      const name = groups[i + 1][1].toUpperCase();
      let j = i + 2;
      while (j < groups.length && !(groups[j][0] === 0 && groups[j][1].toUpperCase() === 'ENDSEC')) j++;
      sections.set(name, groups.slice(i + 2, j));
      i = j;
    }
  }

  // HEADER: "9 $INSUNITS" then "70 <n>"
  let insUnits: number | null = null;
  const header = sections.get('HEADER') ?? [];
  for (let i = 0; i < header.length - 1; i++) {
    if (header[i][0] === 9 && header[i][1].toUpperCase() === '$INSUNITS' && header[i + 1][0] === 70) {
      const v = parseInt(header[i + 1][1], 10);
      if (!isNaN(v)) insUnits = v;
    }
  }

  // TABLES / LAYER
  const layers = new Map<string, CadLayer>();
  for (const r of toRecords(sections.get('TABLES') ?? [])) {
    if (r.type !== 'LAYER') continue;
    const name = str(r.g, 2);
    if (!name) continue;
    const color = num(r.g, 62, 7);
    layers.set(name, { color: Math.abs(color) || 7, off: color < 0, frozen: !!(num(r.g, 70) & 1) });
  }

  // BLOCKS: BLOCK … entities … ENDBLK
  const blocks = new Map<string, CadBlock>();
  let curBlock: { name: string; base: Pt; recs: Rec[] } | null = null;
  for (const r of toRecords(sections.get('BLOCKS') ?? [])) {
    if (r.type === 'BLOCK') curBlock = { name: str(r.g, 2), base: pt(r.g, 10, 20), recs: [] };
    else if (r.type === 'ENDBLK') {
      if (curBlock?.name) blocks.set(curBlock.name.toUpperCase(), { name: curBlock.name, base: curBlock.base, entities: buildAll(structure(curBlock.recs), false) });
      curBlock = null;
    } else if (curBlock) curBlock.recs.push(r);
  }

  const entities = buildAll(structure(toRecords(sections.get('ENTITIES') ?? [])), true);
  const doc: CadDoc = { insUnits, layers, blocks, entities };
  const { entities: out, blocks: boxes, bbox } = explodeCad(doc);
  return { entities: out, blocks: boxes, bbox, insUnits };
}
