/** Drawing engine: live dimensions and hatches, plot style file, and texts that never cover each other. */
import { inflateSync } from 'zlib';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { DEFAULT_FIRE_INPUT } from '../fireProtection/defaults';
import { DrawingBuilder, entitiesBBox } from '../fireProtection/drawing/drawingBuilder';
import { cornersOverlap } from '../fireProtection/drawing/separateTexts';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { explodeEntity } from '../fireProtection/drawing/explode';
import { CTB_NAME, monochromeCtb } from '../fireProtection/drawing/plotStyle';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { textCorners } from '../fireProtection/drawing/textBox';
import { textCollisions } from './textCollisions';
import type { DrawEntity, SheetInfo } from '../fireProtection/drawing/drawingTypes';

function assert(c: boolean, m: string): void {
  if (!c) throw new Error(`Assertion failed: ${m}`);
}
type Text = Extract<DrawEntity, { kind: 'text' }>;
const count = (dxf: string, type: string): number => dxf.split(`\r\n  0\r\n${type}\r\n`).length - 1;
const sheet: SheetInfo = { number: 'T-1', title: 'T', scale: 50, paper: 'A3', paperWidthMm: 420, paperHeightMm: 297, originX: 0, originY: 0 };

// 1. entities
{
  const b = new DrawingBuilder('t');
  b.scale = 50;
  b.dimLinear(1000, 1000, 6000, 1000, 10);
  b.scale = 20;
  b.dimLinear(1000, 3000, 1000, 4000, -8, '250'); // detail drawn 4 times larger than the sheet scale
  b.dimLinear(3000, 3000, 4000, 3000, 8, 'VARIES');
  b.hatchRect(0, 0, 1000, 200, 2);
  const d = b.build([sheet]);
  assert(d.entities.length === 4 && d.entities.filter((e) => e.kind === 'dimension').length === 3, 'dimensions stay single objects');
  const dxf = writeDxf(d);
  assert(count(dxf, 'DIMENSION') === 3 && count(dxf, 'HATCH') === 1, 'DIMENSION and HATCH written');
  for (const s of ['FP-MEP-50', 'FP-MEP-20', '*D1', '*D3', 'ANSI31', CTB_NAME]) assert(dxf.includes(`\r\n${s}\r\n`), `${s} in the DXF`);
  assert(/1070\r\n +144\r\n1040\r\n0\.25\r\n/.test(dxf), 'detail dimension carries its length factor');
  assert(!/\r\n +1\r\n250\r\n +3\r\nFP-MEP/.test(dxf) && dxf.includes('\r\nVARIES\r\n'), 'only a non-numeric text is typed over the measurement');
}

// 2. colliding dimension texts are separated
{
  const b = new DrawingBuilder('t');
  b.scale = 50;
  b.dimLinear(0, 0, 250, 0, 10);
  b.dimLinear(250, 0, 500, 0, 10);
  b.dimLinear(500, 0, 750, 0, 10);
  const boxes = b.build([sheet]).entities.flatMap(explodeEntity).filter((e): e is Text => e.kind === 'text').map(textCorners);
  assert(boxes.length === 3 && !boxes.some((a, i) => boxes.slice(i + 1).some((o) => cornersOverlap(a, o, 1))), 'chain of short dimensions is readable');
}

// 3. plot style table
{
  const f = monochromeCtb();
  const v = new DataView(f.buffer);
  assert(new TextDecoder().decode(f.slice(0, 48)).startsWith('PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec'), 'CTB header');
  const body = inflateSync(f.slice(60));
  assert(v.getUint32(52, true) === body.length && v.getUint32(56, true) === f.length - 60, 'CTB lengths');
  const t = body.toString();
  assert(t.split('color=-1040187392').length - 1 === 510 && /name="Color_8\n[\s\S]{0,260}screen=50/.test(t), 'black, grey background screened');
}

// 4. the sheet set
const result = designFireProtectionSystem(DEFAULT_FIRE_INPUT);
const hits = textCollisions(generateFireDrawings(result));
assert(hits.length === 0, `no text covers another (${hits.length}: ${hits.slice(0, 4).join('; ')})`);

// 5. long schedules continue on another sheet instead of running over the title block or out of the frame
{
  const d = generateFireDrawings({ ...result, checks: Array.from({ length: 5 }, () => result.checks).flat() });
  assert(d.sheets.some((s) => s.number === 'FP-105A'), 'continuation sheet');
  const outside = d.entities.filter((e) => {
    const b = entitiesBBox([e]);
    return !d.sheets.some((s) => b.minX >= s.originX - 1 && b.maxX <= s.originX + s.paperWidthMm * s.scale + 1 && b.minY >= s.originY - 1 && b.maxY <= s.originY + s.paperHeightMm * s.scale + 1);
  });
  assert(outside.length === 0 && textCollisions(d).length === 0, 'continuation sheets are clean');
}
console.log('✓ drawing engine');
