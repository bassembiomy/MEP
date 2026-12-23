/**
 * AutoCAD 2000 (AC1015) ASCII DXF writer — millimetre model space, paper-space layouts, symbol blocks.
 *
 *   - HEADER ($ACADVER AC1015, $INSUNITS 4, $LWDISPLAY, $LTSCALE, $HANDSEED, extents), empty CLASSES;
 *   - TABLES: VPORT, LTYPE, LAYER (colour, linetype, 370 lineweight), STYLE, VIEW, UCS, APPID, DIMSTYLE,
 *     BLOCK_RECORD — every record with a handle (5), owner (330) and subclass markers (100);
 *   - BLOCKS: *Model_Space, *Paper_Space, *Paper_Space0..n and one BLOCK per used symbol with an ATTDEF per attribute;
 *   - one anonymous *D block per DIMENSION, one DIMSTYLE per sheet scale;
 *   - ENTITIES: DIMENSION, HATCH (ANSI31), INSERT + ATTRIB + SEQEND, LWPOLYLINE, LINE, CIRCLE, ARC, TEXT, SOLID;
 *   - one paper-space layout per sheet (named by the sheet number) with the mandatory overall VIEWPORT (id 1) and a
 *     VIEWPORT showing the sheet's model-space frame at 1:scale;
 *   - OBJECTS: root DICTIONARY, ACAD_GROUP, ACAD_LAYOUT (LAYOUT objects), ACAD_MLINESTYLE, ACAD_PLOTSETTINGS,
 *     ACAD_PLOTSTYLENAME.
 * Plain 7-bit ASCII text (AutoCAD control codes %%c %%d %%p kept), CRLF line endings, strings <= 255 characters.
 */
import { entitiesBBox } from './drawingBuilder';
import { DIM, dimensionLabel, dimensionText, explodeEntity, type DimensionEntity } from './explode';
import { CTB_NAME } from './plotStyle';
import { attribPlacement, symbolDef } from './symbolLibrary';
import { TEXT_WIDTH_FACTOR, cleanText } from './textMetrics';
import type { BBox, Drawing, DrawEntity, LayerDef, Linetype, SymbolDef } from './drawingTypes';

type Ins = Extract<DrawEntity, { kind: 'insert' }>;

const LTYPES: { name: Linetype; description: string; pattern: number[] }[] = [
  { name: 'CONTINUOUS', description: 'Solid line', pattern: [] },
  { name: 'DASHED', description: 'Dashed __ __ __ __', pattern: [12.7, -6.35] },
  { name: 'HIDDEN', description: 'Hidden _ _ _ _', pattern: [6.35, -3.175] },
  { name: 'CENTER', description: 'Center ____ _ ____ _', pattern: [31.75, -6.35, 6.35, -6.35] },
  { name: 'PHANTOM', description: 'Phantom _____ __ __ _____', pattern: [31.75, -6.35, 6.35, -6.35, 6.35, -6.35] }
];

/** Real number: up to 6 decimals, always with a decimal point, no exponent, "-0.0" → "0.0". */
function num(v: number): string {
  if (!Number.isFinite(v)) return '0.0';
  let s = v.toFixed(6);
  s = s.replace(/0+$/, '');
  if (s.endsWith('.')) s += '0';
  return s === '-0.0' ? '0.0' : s;
}

/** Layer / table names: AutoCAD R12 allows A–Z 0–9 $ - _ only, max 31 chars, stored upper case. */
export function cleanName(n: string): string {
  const c = n.toUpperCase().replace(/[^A-Z0-9$_-]/g, '_');
  return c.length > 0 ? c.slice(0, 31) : '_';
}

function normDeg(a: number): number {
  return ((a % 360) + 360) % 360;
}

/** Valid AutoCAD lineweights in 1/100 mm. */
const VALID_LW = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
function lineweight(mm: number): number {
  const v = Math.round((Number.isFinite(mm) ? mm : 0.25) * 100);
  return VALID_LW.reduce((best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best), 25);
}

/** AutoCAD tag: upper case, no spaces. */
function cleanTag(t: string): string {
  const c = t.toUpperCase().replace(/[^A-Z0-9$_-]/g, '_');
  return c.length > 0 ? c.slice(0, 31) : '_';
}

const PAPER_NAMES: Record<string, string> = {
  A1: 'ISO_full_bleed_A1_(841.00_x_594.00_MM)',
  A2: 'ISO_full_bleed_A2_(594.00_x_420.00_MM)',
  A3: 'ISO_full_bleed_A3_(420.00_x_297.00_MM)'
};

interface Ctx {
  /** BLOCK_RECORD handle of the owning block (group 330). */
  owner: string;
  /** Entity belongs to a paper-space layout (group 67 = 1). */
  paper?: boolean;
  /** Entity lives in a symbol block definition: layer 0, colour BYBLOCK. */
  block?: boolean;
}

interface LayoutInfo {
  name: string;
  record: string;
  recordName: string;
  layoutHandle: string;
  paperW: number;
  paperH: number;
  paperKey: string;
  sheetIndex: number; // -1 = default / model
}

export function writeDxf(drawing: Drawing, opts?: { ltScale?: number }): string {
  const out: string[] = [];
  let handle = 0x10;
  const nextHandle = (): string => (handle++).toString(16).toUpperCase();

  const g = (code: number, value: string): void => {
    out.push(String(code).padStart(3, ' '));
    out.push(value);
  };
  const gr = (code: number, value: number): void => g(code, num(value));
  const gi = (code: number, value: number): void => {
    out.push(String(code).padStart(3, ' '));
    out.push(String(Math.trunc(value)).padStart(6, ' '));
  };
  const pt = (c: number, x: number, y: number, z = 0): void => {
    gr(c, x);
    gr(c + 10, y);
    gr(c + 20, z);
  };
  const section = (fn: () => void): string[] => {
    fn();
    return out.splice(0);
  };

  // ── used symbol blocks (insert entities), unique by cleaned name
  const used: SymbolDef[] = [];
  const usedNames = new Set<string>();
  for (const e of drawing.entities) {
    if (e.kind !== 'insert') continue;
    const n = cleanName(e.block);
    if (usedNames.has(n)) continue;
    usedNames.add(n);
    used.push(drawing.blocks?.find((b) => b.name === e.block) ?? symbolDef(e.block));
  }

  // ── extents over entities and sheet frames
  const bb: BBox = entitiesBBox(drawing.entities);
  let { minX, minY, maxX, maxY } = bb;
  if (drawing.entities.length === 0) {
    minX = minY = Infinity;
    maxX = maxY = -Infinity;
  }
  for (const s of drawing.sheets) {
    minX = Math.min(minX, s.originX);
    minY = Math.min(minY, s.originY);
    maxX = Math.max(maxX, s.originX + s.paperWidthMm * s.scale);
    maxY = Math.max(maxY, s.originY + s.paperHeightMm * s.scale);
  }
  if (!Number.isFinite(minX)) {
    minX = minY = 0;
    maxX = 420;
    maxY = 297;
  }
  const ltScale = drawing.sheets.length > 0 && drawing.sheets[0].scale > 0 ? drawing.sheets[0].scale : 50;
  const viewW = Math.max(1, maxX - minX);
  const viewH = Math.max(1, maxY - minY);

  // ── layers: "0" + declared + referenced-but-undeclared, unique by cleaned name
  const layers: LayerDef[] = [];
  const seen = new Set<string>(['0']);
  const addLayer = (l: LayerDef): void => {
    const n = cleanName(l.name);
    if (seen.has(n)) return;
    seen.add(n);
    layers.push({ ...l, name: n });
  };
  drawing.layers.forEach(addLayer);
  for (const e of drawing.entities) addLayer({ name: e.layer, color: 7, linetype: 'CONTINUOUS', lineweightMm: 0.25, description: '' });

  // ── pre-allocated structural handles
  const H = {
    rootDict: nextHandle(),
    groupDict: nextHandle(),
    layoutDict: nextHandle(),
    plotSetDict: nextHandle(),
    plotStyleDict: nextHandle(),
    placeholder: nextHandle(),
    mlineDict: nextHandle(),
    mlineStyle: nextHandle(),
    tVport: nextHandle(),
    tLtype: nextHandle(),
    tLayer: nextHandle(),
    tStyle: nextHandle(),
    tView: nextHandle(),
    tUcs: nextHandle(),
    tAppid: nextHandle(),
    tDim: nextHandle(),
    tBlockRec: nextHandle(),
    vport: nextHandle(),
    styleStd: nextHandle()
  };

  // layouts: Model + one paper layout per sheet (or one default)
  const modelRecord = nextHandle();
  const modelLayout = nextHandle();
  const layouts: LayoutInfo[] = [];
  const usedLayoutNames = new Set<string>(['Model']);
  const paperSpecs =
    drawing.sheets.length > 0
      ? drawing.sheets.map((s, i) => ({ name: s.number, w: s.paperWidthMm, h: s.paperHeightMm, key: s.paper, i }))
      : [{ name: 'Layout1', w: 420, h: 297, key: 'A3', i: -1 }];
  paperSpecs.forEach((s, k) => {
    let name = s.name.replace(/[<>/\\":;?*|,=`]/g, '_').slice(0, 255) || `Layout${k + 1}`;
    for (let n = 2; usedLayoutNames.has(name); n++) name = `${s.name}_${n}`;
    usedLayoutNames.add(name);
    layouts.push({
      name,
      record: nextHandle(),
      recordName: k === 0 ? '*Paper_Space' : `*Paper_Space${k - 1}`,
      layoutHandle: nextHandle(),
      paperW: s.w,
      paperH: s.h,
      paperKey: s.key,
      sheetIndex: s.i
    });
  });
  const symRecords = new Map<string, string>(used.map((d) => [cleanName(d.name), nextHandle()]));

  const dims = drawing.entities.filter((e): e is DimensionEntity => e.kind === 'dimension');
  const dimRecords = new Map(dims.map((d, i) => [d, { name: `*D${i + 1}`, record: nextHandle() }]));
  const dimScales = [...new Set(dims.map((d) => d.scale))].sort((a, b) => a - b);
  const dimStyle = (scale: number): string => `MEP-${num(scale).replace(/\.0$/, '').replace('.', '_')}`;

  // ── entity writers
  const head = (type: string, layer: string, ctx: Ctx, ltype?: string): void => {
    g(0, type);
    g(5, nextHandle());
    g(330, ctx.owner);
    g(100, 'AcDbEntity');
    if (ctx.paper) gi(67, 1);
    g(8, ctx.block && !layer.startsWith('M-') ? '0' : layer);
    if (ltype) g(6, ltype);
    if (ctx.block) gi(62, 0);
  };

  const ltypeOf = (e: DrawEntity): string | undefined => {
    if ((e.kind === 'line' || e.kind === 'polyline' || e.kind === 'circle') && e.linetype && e.linetype !== 'CONTINUOUS') {
      if (LTYPES.some((t) => t.name === e.linetype)) return e.linetype;
    }
    return undefined;
  };

  const hAlign = (a: 'left' | 'center' | 'right'): number => (a === 'left' ? 0 : a === 'center' ? 1 : 2);

  const writeInsert = (e: Ins, ctx: Ctx): void => {
    const name = cleanName(e.block);
    const def = used.find((d) => cleanName(d.name) === name);
    if (!def) return;
    const layer = cleanName(e.layer);
    const withAttribs = def.attributes.length > 0;
    head('INSERT', layer, ctx);
    g(100, 'AcDbBlockReference');
    if (withAttribs) gi(66, 1);
    g(2, name);
    pt(10, e.x, e.y);
    gr(41, e.scale);
    gr(42, e.scale);
    gr(43, e.scale);
    if (e.rotationDeg) gr(50, normDeg(e.rotationDeg));
    if (!withAttribs) return;
    for (const a of def.attributes) {
      const p = attribPlacement(e, a);
      const hj = hAlign(p.align);
      head('ATTRIB', layer, ctx);
      g(100, 'AcDbText');
      pt(10, p.x, p.y);
      gr(40, p.height);
      g(1, p.text ? cleanText(p.text) : '');
      gr(41, TEXT_WIDTH_FACTOR);
      if (p.rotationDeg) gr(50, normDeg(p.rotationDeg));
      if (hj !== 0) gi(72, hj);
      pt(11, p.x, p.y);
      g(100, 'AcDbAttribute');
      g(2, cleanTag(a.tag));
      gi(70, a.visible ? 0 : 1);
      gi(74, 2);
    }
    head('SEQEND', layer, ctx);
  };

  const writeDimension = (e: DimensionEntity, ctx: Ctx): void => {
    const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    const label = dimensionLabel(e);
    // a detail drawn at its own scale: a length factor keeps the dimension live, instead of typed text
    const shown = Number(dimensionText(e));
    const factor = e.text !== undefined && shown > 0 ? shown / len : 1;
    head('DIMENSION', cleanName(e.layer), ctx);
    g(100, 'AcDbDimension');
    g(2, dimRecords.get(e)!.name);
    pt(10, e.x2 - ((e.y2 - e.y1) / len) * e.offset, e.y2 + ((e.x2 - e.x1) / len) * e.offset);
    pt(11, label.x, label.y);
    gi(70, 1 + 32 + (e.textShift || e.textBelow ? 128 : 0));
    gi(71, 5);
    gr(42, len * factor);
    g(1, e.text === undefined || shown > 0 ? '' : cleanText(e.text));
    g(3, dimStyle(e.scale));
    g(100, 'AcDbAlignedDimension');
    pt(13, e.x1, e.y1);
    pt(14, e.x2, e.y2);
    if (Math.abs(factor - 1) * len < 0.5) return;
    g(1001, 'ACAD');
    g(1000, 'DSTYLE');
    g(1002, '{');
    gi(1070, 144);
    gr(1040, factor);
    g(1002, '}');
  };

  const writeEntity = (e: DrawEntity, ctx: Ctx): void => {
    const layer = cleanName(e.layer);
    switch (e.kind) {
      case 'line':
        head('LINE', layer, ctx, ltypeOf(e));
        g(100, 'AcDbLine');
        pt(10, e.x1, e.y1);
        pt(11, e.x2, e.y2);
        break;
      case 'circle':
        if (!(e.r > 0)) return;
        head('CIRCLE', layer, ctx, ltypeOf(e));
        g(100, 'AcDbCircle');
        pt(10, e.cx, e.cy);
        gr(40, e.r);
        break;
      case 'arc':
        if (!(e.r > 0)) return;
        head('ARC', layer, ctx);
        g(100, 'AcDbCircle');
        pt(10, e.cx, e.cy);
        gr(40, e.r);
        g(100, 'AcDbArc');
        gr(50, normDeg(e.startDeg));
        gr(51, normDeg(e.endDeg));
        break;
      case 'text': {
        if (!(e.height > 0)) return;
        const hj = e.align === 'left' ? 0 : e.align === 'center' ? 1 : 2;
        const vj = e.vAlign === 'baseline' ? 0 : e.vAlign === 'bottom' ? 1 : e.vAlign === 'middle' ? 2 : 3;
        head('TEXT', layer, ctx);
        g(100, 'AcDbText');
        pt(10, e.x, e.y);
        gr(40, e.height);
        g(1, cleanText(e.text));
        gr(41, TEXT_WIDTH_FACTOR);
        if (e.rotationDeg) gr(50, normDeg(e.rotationDeg));
        if (hj !== 0) gi(72, hj);
        if (hj !== 0 || vj !== 0) pt(11, e.x, e.y);
        g(100, 'AcDbText');
        if (vj !== 0) gi(73, vj);
        break;
      }
      case 'polyline': {
        if (e.points.length < 2) return;
        head('LWPOLYLINE', layer, ctx, ltypeOf(e));
        g(100, 'AcDbPolyline');
        gi(90, e.points.length);
        gi(70, e.closed ? 1 : 0);
        for (const [x, y] of e.points) {
          gr(10, x);
          gr(20, y);
        }
        break;
      }
      case 'solid': {
        const p = e.points;
        if (p.length < 3) return;
        const q = p.length === 3 ? [p[0], p[1], p[2], p[2]] : [p[0], p[1], p[3], p[2]];
        head('SOLID', layer, ctx);
        g(100, 'AcDbTrace');
        pt(10, q[0][0], q[0][1]);
        pt(11, q[1][0], q[1][1]);
        pt(12, q[2][0], q[2][1]);
        pt(13, q[3][0], q[3][1]);
        break;
      }
      case 'insert':
        writeInsert(e, ctx);
        break;
      case 'dimension':
        writeDimension(e, ctx);
        break;
      case 'hatch': {
        head('HATCH', layer, ctx);
        g(100, 'AcDbHatch');
        pt(10, 0, 0);
        pt(210, 0, 0, 1);
        g(2, 'ANSI31');
        gi(70, 0);
        gi(71, 0);
        gi(91, 1);
        gi(92, 3);
        gi(72, 0);
        gi(73, 1);
        gi(93, e.points.length);
        for (const [x, y] of e.points) {
          gr(10, x);
          gr(20, y);
        }
        gi(97, 0);
        gi(75, 0);
        gi(76, 1);
        gr(52, 0);
        gr(41, e.spacing / 3.175);
        gi(77, 0);
        gi(78, 1);
        gr(53, 45);
        gr(43, 0);
        gr(44, 0);
        gr(45, -e.spacing * Math.SQRT1_2);
        gr(46, e.spacing * Math.SQRT1_2);
        gi(79, 0);
        gi(98, 1);
        gr(10, e.points[0][0]);
        gr(20, e.points[0][1]);
        break;
      }
    }
  };

  /** Paper-space viewports of a layout: overall (id 1) + the sheet frame view (id 2). Returns the last viewport handle. */
  const writeViewports = (lay: LayoutInfo): string => {
    const ctx: Ctx = { owner: lay.record, paper: true };
    const w = lay.paperW;
    const h = lay.paperH;
    const vp = (id: number, vcx: number, vcy: number, viewH2: number): string => {
      const hnd = handle.toString(16).toUpperCase();
      head('VIEWPORT', '0', ctx);
      g(100, 'AcDbViewport');
      pt(10, w / 2, h / 2, 0);
      gr(40, w);
      gr(41, h);
      gi(68, id === 1 ? 1 : 2);
      gi(69, id);
      gr(12, vcx);
      gr(22, vcy);
      g(13, '0.0');
      g(23, '0.0');
      g(14, '10.0');
      g(24, '10.0');
      g(15, '10.0');
      g(25, '10.0');
      g(16, '0.0');
      g(26, '0.0');
      g(36, '1.0');
      g(17, '0.0');
      g(27, '0.0');
      g(37, '0.0');
      g(42, '50.0');
      g(43, '0.0');
      g(44, '0.0');
      gr(45, viewH2);
      g(50, '0.0');
      g(51, '0.0');
      gi(72, 1000);
      gi(90, id === 1 ? 557088 : 32800);
      g(1, '');
      gi(281, 0);
      gi(71, 1);
      gi(74, 0);
      g(110, '0.0');
      g(120, '0.0');
      g(130, '0.0');
      g(111, '1.0');
      g(121, '0.0');
      g(131, '0.0');
      g(112, '0.0');
      g(122, '1.0');
      g(132, '0.0');
      gi(79, 0);
      g(146, '0.0');
      return hnd;
    };
    vp(1, w / 2, h / 2, h);
    if (lay.sheetIndex < 0) return handle > 0 ? (handle - 1).toString(16).toUpperCase() : '0';
    const s = drawing.sheets[lay.sheetIndex];
    const cx = s.originX + (s.paperWidthMm * s.scale) / 2;
    const cy = s.originY + (s.paperHeightMm * s.scale) / 2;
    return vp(2, cx, cy, s.paperHeightMm * s.scale);
  };

  const blockHeader = (name: string, recordHandle: string, paper: boolean, anonymous = false): void => {
    g(0, 'BLOCK');
    g(5, nextHandle());
    g(330, recordHandle);
    g(100, 'AcDbEntity');
    if (paper) gi(67, 1);
    g(8, '0');
    g(100, 'AcDbBlockBegin');
    g(2, name);
    gi(70, anonymous ? 1 : 0);
    pt(10, 0, 0, 0);
    g(3, name);
    g(1, '');
  };
  const blockFooter = (recordHandle: string, paper: boolean): void => {
    g(0, 'ENDBLK');
    g(5, nextHandle());
    g(330, recordHandle);
    g(100, 'AcDbEntity');
    if (paper) gi(67, 1);
    g(8, '0');
    g(100, 'AcDbBlockEnd');
  };

  // ── ENTITIES + BLOCKS are generated first (handles), TABLES/OBJECTS/HEADER afterwards (they only need known handles)
  const lastViewport = new Map<string, string>();

  const blocks = section(() => {
    g(0, 'SECTION');
    g(2, 'BLOCKS');
    blockHeader('*Model_Space', modelRecord, false);
    blockFooter(modelRecord, false);
    layouts.forEach((lay, k) => {
      blockHeader(lay.recordName, lay.record, true);
      if (k > 0) lastViewport.set(lay.record, writeViewports(lay));
      blockFooter(lay.record, true);
    });
    for (const d of used) {
      const name = cleanName(d.name);
      const rec = symRecords.get(name) as string;
      const ctx: Ctx = { owner: rec, block: true };
      blockHeader(name, rec, false);
      for (const ge of d.geometry) if (ge.kind !== 'insert') writeEntity(ge, ctx);
      for (const a of d.attributes) {
        const hj = a.align === 'center' ? 1 : 0;
        g(0, 'ATTDEF');
        g(5, nextHandle());
        g(330, rec);
        g(100, 'AcDbEntity');
        g(8, '0');
        gi(62, 0);
        g(100, 'AcDbText');
        pt(10, a.x, a.y);
        gr(40, a.height);
        g(1, '');
        gr(41, TEXT_WIDTH_FACTOR);
        if (hj !== 0) gi(72, hj);
        pt(11, a.x, a.y);
        g(100, 'AcDbAttributeDefinition');
        g(3, cleanText(a.prompt || a.tag));
        g(2, cleanTag(a.tag));
        gi(70, a.visible ? 0 : 1);
        gi(74, 2);
      }
      blockFooter(rec, false);
    }
    for (const [d, { name, record }] of dimRecords) {
      blockHeader(name, record, false, true);
      for (const q of explodeEntity(d)) writeEntity(q, { owner: record, block: true });
      blockFooter(record, false);
    }
    g(0, 'ENDSEC');
  });

  const entities = section(() => {
    g(0, 'SECTION');
    g(2, 'ENTITIES');
    const ctx: Ctx = { owner: modelRecord };
    for (const e of drawing.entities) writeEntity(e, ctx);
    // the first paper-space layout's viewports are written in ENTITIES (AutoCAD convention)
    lastViewport.set(layouts[0].record, writeViewports(layouts[0]));
    g(0, 'ENDSEC');
  });

  const tables = section(() => {
    const table = (name: string, h: string, count: number, body: () => void, extra?: () => void): void => {
      g(0, 'TABLE');
      g(2, name);
      g(5, h);
      g(330, '0');
      g(100, 'AcDbSymbolTable');
      gi(70, count);
      extra?.();
      body();
      g(0, 'ENDTAB');
    };
    const rec = (type: string, h: string, owner: string, sub: string): void => {
      g(0, type);
      g(5, h);
      g(330, owner);
      g(100, 'AcDbSymbolTableRecord');
      g(100, sub);
    };

    g(0, 'SECTION');
    g(2, 'TABLES');

    table('VPORT', H.tVport, 1, () => {
      rec('VPORT', H.vport, H.tVport, 'AcDbViewportTableRecord');
      g(2, '*ACTIVE');
      gi(70, 0);
      g(10, '0.0');
      g(20, '0.0');
      g(11, '1.0');
      g(21, '1.0');
      gr(12, (minX + maxX) / 2);
      gr(22, (minY + maxY) / 2);
      g(13, '0.0');
      g(23, '0.0');
      gr(14, 10 * ltScale);
      gr(24, 10 * ltScale);
      gr(15, 10 * ltScale);
      gr(25, 10 * ltScale);
      g(16, '0.0');
      g(26, '0.0');
      g(36, '1.0');
      g(17, '0.0');
      g(27, '0.0');
      g(37, '0.0');
      gr(40, viewH * 1.05);
      gr(41, Math.min(10, Math.max(0.2, viewW / viewH)));
      g(42, '50.0');
      g(43, '0.0');
      g(44, '0.0');
      g(50, '0.0');
      g(51, '0.0');
      gi(71, 0);
      gi(72, 1000);
      gi(73, 1);
      gi(74, 3);
      gi(75, 0);
      gi(76, 0);
      gi(77, 0);
      gi(78, 0);
    });

    // LTYPE: ByBlock, ByLayer, then the line types
    table('LTYPE', H.tLtype, LTYPES.length + 2, () => {
      for (const n of ['ByBlock', 'ByLayer']) {
        rec('LTYPE', nextHandle(), H.tLtype, 'AcDbLinetypeTableRecord');
        g(2, n);
        gi(70, 0);
        g(3, '');
        gi(72, 65);
        gi(73, 0);
        g(40, '0.0');
      }
      for (const lt of LTYPES) {
        rec('LTYPE', nextHandle(), H.tLtype, 'AcDbLinetypeTableRecord');
        g(2, lt.name);
        gi(70, 0);
        g(3, lt.description);
        gi(72, 65);
        gi(73, lt.pattern.length);
        gr(40, lt.pattern.reduce((a, v) => a + Math.abs(v), 0));
        for (const v of lt.pattern) {
          gr(49, v);
          gi(74, 0);
        }
      }
    });

    const layerRec = (name: string, color: number, lt: string, lw: number): void => {
      rec('LAYER', nextHandle(), H.tLayer, 'AcDbLayerTableRecord');
      g(2, name);
      gi(70, 0);
      gi(62, color);
      g(6, lt);
      gi(370, lw);
      g(390, H.placeholder);
    };
    table('LAYER', H.tLayer, layers.length + 1, () => {
      layerRec('0', 7, 'CONTINUOUS', 25);
      for (const l of layers) {
        layerRec(
          l.name,
          Math.min(255, Math.max(1, Math.round(l.color))),
          LTYPES.some((t) => t.name === l.linetype) ? l.linetype : 'CONTINUOUS',
          lineweight(l.lineweightMm)
        );
      }
    });

    table('STYLE', H.tStyle, 2, () => {
      rec('STYLE', H.styleStd, H.tStyle, 'AcDbTextStyleTableRecord');
      g(2, 'STANDARD');
      gi(70, 0);
      g(40, '0.0');
      gr(41, TEXT_WIDTH_FACTOR);
      g(50, '0.0');
      gi(71, 0);
      g(42, '2.5');
      g(3, 'arial.ttf');
      g(4, '');
      rec('STYLE', nextHandle(), H.tStyle, 'AcDbTextStyleTableRecord');
      g(2, 'ARIAL');
      gi(70, 0);
      g(40, '0.0');
      gr(41, TEXT_WIDTH_FACTOR);
      g(50, '0.0');
      gi(71, 0);
      g(42, '2.5');
      g(3, 'arial.ttf');
      g(4, '');
    });

    table('VIEW', H.tView, 0, () => undefined);
    table('UCS', H.tUcs, 0, () => undefined);

    table('APPID', H.tAppid, 1, () => {
      rec('APPID', nextHandle(), H.tAppid, 'AcDbRegAppTableRecord');
      g(2, 'ACAD');
      gi(70, 0);
    });

    table(
      'DIMSTYLE',
      H.tDim,
      1 + dimScales.length,
      () => {
        for (const [name, scale] of [['STANDARD', ltScale], ...dimScales.map((v) => [dimStyle(v), v])] as [string, number][]) {
          g(0, 'DIMSTYLE');
          g(105, nextHandle());
          g(330, H.tDim);
          g(100, 'AcDbSymbolTableRecord');
          g(100, 'AcDbDimStyleTableRecord');
          g(2, name);
          gi(70, 0);
          g(3, '');
          g(4, '');
          // sizes in paper mm; 40 = overall scale; ticks instead of arrows (142); 147 = text gap
          const reals: [number, number][] = [
            [40, scale], [41, 2.5], [42, DIM.extensionOffset], [43, 7], [44, DIM.extensionBeyond], [45, 0], [46, DIM.lineBeyond], [47, 0], [48, 0],
            [140, DIM.textHeight], [141, 0], [142, DIM.tick], [143, 0.03937007874], [144, 1], [145, 0], [146, 1], [147, DIM.textGap]
          ];
          for (const [c, v] of reals) gr(c, v);
          // text above the line (77) and along it (73, 74), always between the extension lines (172, 174), no decimals (271)
          const ints: [number, number][] = [
            [71, 0], [72, 0], [73, 0], [74, 0], [75, 0], [76, 0], [77, 1], [78, 8],
            [170, 0], [171, 0], [172, 1], [173, 0], [174, 1], [175, 0], [176, 0], [177, 0], [178, 0], [271, 0], [277, 2], [278, 46], [279, 2]
          ];
          for (const [c, v] of ints) gi(c, v);
          g(340, H.styleStd);
        }
      },
      () => {
        gi(71, 1 + dimScales.length);
      }
    );

    table('BLOCK_RECORD', H.tBlockRec, 1 + layouts.length + used.length + dims.length, () => {
      const brec = (name: string, h: string, layoutH: string | null): void => {
        rec('BLOCK_RECORD', h, H.tBlockRec, 'AcDbBlockTableRecord');
        g(2, name);
        if (layoutH) g(340, layoutH);
        gi(70, 4);
        gi(280, 1);
        gi(281, 0);
      };
      brec('*Model_Space', modelRecord, modelLayout);
      for (const lay of layouts) brec(lay.recordName, lay.record, lay.layoutHandle);
      for (const d of used) {
        const name = cleanName(d.name);
        brec(name, symRecords.get(name) as string, null);
      }
      for (const { name, record } of dimRecords.values()) brec(name, record, null);
    });

    g(0, 'ENDSEC');
  });

  const objects = section(() => {
    g(0, 'SECTION');
    g(2, 'OBJECTS');

    const dict = (h: string, owner: string, entries: [string, string][], plain = true): void => {
      g(0, 'DICTIONARY');
      g(5, h);
      g(330, owner);
      g(100, 'AcDbDictionary');
      if (plain) gi(281, 1);
      for (const [n, t] of entries) {
        g(3, n);
        g(350, t);
      }
    };
    dict(H.rootDict, '0', [
      ['ACAD_GROUP', H.groupDict],
      ['ACAD_LAYOUT', H.layoutDict],
      ['ACAD_MLINESTYLE', H.mlineDict],
      ['ACAD_PLOTSETTINGS', H.plotSetDict],
      ['ACAD_PLOTSTYLENAME', H.plotStyleDict]
    ]);
    dict(H.groupDict, H.rootDict, []);
    dict(H.layoutDict, H.rootDict, [['Model', modelLayout], ...layouts.map((l): [string, string] => [l.name, l.layoutHandle])]);
    dict(H.mlineDict, H.rootDict, [['Standard', H.mlineStyle]]);
    dict(H.plotSetDict, H.rootDict, []);

    g(0, 'ACDBDICTIONARYWDFLT');
    g(5, H.plotStyleDict);
    g(330, H.rootDict);
    g(100, 'AcDbDictionary');
    gi(281, 1);
    g(3, 'Normal');
    g(350, H.placeholder);
    g(100, 'AcDbDictionaryWithDefault');
    g(340, H.placeholder);

    g(0, 'ACDBPLACEHOLDER');
    g(5, H.placeholder);
    g(330, H.plotStyleDict);

    g(0, 'MLINESTYLE');
    g(5, H.mlineStyle);
    g(330, H.mlineDict);
    g(100, 'AcDbMlineStyle');
    g(2, 'STANDARD');
    gi(70, 0);
    g(3, '');
    gi(62, 256);
    g(51, '90.0');
    g(52, '90.0');
    gi(71, 2);
    g(49, '0.5');
    gi(62, 256);
    g(6, 'BYLAYER');
    g(49, '-0.5');
    gi(62, 256);
    g(6, 'BYLAYER');

    const layoutObj = (name: string, h: string, rec: string, lastVp: string, order: number, w: number, hh: number, paperKey: string, model: boolean): void => {
      g(0, 'LAYOUT');
      g(5, h);
      g(102, '{ACAD_REACTORS');
      g(330, H.layoutDict);
      g(102, '}');
      g(330, H.layoutDict);
      g(100, 'AcDbPlotSettings');
      g(1, '');
      g(2, model ? 'none_device' : 'DWG To PDF.pc3');
      g(4, model ? '' : (PAPER_NAMES[paperKey] ?? ''));
      g(6, '');
      for (const c of [40, 41, 42, 43]) g(c, '0.0');
      gr(44, w);
      gr(45, hh);
      g(46, '0.0');
      g(47, '0.0');
      g(48, '0.0');
      g(49, '0.0');
      g(140, '0.0');
      g(141, '0.0');
      g(142, '1.0');
      g(143, '1.0');
      gi(70, model ? 1712 : 688);
      gi(72, 1);
      gi(73, 0);
      gi(74, model ? 0 : 5);
      g(7, CTB_NAME);
      gi(75, 16);
      g(147, '1.0');
      g(148, '0.0');
      g(149, '0.0');
      g(100, 'AcDbLayout');
      g(1, name);
      gi(70, 1);
      gi(71, order);
      g(10, '0.0');
      g(20, '0.0');
      gr(11, w);
      gr(21, hh);
      g(12, '0.0');
      g(22, '0.0');
      g(32, '0.0');
      g(14, '0.0');
      g(24, '0.0');
      g(34, '0.0');
      gr(15, w);
      gr(25, hh);
      g(35, '0.0');
      g(146, '0.0');
      g(13, '0.0');
      g(23, '0.0');
      g(33, '0.0');
      g(16, '1.0');
      g(26, '0.0');
      g(36, '0.0');
      g(17, '0.0');
      g(27, '1.0');
      g(37, '0.0');
      gi(76, 0);
      g(330, rec);
      if (lastVp) g(331, lastVp);
    };
    layoutObj('Model', modelLayout, modelRecord, H.vport, 0, 420, 297, 'A3', true);
    layouts.forEach((l, k) => layoutObj(l.name, l.layoutHandle, l.record, lastViewport.get(l.record) ?? '', k + 1, l.paperW, l.paperH, l.paperKey, false));

    g(0, 'ENDSEC');
  });

  const header = section(() => {
    g(0, 'SECTION');
    g(2, 'HEADER');
    g(9, '$ACADVER');
    g(1, 'AC1015');
    g(9, '$HANDSEED');
    g(5, handle.toString(16).toUpperCase());
    g(9, '$DWGCODEPAGE');
    g(3, 'ANSI_1252');
    g(9, '$INSBASE');
    pt(10, 0, 0, 0);
    g(9, '$EXTMIN');
    pt(10, minX, minY, 0);
    g(9, '$EXTMAX');
    pt(10, maxX, maxY, 0);
    g(9, '$LIMMIN');
    gr(10, minX);
    gr(20, minY);
    g(9, '$LIMMAX');
    gr(10, maxX);
    gr(20, maxY);
    g(9, '$ORTHOMODE');
    gi(70, 0);
    g(9, '$REGENMODE');
    gi(70, 1);
    g(9, '$FILLMODE');
    gi(70, 1);
    g(9, '$QTEXTMODE');
    gi(70, 0);
    g(9, '$MIRRTEXT');
    gi(70, 0);
    g(9, '$LTSCALE');
    // sheets: patterns are measured on the paper of every viewport ($PSLTSCALE 1), at half size like the SVG preview
    gr(40, opts?.ltScale !== undefined && opts.ltScale > 0 ? opts.ltScale : drawing.sheets.length > 0 ? 0.5 : ltScale);
    g(9, '$PSLTSCALE');
    gi(70, 1);
    g(9, '$ATTMODE');
    gi(70, 1);
    g(9, '$TEXTSIZE');
    gr(40, 2.5 * ltScale);
    g(9, '$TEXTSTYLE');
    g(7, 'STANDARD');
    g(9, '$CLAYER');
    g(8, '0');
    g(9, '$CELTYPE');
    g(6, 'BYLAYER');
    g(9, '$CECOLOR');
    gi(62, 256);
    g(9, '$CELWEIGHT');
    gi(370, -1);
    g(9, '$DIMSCALE');
    gr(40, ltScale);
    g(9, '$DIMSTYLE');
    g(2, 'STANDARD');
    g(9, '$LUNITS');
    gi(70, 2);
    g(9, '$LUPREC');
    gi(70, 0);
    g(9, '$AUNITS');
    gi(70, 0);
    g(9, '$AUPREC');
    gi(70, 0);
    g(9, '$PDMODE');
    gi(70, 0);
    g(9, '$PDSIZE');
    g(40, '0.0');
    g(9, '$TILEMODE');
    gi(70, 1);
    g(9, '$LWDISPLAY');
    gi(290, 1);
    g(9, '$INSUNITS');
    gi(70, 4);
    g(9, '$MEASUREMENT');
    gi(70, 1);
    g(9, '$PSTYLEMODE');
    gi(290, 1);
    g(0, 'ENDSEC');
  });

  const classes = ['  0', 'SECTION', '  2', 'CLASSES', '  0', 'ENDSEC'];
  const all = [...header, ...classes, ...tables, ...blocks, ...entities, ...objects];
  all.push('  0', 'EOF');
  return all.join('\r\n') + '\r\n';
}
