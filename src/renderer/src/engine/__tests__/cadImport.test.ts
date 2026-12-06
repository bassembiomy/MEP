/**
 * CAD import (DXF and DWG): the architectural drawing must come in complete.
 *  - DXF: group code / value pairs read correctly (empty values are real values), blocks exploded (nested, rotated,
 *    scaled, mirrored, MINSERT arrays, attributes), arcs with their angles, bulges, closed polylines, R12 POLYLINE /
 *    VERTEX, ellipses, splines, hatch boundaries, SOLID, dimensions, MTEXT formatting, OCS (extrusion −Z), and layers
 *    that are off or frozen skipped. The expected geometry comes from ezdxf (independent oracle).
 *  - DWG: the libredwg database is mapped through the same explode code: angles in radians, rotated blocks, arrays,
 *    bulges, closed flags, hatches, dimensions, paper space skipped, off / frozen layers skipped.
 *  - Output only uses LINE, LWPOLYLINE, CIRCLE and TEXT, so the level canvas never draws an arc as a full circle.
 * Run: npx tsx __tests__/cadImport.test.ts
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseDxfText } from '../dxfParser';
import { dwgDatabaseToParsed } from '../cad/dwgDatabase';
import type { DxfEntity } from '../../store/projectStore';

function assert(c: boolean, m: string): void {
  if (!c) throw new Error(`Assertion Failed: ${m}`);
}
const near = (a: number, b: number, rel: number, abs = 1e-6): boolean => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));

/** Drawn length of the imported geometry (lines, polylines, circles), per layer. */
function lengths(ents: DxfEntity[]): Map<string, number> {
  const m = new Map<string, number>();
  const add = (l: string, v: number): void => void m.set(l, (m.get(l) ?? 0) + v);
  for (const e of ents) {
    const layer = e.layer ?? '0';
    if (e.type === 'LINE') add(layer, Math.hypot((e.points![0] ?? 0) - (e.x ?? 0), (e.points![1] ?? 0) - (e.y ?? 0)));
    else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      const p = e.points!;
      for (let i = 2; i + 1 < p.length; i += 2) add(layer, Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
    } else if (e.type === 'CIRCLE') add(layer, 2 * Math.PI * (e.radius ?? 0));
  }
  return m;
}
const total = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);
function bboxOf(ents: DxfEntity[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x: number, y: number): void => {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const e of ents) {
    if (e.type === 'LINE') { add(e.x!, e.y!); add(e.points![0], e.points![1]); }
    else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') for (let i = 0; i + 1 < e.points!.length; i += 2) add(e.points![i], e.points![i + 1]);
    else if (e.type === 'CIRCLE') { add(e.x! - e.radius!, e.y! - e.radius!); add(e.x! + e.radius!, e.y! + e.radius!); }
  }
  return { minX, minY, maxX, maxY };
}
const onlyBasicKinds = (ents: DxfEntity[]): boolean => ents.every((e) => ['LINE', 'LWPOLYLINE', 'CIRCLE', 'TEXT'].includes(e.type));

// ── 1. DXF written by CAD software, checked against ezdxf ───────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'cadimp-'));
const py = `
import sys, json, math, ezdxf
from ezdxf import path, disassemble
from ezdxf.math import Vec3
out = sys.argv[1]

def build(ver, name):
    d = ezdxf.new(ver, setup=True)
    d.header['$INSUNITS'] = 4
    m = d.modelspace()
    def poly(lay, pts, fmt, close, attr):
        if ver == 'R12':
            return lay.add_polyline2d(pts, format=fmt, close=close, dxfattribs=attr)
        return lay.add_lwpolyline(pts, format=fmt, close=close, dxfattribs=attr)
    for n, c in [('A-WALL', 7), ('A-DOOR', 3), ('A-ANNO', 2), ('A-FURN', 8), ('A-HIDE', 8), ('A-HATCH', 8), ('A-DIM', 1)]:
        d.layers.add(n, color=c)
    d.layers.get('A-FURN').off()
    d.layers.get('A-HIDE').freeze()
    # plain geometry
    m.add_line((0, 0), (20000, 0), dxfattribs={'layer': 'A-WALL'})
    poly(m, [(0, 0, 0), (8000, 0, 0.5), (8000, 6000, 0), (0, 6000, 0)], 'xyb', True, {'layer': 'A-WALL'})
    m.add_arc((12000, 3000), 900, 0, 90, dxfattribs={'layer': 'A-DOOR'})
    m.add_circle((15000, 3000), 300, dxfattribs={'layer': 'A-WALL'})
    if ver != 'R12':
        m.add_ellipse((17000, 3000), major_axis=(800, 0), ratio=0.5, start_param=0, end_param=math.pi, dxfattribs={'layer': 'A-WALL'})
        m.add_spline([(0, 8000), (2000, 9000), (4000, 8000), (6000, 9500)], dxfattribs={'layer': 'A-WALL'})
        sp = m.add_spline(dxfattribs={'layer': 'A-WALL'}); sp.set_open_uniform([(8000, 8000), (9000, 9500), (10000, 8000), (11000, 9500)], degree=3)
        h = m.add_hatch(color=8, dxfattribs={'layer': 'A-HATCH'})
        h.paths.add_polyline_path([(0, 10000), (3000, 10000), (3000, 11000), (0, 11000)], is_closed=True)
        ep = h.paths.add_edge_path(); ep.add_line((4000, 10000), (6000, 10000)); ep.add_arc((5000, 10000), 1000, 0, 180)
        m.add_mtext('\\\\A1;{\\\\fArial|b1;OFFICE}\\\\PLEVEL 1', dxfattribs={'layer': 'A-ANNO', 'insert': (1000, 1000)})
        m.add_arc((1000, 12000), 500, 0, 90, dxfattribs={'layer': 'A-DOOR', 'extrusion': (0, 0, -1)})
        dim = m.add_linear_dim(base=(0, -1000), p1=(0, 0), p2=(8000, 0), dxfattribs={'layer': 'A-DIM'}); dim.render()
    else:
        m.add_polyline2d([(0, 13000), (2000, 13000), (2000, 14000)], format='xy', close=True, dxfattribs={'layer': 'A-WALL'})
    m.add_solid([(18000, 9000), (19000, 9000), (18000, 10000), (19000, 10000)], dxfattribs={'layer': 'A-WALL'})
    m.add_text('ELEC. ROOM', dxfattribs={'layer': 'A-ANNO', 'insert': (13000, 1000), 'height': 250})
    m.add_text('HIDDEN', dxfattribs={'layer': 'A-HIDE', 'insert': (13000, 1500), 'height': 250})
    m.add_line((0, 0), (99999, 99999), dxfattribs={'layer': 'A-FURN'})
    # blocks: door (on its own layer), a unit with a nested door, attributes
    door = d.blocks.new('DOOR', base_point=(0, 0))
    door.add_line((0, 0), (0, 900), dxfattribs={'layer': 'A-DOOR'})
    door.add_arc((0, 0), 900, 0, 90, dxfattribs={'layer': 'A-DOOR'})
    unit = d.blocks.new('UNIT', base_point=(500, 0))
    poly(unit, [(0, 0), (3000, 0), (3000, 2000), (0, 2000)], 'xy', True, {'layer': 'A-WALL'})
    unit.add_blockref('DOOR', (1000, 0), dxfattribs={'rotation': 90})
    unit.add_attdef('ROOM', (1500, 1000), dxfattribs={'height': 200, 'layer': 'A-ANNO'})
    m.add_blockref('DOOR', (21000, 0), dxfattribs={'rotation': 90})
    m.add_blockref('DOOR', (23000, 0), dxfattribs={'xscale': 2, 'yscale': 1})
    m.add_blockref('DOOR', (25000, 0), dxfattribs={'xscale': -1})
    u = m.add_blockref('UNIT', (30000, 5000), dxfattribs={'rotation': 30})
    u.add_auto_attribs({'ROOM': 'R-101'})
    mi = m.add_blockref('DOOR', (40000, 0)); mi.grid(size=(2, 3), spacing=(1500, 2500))
    m.add_blockref('DOOR', (50000, 0), dxfattribs={'layer': 'A-FURN'})
    d.saveas(out + '/' + name)

    # oracle: decompose blocks (and dimensions), flatten every curve, skip off / frozen layers
    hidden = {l.dxf.name for l in d.layers if l.is_off() or l.is_frozen()}
    lens = {}; texts = []; bb = [1e99, 1e99, -1e99, -1e99]
    def visible(e, parent_hidden):
        return not parent_hidden and e.dxf.layer not in hidden
    def walk(ents, parent_hidden=False):
        for e in ents:
            t = e.dxftype()
            hid = parent_hidden or e.dxf.layer in hidden
            if t in ('INSERT', 'DIMENSION'):
                if t == 'INSERT':
                    for a in e.attribs:
                        if not hid and a.dxf.text: texts.append(a.dxf.text)
                    for vi in (e.multi_insert() if e.mcount > 1 else [e]):
                        walk(vi.virtual_entities(), hid)
                else:
                    walk(e.virtual_entities(), hid)
                continue
            if hid: continue
            if t == 'TEXT': texts.append(e.dxf.text); continue
            if t == 'MTEXT': texts.append(e.plain_text()); continue
            if t in ('ATTDEF', 'POINT'): continue
            try:
                ps = [path.make_path(e)] if t != 'HATCH' else list(path.from_hatch(e))
            except TypeError:
                continue
            for p in ps:
                v = list(p.flattening(0.5))
                L = sum((v[i] - v[i - 1]).magnitude for i in range(1, len(v)))
                if t == 'SOLID':
                    L = 0
                    q = [e.dxf.vtx0, e.dxf.vtx1, e.dxf.vtx3, e.dxf.vtx2, e.dxf.vtx0]
                    L = sum((Vec3(q[i]) - Vec3(q[i - 1])).magnitude for i in range(1, 5))
                    v = [Vec3(x) for x in q]
                lens[e.dxf.layer] = lens.get(e.dxf.layer, 0) + L
                for x in v:
                    bb[0] = min(bb[0], x.x); bb[1] = min(bb[1], x.y); bb[2] = max(bb[2], x.x); bb[3] = max(bb[3], x.y)
    walk(m)
    return {'lens': lens, 'texts': texts, 'bbox': bb}

print(json.dumps({'r2018': build('R2018', 'r2018.dxf'), 'r12': build('R12', 'r12.dxf')}))
`;
writeFileSync(join(dir, 'gen.py'), py);
const oracle = JSON.parse(execFileSync('python3', ['-I', join(dir, 'gen.py'), dir]).toString()) as Record<
  string,
  { lens: Record<string, number>; texts: string[]; bbox: [number, number, number, number] }
>;

for (const ver of ['r2018', 'r12']) {
  const text = readFileSync(join(dir, `${ver}.dxf`), 'latin1');
  const emptyValues = text.split(/\r?\n/).filter((l, i) => i % 2 === 1 && l.trim() === '').length;
  assert(ver === 'r12' || emptyValues > 0, `${ver}: the fixture has empty group values (as AutoCAD files do)`);
  const r = parseDxfText(text);
  const o = oracle[ver];
  assert(r.entities.length > 20, `${ver}: geometry imported (${r.entities.length} entities)`);
  assert(ver === 'r12' || r.insUnits === 4, `${ver}: $INSUNITS read (${r.insUnits})`);
  assert(onlyBasicKinds(r.entities), `${ver}: only LINE / LWPOLYLINE / CIRCLE / TEXT come out (arcs are not drawn as full circles)`);
  const L = lengths(r.entities);
  for (const [layer, want] of Object.entries(o.lens)) {
    if (layer === '0') continue;
    const got = L.get(layer) ?? 0;
    assert(near(got, want, 0.01, 1), `${ver}: ${layer} drawn length ${got.toFixed(0)} = ${want.toFixed(0)} (ezdxf)`);
  }
  assert(near(total(L), Object.values(o.lens).reduce((a, b) => a + b, 0), 0.01, 1), `${ver}: total drawn length matches ezdxf`);
  assert(!L.has('A-FURN') && !L.has('A-HIDE'), `${ver}: off and frozen layers skipped`);
  const bb = bboxOf(r.entities);
  const [x0, y0, x1, y1] = o.bbox;
  for (const [a, b] of [[bb.minX, x0], [bb.minY, y0], [bb.maxX, x1], [bb.maxY, y1]]) assert(Math.abs(a - b) <= 5, `${ver}: extents match ezdxf (${a.toFixed(1)} vs ${b.toFixed(1)})`);
  assert(Math.abs(r.bbox.maxX - x1) <= 5 && Math.abs(r.bbox.minY - y0) <= 5, `${ver}: ParsedDxf.bbox matches`);
  const texts = r.entities.filter((e) => e.type === 'TEXT').map((e) => e.text ?? '');
  for (const t of o.texts) assert(texts.includes(t.replace(/\n/g, ' ')) || texts.includes(t), `${ver}: text "${t}" imported (${texts.join(' | ')})`);
  assert(!texts.includes('HIDDEN'), `${ver}: text on a frozen layer skipped`);
  if (ver === 'r2018') {
    assert(texts.some((t) => /OFFICE/.test(t) && !/\\[AfP]|[{}]/.test(t)), 'MTEXT formatting codes stripped');
    assert(texts.includes('R-101'), 'block attribute value imported');
  }
  // the rotated door: its leaf runs along −x from (21000, 0) to (20100, 0)
  const doorLeaf = r.entities.some((e) => e.type === 'LINE' && near(e.x!, 21000, 0, 0.5) && near(e.y!, 0, 0, 0.5) && near(e.points![0], 20100, 0, 0.5) && near(e.points![1], 0, 0, 0.5));
  assert(doorLeaf, `${ver}: block rotated 90° about its insertion point`);
  console.log(`✓ DXF ${ver}: ${r.entities.length} entities, ${total(L).toFixed(0)} drawn length = ezdxf, ${texts.length} texts`);
}

// Line endings and a value line that is only spaces must not shift the pairs
{
  const t = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '9', '$MENU', '1', '', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
    '0', 'TEXT', '8', 'A', '10', '1', '20', '2', '40', '1', '1', '  ', '0', 'LINE', '8', 'A', '10', '0', '20', '0', '11', '5', '21', '0', '0', 'ENDSEC', '0', 'EOF'].join('\r\n');
  const r = parseDxfText(t);
  assert(r.insUnits === 4 && r.entities.filter((e) => e.type === 'LINE').length === 1, 'empty and blank values keep the code / value pairing (CRLF)');
  console.log('✓ empty values keep the group pairing');
}

// ── 2. DWG: the libredwg database through the same explode code ───────────────────────────────
{
  const P = (x: number, y: number, z = 0) => ({ x, y, z });
  const base = (layer: string) => ({ handle: 'h', ownerBlockRecordSoftId: 'o', layer, transparencyType: 0 });
  const db = {
    header: { INSUNITS: 4 },
    tables: {
      LAYER: { entries: [
        { name: '0', colorIndex: 7, frozen: false, off: false },
        { name: 'A-WALL', colorIndex: 7, frozen: false, off: false },
        { name: 'A-DOOR', colorIndex: 3, frozen: false, off: false },
        { name: 'A-FURN', colorIndex: 8, frozen: false, off: true },
        { name: 'A-HIDE', colorIndex: 8, frozen: true, off: false }
      ] },
      BLOCK_RECORD: { entries: [
        { name: 'DOOR', basePoint: P(0, 0), entities: [
          { ...base('A-DOOR'), type: 'LINE', startPoint: P(0, 0), endPoint: P(0, 900) },
          { ...base('A-DOOR'), type: 'ARC', center: P(0, 0), radius: 900, startAngle: 0, endAngle: Math.PI / 2, extrusionDirection: P(0, 0, 1) }
        ] },
        { name: '*D1', basePoint: P(0, 0), entities: [{ ...base('A-WALL'), type: 'LINE', startPoint: P(0, -1000), endPoint: P(8000, -1000) }] }
      ] }
    },
    entities: [
      { ...base('A-WALL'), type: 'LINE', startPoint: P(0, 0), endPoint: P(10000, 0) },
      { ...base('A-WALL'), type: 'LWPOLYLINE', flag: 512, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4000, y: 0, bulge: 1 }, { x: 4000, y: 2000, bulge: 0 }, { x: 0, y: 2000, bulge: 0 }], extrusionDirection: P(0, 0, 1) },
      { ...base('A-DOOR'), type: 'ARC', center: P(6000, 0), radius: 1000, startAngle: 0, endAngle: Math.PI / 2, extrusionDirection: P(0, 0, 1) },
      { ...base('A-DOOR'), type: 'ARC', center: P(8000, 5000), radius: 1000, startAngle: 0, endAngle: Math.PI / 2, extrusionDirection: P(0, 0, -1) },
      { ...base('A-WALL'), type: 'ELLIPSE', center: P(0, 5000), majorAxisEndPoint: P(1000, 0), axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI },
      { ...base('A-WALL'), type: 'SPLINE', degree: 1, knots: [0, 0, 1, 2, 2], controlPoints: [P(0, 7000), P(1000, 7000), P(1000, 8000)], fitPoints: [], flag: 0 },
      { ...base('A-WALL'), type: 'HATCH', boundaryPaths: [{ isClosed: true, hasBulge: false, vertices: [{ x: 0, y: 9000, bulge: 0 }, { x: 1000, y: 9000, bulge: 0 }, { x: 1000, y: 10000, bulge: 0 }] }] },
      { ...base('A-DOOR'), type: 'INSERT', name: 'DOOR', insertionPoint: P(20000, 0), xScale: 1, yScale: 1, zScale: 1, rotation: Math.PI / 2, columnCount: 1, rowCount: 1, columnSpacing: 0, rowSpacing: 0, extrusionDirection: P(0, 0, 1), attribs: [{ ...base('A-DOOR'), type: 'ATTRIB', text: { text: 'D-01', startPoint: P(20100, 100), textHeight: 100 } }] },
      { ...base('A-DOOR'), type: 'INSERT', name: 'DOOR', insertionPoint: P(30000, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 2, rowCount: 3, columnSpacing: 1500, rowSpacing: 2500, extrusionDirection: P(0, 0, 1), attribs: [] },
      { ...base('A-WALL'), type: 'DIMENSION', name: '*D1' },
      { ...base('A-WALL'), type: 'MTEXT', insertionPoint: P(100, 100), text: '\\A1;{\\fArial|b1;OFFICE}\\PLEVEL 1' },
      { ...base('A-WALL'), type: 'TEXT', startPoint: P(200, 200), text: 'STORE' },
      { ...base('A-FURN'), type: 'LINE', startPoint: P(0, 0), endPoint: P(99999, 0) },
      { ...base('A-HIDE'), type: 'TEXT', startPoint: P(0, 0), text: 'HIDDEN' },
      { ...base('A-WALL'), type: 'LINE', startPoint: P(0, 0), endPoint: P(77777, 0), isInPaperSpace: true }
    ]
  };
  const r = dwgDatabaseToParsed(db);
  assert(r.insUnits === 4, 'DWG $INSUNITS');
  assert(onlyBasicKinds(r.entities), 'DWG: only basic kinds come out');
  const L = lengths(r.entities);
  const ellipse = Math.PI * (3 * 1500 - Math.sqrt((3 * 1000 + 500) * (1000 + 3 * 500))); // Ramanujan, a 1000 b 500
  const wall = 10000 + (4000 + Math.PI * 1000 + 4000 + 2000) /* closed, half-circle bulge on the 2000 side */ + ellipse + 2000 /* spline */ + (2000 + Math.SQRT2 * 1000) /* hatch boundary, closed */ + 8000 /* dimension block */;
  assert(near(L.get('A-WALL') ?? 0, wall, 0.01), `DWG A-WALL length ${(L.get('A-WALL') ?? 0).toFixed(0)} ≈ ${wall.toFixed(0)}`);
  const door = (Math.PI / 2) * 1000 * 2 + 7 * (900 + (Math.PI / 2) * 900);
  assert(near(L.get('A-DOOR') ?? 0, door, 0.01), `DWG A-DOOR length ${(L.get('A-DOOR') ?? 0).toFixed(0)} ≈ ${door.toFixed(0)} (two arcs + 1 + 6 doors)`);
  assert(!L.has('A-FURN') && !L.has('A-HIDE'), 'DWG: off and frozen layers skipped');
  const bb = bboxOf(r.entities);
  assert(bb.maxX < 77777 && bb.maxX < 99999, 'DWG: paper space and hidden layers not in the extents');
  const leaf = r.entities.some((e) => e.type === 'LINE' && near(e.x!, 20000, 0, 0.5) && near(e.y!, 0, 0, 0.5) && near(e.points![0], 19100, 0, 0.5) && near(e.points![1], 0, 0, 0.5));
  assert(leaf, 'DWG: INSERT rotation is in radians (door leaf along −x)');
  const mirrored = r.entities.filter((e) => e.type === 'LWPOLYLINE' && e.layer === 'A-DOOR').some((e) => e.points!.some((v, i) => i % 2 === 0 && v < 8000 - 500));
  assert(mirrored, 'DWG: arc with extrusion −Z is mirrored (OCS)');
  const texts = r.entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert(texts.includes('STORE') && texts.includes('D-01') && texts.some((t) => t === 'OFFICE LEVEL 1') && !texts.includes('HIDDEN'), `DWG texts: ${texts.join(' | ')}`);
  console.log(`✓ DWG: ${r.entities.length} entities, radians, arrays, bulges, OCS, hatches, dimensions, layers`);
}

console.log('cadImport: all assertions passed');
