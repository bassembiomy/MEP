/** Acceptance tests — sprinkler plan background, grid, head spacing dimensions, room tags and sprinkler schedule. */
import type { DxfEntity } from '../../store/projectStore';
import type { Drawing, DrawEntity } from '../fireProtection/drawing/drawingTypes';
import { archBackground } from '../fireProtection/drawing/archBackground';
import { dimensionText } from '../fireProtection/drawing/explode';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { type SprinklerPlanData, sprinklerPlanData } from '../fireProtection/drawing/sheetSprinklerPlan';
import { systemRiserSheetData } from '../fireProtection/drawing/sheetSystemRiser';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { roomSpacing } from '../fireProtection/floor/headSpacing';
import * as M from '../fireProtection/project/fireProjectModel';
import type { LevelDrawing } from '../fireProtection/project/fireProjectTypes';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { assert, rect } from './fireProjectFixture';
import { textCollisions } from './textCollisions';

M.registerFloorFinishedHook(floorFinishedHook);
M.registerProjectFinishedHook(riserProjectFinishedHook);

const near = (a: number, b: number, t = 1): boolean => Math.abs(a - b) <= t;
const close = (q: number[]): number[] => [...q, q[0], q[1]];
const wall = (q: number[]): DxfEntity => ({ type: 'LWPOLYLINE', points: close(q), layer: 'A-WALL' });

/** 24 x 14 m plan on a 6 x 7 m grid, a second plan 40 m to the right, a hidden layer, a diagonal grid line. */
function plan(): DxfEntity[] {
  const e: DxfEntity[] = [wall(rect(0, 0, 24000, 14000)), wall(rect(200, 200, 17600, 13600)), wall(rect(18000, 200, 5800, 13600)), wall(rect(64000, 0, 24000, 14000))];
  for (let i = 0; i < 5; i++) {
    const x = i * 6000;
    e.push({ type: 'LINE', x, y: -2000, points: [x, 16000], layer: 'S-GRID' }, { type: 'CIRCLE', x, y: 16500, radius: 500, layer: 'S-GRID' }, { type: 'TEXT', x: x - 100, y: 16400, text: String(i + 1), layer: 'S-GRID' });
  }
  for (let i = 0; i < 3; i++) {
    const y = i * 7000;
    e.push({ type: 'LINE', x: -2000, y, points: [26000, y], layer: 'S-GRID' }, { type: 'CIRCLE', x: -2500, y, radius: 500, layer: 'S-GRID' }, { type: 'TEXT', x: -2600, y: y - 100, text: 'ABC'[i], layer: 'S-GRID' });
  }
  e.push({ type: 'LINE', x: 5000, y: 200, points: [5000, 1100], layer: 'A-DOOR' }, { type: 'LINE', x: 70000, y: 200, points: [70000, 1100], layer: 'A-DOOR' }, { type: 'LINE', x: 1000, y: 1000, points: [2000, 2000], layer: 'X-HIDDEN' });
  return e;
}
const layersOf = (e: DxfEntity[]): LevelDrawing['layers'] => [...new Set(e.map((q) => q.layer!))].map((name) => ({ name, visible: name !== 'X-HIDDEN', count: 1 }));
const drawing = (e: DxfEntity[], metresPerUnit = 0.001): LevelDrawing => ({ fileName: 'a.dxf', sourceFormat: 'dxf', entities: e, layers: layersOf(e), insUnits: 4, metresPerUnit, scaleSource: 'insunits' });

// 1. Background and grid
{
  const a = archBackground(drawing(plan()), [rect(200, 200, 17600, 13600)]);
  assert(a.axesX.map((q) => `${q.label}:${q.at}`).join() === '1:0,2:6000,3:12000,4:18000,5:24000', `vertical axes (${JSON.stringify(a.axesX)})`);
  assert(a.axesY.map((q) => `${q.label}:${q.at}`).join() === 'A:0,B:7000,C:14000', 'horizontal axes');
  assert(a.area.x0 === 0 && a.area.x1 === 24000 && a.area.y1 === 14000, `the other plan of the file is left out (${JSON.stringify(a.area)})`);
  assert(a.walls.length === 3 && a.other.length === 1, `walls ${a.walls.length}, other ${a.other.length}: hidden layer and other plan not drawn`);
  const none = archBackground(drawing(plan().filter((e) => e.layer !== 'S-GRID')), [rect(200, 200, 17600, 13600)]);
  assert(none.axesX.length === 0 && none.axesY.length === 0, 'no grid is invented');
  // bubbles alone are enough: the layer name does not matter
  const odd = plan().map((e) => (e.layer === 'S-GRID' ? { ...e, layer: '0' } : e));
  assert(archBackground(drawing(odd), [rect(200, 200, 17600, 13600)]).axesX.length === 5, 'grid found by its bubbles');
  // metres instead of millimetres
  const m = plan().map((e) => ({ ...e, x: e.x === undefined ? undefined : e.x / 1000, y: e.y === undefined ? undefined : e.y / 1000, radius: e.radius && e.radius / 1000, points: e.points?.map((v) => v / 1000) }));
  assert(archBackground(drawing(m as DxfEntity[], 1), [rect(0.2, 0.2, 17.6, 13.6)]).axesX.length === 5, 'grid in a drawing in metres');
  console.log('✓ background and grid');
}

// 2. Head spacing
{
  const heads = [[2000, 1500], [6000, 1500], [2000, 4500], [6000, 4500]].map(([x, y], i) => ({ id: `h${i}`, x, y, manual: false }));
  const r = roomSpacing(rect(0, 0, 8000, 6000), heads, 0.001);
  assert(r.along.length === 1 && r.across.length === 1, 'equal lines are listed once');
  assert(r.along[0].alternatives.length === 1 && near(r.s, 4, 1e-6) && near(r.l, 3, 1e-6), `S x L (${r.s} x ${r.l})`);
  // one head: S is twice the distance to the farther wall
  const one = roomSpacing(rect(0, 0, 3000, 2000), [{ id: 'a', x: 1000, y: 1000, manual: false }], 0.001);
  assert(near(one.s, 4, 1e-6) && near(one.l, 2, 1e-6), 'one head: twice the wall distance');
  // same room turned by 30 degrees
  const t = Math.PI / 6;
  const turn = (x: number, y: number): [number, number] => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
  const q = rect(0, 0, 8000, 6000);
  const tq = [0, 2, 4, 6].flatMap((i) => turn(q[i], q[i + 1]));
  const th = heads.map((h) => ({ ...h, x: turn(h.x, h.y)[0], y: turn(h.x, h.y)[1] }));
  const tr = roomSpacing(tq, th, 0.001);
  assert(near(tr.s, 4, 1e-6) && near(tr.l, 3, 1e-6) && tr.along.length === 1, 'turned room gives the same spacing');
  console.log('✓ head spacing');
}

// 3. Sheets
function project(entities: DxfEntity[]): { data: SprinklerPlanData[]; d: Drawing } {
  let p = M.createFireProject({ name: 'Plan', number: 'P-1', designer: 'QA' });
  const add = (name: string, elevationM: number): string => {
    const r = M.addLevel(p, { name, elevationM, floorToFloorM: 4, isRoof: false });
    p = r.project;
    return r.id;
  };
  const gf = add('Ground Floor', 0);
  const l1 = add('Level 1', 4);
  p = M.setDrawing(p, gf, { fileName: 'a.dxf', sourceFormat: 'dxf', entities, layers: layersOf(entities), insUnits: 4 });
  p = M.addRoom(p, gf, { polygon: rect(200, 200, 17600, 13600), name: 'Open Office', roomTypeId: 'office' }).project;
  p = M.addStairArea(p, gf, { polygon: rect(18000, 200, 5800, 13600), tag: 'ST-1', servesRoof: true }).project;
  p = M.addSystem(p, gf, { kind: 'sprinkler', systemType: 'wet' }).project;
  p = M.addSystem(p, gf, { kind: 'standpipe' }).project;
  p = M.makeTypical(p, gf, [l1]);
  p = M.setFloorFinished(p, gf, true);
  p = M.setProjectFinished(p, true);
  const data = sprinklerPlanData(p);
  return { data, d: generateFireDrawings(designFireProtectionSystem(treeToFireInput(p)), { sprinklerPlans: data, systemRiser: systemRiserSheetData(p) }, '2027-01-15') };
}
const on = (d: Drawing, no: string): DrawEntity[] => {
  const s = d.sheets.find((q) => q.number === no)!;
  const x1 = s.originX + s.paperWidthMm * s.scale;
  const x = (e: DrawEntity): number => ('x' in e ? e.x : 'x1' in e ? e.x1 : 'cx' in e ? e.cx : 'points' in e && e.points.length ? e.points[0][0] : -Infinity);
  return d.entities.filter((e) => x(e) >= s.originX && x(e) <= x1);
};
{
  const { data, d } = project(plan());
  const e = on(d, 'FP-111');
  const texts = e.flatMap((q) => (q.kind === 'text' ? [q.text] : []));
  const dims = e.flatMap((q) => (q.kind === 'dimension' ? [dimensionText(q)] : []));
  const bubbles = e.filter((q) => q.kind === 'circle' && q.layer === 'A-GRID-IDEN').length;
  assert(bubbles === 8, `8 grid bubbles (${bubbles})`);
  assert(dims.filter((t) => t === '6000').length >= 4 && dims.includes('24000') && dims.includes('7000'), `grid distances (${dims.join()})`);
  // every head line pattern is dimensioned with true distances
  const heads = data[0].spacing[0];
  for (const ch of [...heads.along, ...heads.across]) {
    for (let i = 1; i < ch.points.length; i++) {
      const v = Math.round(Math.hypot(ch.points[i][0] - ch.points[i - 1][0], ch.points[i][1] - ch.points[i - 1][1]));
      assert(dims.some((t) => near(Number(t), v)), `distance ${v} is on the plan`);
    }
  }
  const chain = heads.along[0].points;
  assert(near(chain[chain.length - 1][0] - chain[0][0], 17600), 'the chain runs from wall to wall');
  assert(texts.includes('OPEN OFFICE') && texts.includes('STAIR ST-1'), 'room and stair tags');
  assert(texts.some((t) => /TYPICAL FOR LEVEL 1/.test(t)), 'typical floors are named');
  assert(texts.includes('ZONE CONTROL VALVE ASSEMBLY') && texts.some((t) => /FP-202/.test(t)), 'valve assembly callout');
  assert(texts.includes('2027-01-15'), 'date of issue in the title block');
  const row = data[0].schedule[0];
  assert(row.ok && row.s <= row.maxSpacing + 1e-6 && row.l <= row.maxSpacing + 1e-6 && row.area <= row.maxArea + 1e-6, 'schedule row within NFPA 13');
  const sch = on(d, 'FP-203').flatMap((q) => (q.kind === 'text' ? [q.text] : []));
  assert(sch.includes('OPEN OFFICE') && sch.includes(String(2 * row.heads)), 'schedule counts both floors');
  const hits = textCollisions(d);
  assert(hits.length === 0, `no text over text (${hits.slice(0, 3).join('; ')})`);
  assert(/\$LTSCALE\r?\n\s*40\r?\n0\.5\r?\n/.test(writeDxf(d)) && /\$PSLTSCALE\r?\n\s*70\r?\n\s*1\r?\n/.test(writeDxf(d)), 'line patterns are scaled on paper');
  const bare = on(project(plan().filter((q) => q.layer !== 'S-GRID')).d, 'FP-111').flatMap((q) => (q.kind === 'text' ? [q.text] : [])).join(' ');
  assert(/no grid that could be read/i.test(bare), 'a missing grid is stated on the sheet');
  console.log('✓ sheets');
}
console.log('ALL PASS');
