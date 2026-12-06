/**
 * Acceptance tests — sub-project 3, Section 1: NFPA 13 head layout per room and live checks.
 * Run: npx tsx <file>
 */
import { DEFAULT_FIRE_INPUT } from '../fireProtection/fireProtectionEngine';
import { roomFrame, headRulesFor, layoutRoomHeads, checkRoomHeads, headCoveragesM2 } from '../fireProtection/floor/sprinklerLayout';
import type { HeadViolationCode, SprinklerHead } from '../fireProtection/floor/floorTypes';
import type { Room } from '../fireProtection/project/fireProjectTypes';
import type { HazardClass } from '../fireProtection/fpTypes';
import { assert, rect } from './fireProjectFixture';

const MPU = 0.001; // drawing in millimetres
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

function room(polygon: number[], hazard: HazardClass = 'light', roomTypeId = 'office'): Room {
  return {
    id: 'R1',
    name: 'Room',
    polygon,
    roomTypeId,
    hazard,
    hazardOverridden: false,
    protection: 'sprinkler',
    protectionOverridden: false,
    ceilingHeightM: 3,
    ceilingOverridden: false,
    systemId: 'S1',
    sprinklers: []
  };
}
const codes = (v: { code: HeadViolationCode }[]) => new Set(v.map((x) => x.code));
const sortXY = (h: SprinklerHead[]) => [...h].sort((a, b) => a.y - b.y || a.x - b.x);

// 1. Rules per hazard, system type and overrides
{
  const lh = headRulesFor(room(rect(0, 0, 10000, 8000)), 'wet', DEFAULT_FIRE_INPUT);
  assert(near(lh.maxCoverageM2, 225 * 0.09290304, 1e-6) && near(lh.maxSpacingM, 15 * 0.3048, 1e-6), 'light: 225 ft², 15 ft');
  assert(near(lh.minWallM, 0.102, 1e-9) && near(lh.minSeparationM, 1.83, 1e-9), '4 in / 6 ft');
  assert(lh.k === 5.6 && lh.orientation === 'pendent' && lh.tempRating === 'ordinary', 'wet light defaults: K5.6 pendent ordinary');
  assert(lh.densityGpmFt2 === 0.1 && lh.designAreaFt2 === 1500, 'light density/area');
  const oh = headRulesFor(room(rect(0, 0, 10000, 8000), 'ordinary-2'), 'wet', DEFAULT_FIRE_INPUT);
  assert(near(oh.maxCoverageM2, 130 * 0.09290304, 1e-6) && oh.densityGpmFt2 === 0.2, 'ordinary 2: 130 ft², 0.2');
  const eh = headRulesFor(room(rect(0, 0, 10000, 8000), 'extra-1'), 'wet', DEFAULT_FIRE_INPUT);
  assert(near(eh.maxSpacingM, 12 * 0.3048, 1e-6) && eh.k === 8.0, 'extra: 12 ft, K8.0');
  assert(headRulesFor(room(rect(0, 0, 10000, 8000)), 'dry', DEFAULT_FIRE_INPUT).orientation === 'upright', 'dry → upright');
  assert(headRulesFor(room(rect(0, 0, 10000, 8000)), 'deluge', DEFAULT_FIRE_INPUT).orientation === 'open-upright', 'deluge → open upright');
  assert(headRulesFor(room(rect(0, 0, 10000, 8000), 'ordinary-1', 'mechanical'), 'wet', DEFAULT_FIRE_INPUT).tempRating === 'intermediate', 'mechanical → intermediate');
  const r = room(rect(0, 0, 10000, 8000));
  r.headOverrides = { coverageFt2: 100, k: 8.0 };
  const o = headRulesFor(r, 'wet', DEFAULT_FIRE_INPUT);
  assert(near(o.maxCoverageM2, 100 * 0.09290304, 1e-6) && o.k === 8.0, 'override lowers coverage, sets K');
  r.headOverrides = { coverageFt2: 300, spacingFt: 20 };
  const c = headRulesFor(r, 'wet', DEFAULT_FIRE_INPUT);
  assert(near(c.maxCoverageM2, 225 * 0.09290304, 1e-6) && near(c.maxSpacingM, 4.572, 1e-6), 'override never above the NFPA maximum');
  console.log('✓ rules');
}

const LH = headRulesFor(room(rect(0, 0, 10000, 8000)), 'wet', DEFAULT_FIRE_INPUT);
const OH = headRulesFor(room(rect(0, 0, 10000, 8000), 'ordinary-1'), 'wet', DEFAULT_FIRE_INPUT);

// 2. 10 × 8 m light hazard → 3 × 2 grid centred (wall distance S/2)
const R10 = room(rect(0, 0, 10000, 8000));
const grid = layoutRoomHeads(R10, MPU, LH);
{
  assert(grid.length === 6, `6 heads, got ${grid.length}`);
  const s = sortXY(grid);
  const expect = [
    [1666.67, 2000], [5000, 2000], [8333.33, 2000],
    [1666.67, 6000], [5000, 6000], [8333.33, 6000]
  ];
  s.forEach((h, i) => assert(near(h.x, expect[i][0], 1) && near(h.y, expect[i][1], 1), `head ${i} at ${expect[i]}, got ${h.x},${h.y}`));
  assert(grid.every((h) => !h.manual) && new Set(grid.map((h) => h.id)).size === 6, 'auto heads, unique ids');
  assert(checkRoomHeads(R10, grid, MPU, LH).length === 0, 'clean grid has no violations');
  const cov = headCoveragesM2(R10, grid, MPU);
  assert(grid.every((h) => near(cov[h.id], 80 / 6, 0.01)), 'each head covers S × L = 3.33 × 4.0 = 13.33 m²');
  console.log('✓ 10 × 8 m light hazard → 6 heads');
}

// 3. Same room, ordinary hazard → 4 × 2 = 8 heads (3 × 2 fails on coverage 13.3 > 12.08 m²)
{
  const h = sortXY(layoutRoomHeads(room(rect(0, 0, 10000, 8000), 'ordinary-1'), MPU, OH));
  assert(h.length === 8, `8 heads, got ${h.length}`);
  assert(near(h[0].x, 1250, 1) && near(h[1].x, 3750, 1) && near(h[0].y, 2000, 1) && near(h[4].y, 6000, 1), 'Sx 2.5, Sy 4.0, centred');
  console.log('✓ ordinary hazard → 8 heads');
}

// 4. Rotated room: heads follow the room axis
{
  const a = Math.PI / 6;
  const rot = (x: number, y: number) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const poly = [[0, 0], [10000, 0], [10000, 8000], [0, 8000]].flatMap(([x, y]) => rot(x, y));
  const rr = room(poly);
  const f = roomFrame(poly, MPU);
  assert(near(f.angleRad, a, 1e-6) && near(f.lengthU, 10, 1e-6) && near(f.lengthV, 8, 1e-6), 'frame along the longest edge');
  const h = layoutRoomHeads(rr, MPU, LH);
  assert(h.length === 6, 'still 6 heads');
  const local = h.map((p) => [p.x * Math.cos(-a) - p.y * Math.sin(-a), p.x * Math.sin(-a) + p.y * Math.cos(-a)]);
  local.sort((p, q) => Math.round(p[1]) - Math.round(q[1]) || p[0] - q[0]);
  assert(near(local[0][0], 1666.67, 1) && near(local[0][1], 2000, 1) && near(local[5][0], 8333.33, 1) && near(local[5][1], 6000, 1), 'grid in the room frame');
  assert(checkRoomHeads(rr, h, MPU, LH).length === 0, 'no violations');
  console.log('✓ rotated room');
}

// 5. L-shaped room: the clipped grid leaves a gap that gap fill closes
{
  const L = room([0, 0, 10000, 0, 10000, 5000, 7000, 5000, 7000, 8000, 0, 8000]);
  const h = layoutRoomHeads(L, MPU, LH);
  assert(h.length === 6, `5 grid heads + 1 gap fill, got ${h.length}`);
  assert(h.some((p) => near(p.x, 8750, 30) && near(p.y, 4750, 30)), 'gap-fill head at the centroid of the unreached strip (8.75, 4.75)');
  assert(!h.some((p) => p.x > 7000 && p.y > 5000), 'no head in the notch');
  const v = checkRoomHeads(L, h, MPU, LH);
  assert(v.length === 0, `no violations after gap fill: ${v.map((x) => x.code).join(',')}`);
  console.log('✓ L-shaped room gap fill');
}

// 6. Each violation code from a crafted edit of the clean 10 × 8 grid
{
  const s = sortXY(grid); // [A(1.67,2) B(5,2) C(8.33,2) D(1.67,6) E(5,6) F(8.33,6)]
  const edit = (f: (h: SprinklerHead[]) => SprinklerHead[]) => codes(checkRoomHeads(R10, f(s.map((h) => ({ ...h }))), MPU, LH));
  const mv = (i: number, x: number, y: number) => (h: SprinklerHead[]) => h.map((p, j) => (j === i ? { ...p, x, y, manual: true } : p));
  const add = (x: number, y: number) => (h: SprinklerHead[]) => [...h, { id: 'X', x, y, manual: true }];

  assert(edit(mv(0, 50, 2000)).has('WALL_MIN'), 'head 50 mm from a wall → WALL_MIN');
  assert(edit(add(5000, 3000)).has('HEAD_MIN_SEPARATION'), 'head 1.0 m from another → HEAD_MIN_SEPARATION');
  assert(edit(add(12000, 2000)).has('HEAD_OUTSIDE_ROOM'), 'head outside the polygon → HEAD_OUTSIDE_ROOM');
  const noE = edit((h) => h.filter((_, j) => j !== 4));
  assert(noE.has('SPACING_MAX'), 'removing the middle head leaves interior points unreached → SPACING_MAX');
  const wallOnly = edit(mv(2, 7200, 2000));
  assert(wallOnly.has('WALL_MAX') && !wallOnly.has('SPACING_MAX'), `head moved 2.8 m from the east wall → WALL_MAX only (${[...wallOnly]})`);
  assert(codes(checkRoomHeads(R10, s, MPU, OH)).has('COVERAGE_MAX'), '13.3 m² per head under ordinary rules → COVERAGE_MAX');
  assert(edit((h) => [h[0]]).has('UNCOVERED_AREA'), 'one head for 80 m² → UNCOVERED_AREA');
  const v = checkRoomHeads(R10, s.map((h, j) => (j === 0 ? { ...h, x: 50 } : h)), MPU, LH).find((x) => x.code === 'WALL_MIN')!;
  assert(v.roomId === 'R1' && v.headIds.includes(s[0].id) && /NFPA 13/.test(v.reference) && v.detail.length > 10, 'violation names room, head, clause');
  console.log('✓ violation codes');
}

console.log('\nAll sprinkler layout tests passed.');
