/**
 * Acceptance tests — level drawing geometry: $INSUNITS → metres, two-point calibration, areas,
 * point-in-polygon, room overlap and DXF label lookup. Run: npx tsx <file>
 */
import {
  insUnitsToMetres,
  calibrationMetresPerUnit,
  polygonArea,
  polygonAreaM2,
  polygonBounds,
  pointInPolygon,
  polygonsOverlap,
  findLabelInside,
  cleanDxfText
} from '../fireProtection/project/levelGeometry';
import { parseDxfText } from '../dxfParser';
import { assert, rect, text } from './fireProjectFixture';

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

// 1. $INSUNITS
{
  const cases: [number | null, number, string][] = [
    [1, 0.0254, 'insunits'],
    [2, 0.3048, 'insunits'],
    [4, 0.001, 'insunits'],
    [5, 0.01, 'insunits'],
    [6, 1, 'insunits'],
    [0, 0.001, 'assumed'],
    [null, 0.001, 'assumed'],
    [99, 0.001, 'assumed']
  ];
  for (const [code, mpu, src] of cases) {
    const r = insUnitsToMetres(code);
    assert(near(r.metresPerUnit, mpu), `INSUNITS ${code} → ${mpu} m/unit, got ${r.metresPerUnit}`);
    assert(r.scaleSource === src, `INSUNITS ${code} → ${src}, got ${r.scaleSource}`);
  }
  console.log('✓ INSUNITS mapping');
}

// 2. DXF header is read by the parser
{
  const header = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC'];
  const ents = ['0', 'SECTION', '2', 'ENTITIES', '0', 'TEXT', '8', 'A', '10', '5', '20', '6', '1', 'HELLO', '0', 'ENDSEC', '0', 'EOF'];
  const withHeader = parseDxfText([...header, ...ents].join('\r\n'));
  assert(withHeader.insUnits === 4, `parsed $INSUNITS = 4, got ${withHeader.insUnits}`);
  assert(withHeader.entities.length === 1 && withHeader.entities[0].text === 'HELLO', 'entities still parsed after a HEADER section');
  const without = parseDxfText(ents.join('\n'));
  assert(without.insUnits === null, `no header → insUnits null, got ${without.insUnits}`);
  console.log('✓ DXF parser exposes $INSUNITS');
}

// 3. Calibration
{
  assert(near(calibrationMetresPerUnit({ x: 0, y: 0 }, { x: 6000, y: 0 }, 6), 0.001), '6000 units = 6 m → 0.001');
  assert(near(calibrationMetresPerUnit({ x: 0, y: 0 }, { x: 30, y: 40 }, 2.5), 0.05), '50 units = 2.5 m → 0.05');
  let threw = 0;
  try {
    calibrationMetresPerUnit({ x: 1, y: 1 }, { x: 1, y: 1 }, 3);
  } catch {
    threw++;
  }
  try {
    calibrationMetresPerUnit({ x: 0, y: 0 }, { x: 10, y: 0 }, 0);
  } catch {
    threw++;
  }
  assert(threw === 2, 'zero-length line and non-positive real length are rejected');
  console.log('✓ two-point calibration');
}

// 4. Area & bounds
{
  const r = rect(0, 0, 30000, 20000);
  assert(near(polygonArea(r), 6e8), 'rect area in drawing units²');
  assert(near(polygonAreaM2(r, 0.001), 600, 1e-6), '30 × 20 m = 600 m²');
  const reversed: number[] = [];
  for (let i = r.length - 2; i >= 0; i -= 2) reversed.push(r[i], r[i + 1]);
  assert(near(polygonArea(reversed), 6e8), 'area independent of winding');
  const lShape = [0, 0, 20, 0, 20, 10, 10, 10, 10, 20, 0, 20];
  assert(near(polygonArea(lShape), 300), 'L-shape area 300');
  const b = polygonBounds(lShape);
  assert(b.minX === 0 && b.minY === 0 && b.maxX === 20 && b.maxY === 20, 'bounds');
  console.log('✓ area & bounds');
}

// 5. Point in polygon
{
  const lShape = [0, 0, 20, 0, 20, 10, 10, 10, 10, 20, 0, 20];
  assert(pointInPolygon(5, 5, lShape), 'inside lower arm');
  assert(pointInPolygon(5, 15, lShape), 'inside upper arm');
  assert(!pointInPolygon(15, 15, lShape), 'notch is outside');
  assert(!pointInPolygon(-1, 5, lShape), 'left of shape is outside');
  console.log('✓ point in polygon');
}

// 6. Overlap (interior overlap only; shared edges / corners are fine)
{
  const a = rect(0, 0, 10, 10);
  assert(!polygonsOverlap(a, rect(10, 0, 10, 10)), 'shared edge is not an overlap');
  assert(!polygonsOverlap(a, rect(10, 10, 5, 5)), 'touching corner is not an overlap');
  assert(!polygonsOverlap(a, rect(20, 20, 5, 5)), 'disjoint');
  assert(polygonsOverlap(a, rect(5, 5, 10, 10)), 'crossing rectangles overlap');
  assert(polygonsOverlap(a, rect(2, 2, 3, 3)), 'containment overlaps');
  assert(polygonsOverlap(rect(2, 2, 3, 3), a), 'containment overlaps (reverse)');
  assert(polygonsOverlap(a, rect(0, 0, 10, 10)), 'identical polygons overlap');
  assert(polygonsOverlap(a, [-5, 4, 15, 4, 15, 6, -5, 6]), 'bar crossing straight through (no vertex inside) overlaps');
  console.log('✓ overlap detection');
}

// 7. Labels
{
  assert(cleanDxfText('\\A1;SERVER\\PROOM') === 'SERVER ROOM', `MTEXT codes stripped, got "${cleanDxfText('\\A1;SERVER\\PROOM')}"`);
  assert(cleanDxfText('{\\fArial|b1|i0;OFFICE}  ') === 'OFFICE', 'font group stripped');
  const poly = rect(0, 0, 100, 100);
  const ents = [
    { type: 'LINE' as const, x: 1, y: 1, points: [5, 5] },
    text(150, 50, 'OUTSIDE'),
    text(50, 50, 'PARKING'),
    text(60, 60, 'SECOND')
  ];
  assert(findLabelInside(poly, ents) === 'PARKING', 'first TEXT inside the polygon');
  assert(findLabelInside(rect(200, 200, 10, 10), ents) === null, 'no label → null');
  const mtext = [{ type: 'MTEXT' as const, x: 10, y: 10, text: '\\A1;SERVER\\PROOM' }];
  assert(findLabelInside(poly, mtext) === 'SERVER ROOM', 'MTEXT label cleaned');
  console.log('✓ labels');
}

console.log('\nAll fire level geometry tests passed.');
