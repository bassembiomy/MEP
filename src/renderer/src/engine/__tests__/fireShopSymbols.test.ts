/**
 * Sub-project 8: shop-drawing symbols as AutoCAD blocks (NFPA 170 / US MEP legend), placement and connection
 * rules, OS&Y instead of butterfly valves, PRVs only as the last option, legend sheet FP-001 and AutoCAD 2000 DXF.
 * Run: npx tsx __tests__/fireShopSymbols.test.ts
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assert, buildFixture, buildTower } from './fireProjectFixture';
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { floorPipingOverlay } from '../fireProtection/floor/floorPipingOverlay';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { zoneValveAssembly } from '../fireProtection/floor/zoneAssembly';
import { riserPlanOverlay } from '../fireProtection/riser/riserPlanOverlay';
import { feedMainOverlay } from '../fireProtection/routing/feedMainOverlay';
import { systemRiserSheetData } from '../fireProtection/drawing/sheetSystemRiser';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { renderSvg } from '../fireProtection/drawing/svgRenderer';
import { entitiesBBox } from '../fireProtection/drawing/drawingBuilder';
import { SYMBOLS, symbolDef, expandInsert } from '../fireProtection/drawing/symbolLibrary';
import type { DrawEntity, Drawing, SheetInfo } from '../fireProtection/drawing/drawingTypes';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { levelModelDrawing } from '../fireProtection/export/levelModelDxf';
import {
  registerFloorFinishedHook,
  registerProjectFinishedHook,
  setFloorFinished,
  setProjectFinished,
  setPumpRoom,
  setTank
} from '../fireProtection/project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive } from '../fireProtection/project/fireProjectTypes';
import type { FloorSystemPiping } from '../fireProtection/floor/floorTypes';

registerFloorFinishedHook(floorFinishedHook);
registerProjectFinishedHook(riserProjectFinishedHook);

type Ins = Extract<DrawEntity, { kind: 'insert' }>;
type Pt = { x: number; y: number };
const HEAD_BLOCKS: Record<string, string> = {
  pendent: 'FP-SPK-PENDENT',
  upright: 'FP-SPK-UPRIGHT',
  'dry-pendent': 'FP-SPK-DRYPENDENT',
  'open-upright': 'FP-SPK-OPEN'
};

const syms = (ov: OverlayPrimitive[]): OverlayPrimitive[] => ov.filter((o) => o.kind === 'symbol');
const ofBlock = (ov: OverlayPrimitive[], block: string): OverlayPrimitive[] => syms(ov).filter((o) => o.block === block);
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
function segDist(p: Pt, a: Pt, b: Pt): { d: number; angDeg: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
  return { d: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), angDeg: (Math.atan2(dy, dx) * 180) / Math.PI };
}
const angDiff180 = (a: number, b: number): number => {
  const d = (((a - b) % 180) + 180) % 180;
  return Math.min(d, 180 - d);
};
const angDiff360 = (a: number, b: number): number => {
  const d = (((a - b) % 360) + 360) % 360;
  return Math.min(d, 360 - d);
};
/** Nearest pipe segment of a floor system, or of its zone control valve assembly path, to a point (drawing units). */
function nearestPipe(sys: FloorSystemPiping, p: Pt, path: [number, number][] = []): { d: number; angDeg: number } {
  const byId = new Map(sys.nodes.map((n) => [n.id, n]));
  let best = { d: Infinity, angDeg: 0 };
  for (let i = 0; i + 1 < path.length; i++) {
    const r = segDist(p, { x: path[i][0], y: path[i][1] }, { x: path[i + 1][0], y: path[i + 1][1] });
    if (r.d < best.d) best = r;
  }
  for (const s of sys.segments) {
    const a = byId.get(s.from)!;
    const b = byId.get(s.to)!;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) continue; // vertical drop
    const r = segDist(p, a, b);
    if (r.d < best.d) best = r;
  }
  return best;
}
/** Symbol length along its pipe, in drawing units (port span × sizeM / metresPerUnit). */
function symLenU(o: OverlayPrimitive, mpu: number): number {
  const def = symbolDef(o.block!);
  const xs = def.ports.map((q) => q.x);
  return ((Math.max(...xs) - Math.min(...xs)) * (o.sizeM ?? 0)) / mpu;
}
function insertsIn(dwg: Drawing, sh: SheetInfo): Ins[] {
  const w = sh.paperWidthMm * sh.scale;
  const h = sh.paperHeightMm * sh.scale;
  return dwg.entities.filter(
    (e): e is Ins => e.kind === 'insert' && e.x >= sh.originX && e.x <= sh.originX + w && e.y >= sh.originY && e.y <= sh.originY + h
  );
}
function textsIn(dwg: Drawing, sh: SheetInfo): string[] {
  const w = sh.paperWidthMm * sh.scale;
  const h = sh.paperHeightMm * sh.scale;
  return dwg.entities
    .filter((e) => e.kind === 'text' && e.x >= sh.originX && e.x <= sh.originX + w && e.y >= sh.originY && e.y <= sh.originY + h)
    .map((e) => (e as { text: string }).text);
}

function finishedWithPumpRoom(): { p: FireProject; ids: ReturnType<typeof buildFixture>['ids'] } {
  const { project, ids } = buildFixture();
  let p: FireProject = project;
  p = setPumpRoom(p, ids.gf, { origin: { x: 10000, y: -15000 }, angleRad: 0, lengthM: 8, widthM: 15 });
  p = setTank(p, ids.gf, { origin: { x: 0, y: -15000 }, angleRad: 0, lengthM: 9.6, widthM: 15 });
  for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
  p = setProjectFinished(p, true);
  return { p, ids };
}

// 1. Library
{
  const names = SYMBOLS.map((s) => s.name);
  assert(new Set(names).size === names.length, 'unique block names');
  assert(names.every((n) => /^FP-[A-Z0-9-]+$/.test(n)), 'block names FP-…');
  for (const s of SYMBOLS) {
    assert(s.geometry.length > 0, `${s.name}: geometry`);
    assert(s.attributes.some((a) => a.tag === 'TAG'), `${s.name}: TAG attribute`);
    assert(s.label.length > 3 && s.reference.length > 3, `${s.name}: label and reference`);
    if (s.ports.length === 2 && s.category !== 'head') {
      const [a, b] = s.ports;
      assert(Math.abs(a.y) < 1e-9 && Math.abs(b.y) < 1e-9 && Math.abs(a.x + b.x) < 1e-9 && a.x !== b.x, `${s.name}: in-line ports on the x axis, symmetric`);
    }
  }
  for (const n of [
    'FP-SPK-PENDENT', 'FP-SPK-UPRIGHT', 'FP-SPK-SIDEWALL', 'FP-SPK-CONCEALED', 'FP-SPK-DRYPENDENT', 'FP-SPK-OPEN',
    'FP-VLV-OSY', 'FP-VLV-OSY-TS', 'FP-VLV-CHK', 'FP-VLV-ALM', 'FP-VLV-PRV', 'FP-VLV-RLF', 'FP-VLV-BALL', 'FP-VLV-GLOBE',
    'FP-VLV-ANGLE', 'FP-VLV-HOSE25', 'FP-VLV-HOSE15', 'FP-VLV-ITD', 'FP-VLV-BALLDRIP',
    'FP-DEV-FS', 'FP-DEV-TS', 'FP-DEV-PS', 'FP-DEV-PG', 'FP-DEV-FM', 'FP-DEV-STR', 'FP-DEV-FLEX', 'FP-DEV-FDC-WALL', 'FP-DEV-FDC-FREE',
    'FP-DEV-FHC', 'FP-DEV-BELL', 'FP-FIT-RED-CON', 'FP-FIT-RED-ECC', 'FP-FIT-CAP', 'FP-FIT-UNION', 'FP-FIT-FLANGE',
    'FP-RISER-UP', 'FP-RISER-DN', 'FP-RISER-THRU', 'FP-PIPE-BREAK', 'FP-EQ-PUMP-ES', 'FP-EQ-PUMP-SC', 'FP-EQ-PUMP-VT',
    'FP-EQ-JOCKEY', 'FP-EQ-CTRL', 'FP-EQ-AGENT-NOZ', 'FP-EQ-AGENT-CYL', 'FP-EQ-EXT', 'FP-TAG', 'FP-LEVEL', 'FP-SECTION', 'FP-NORTH'
  ]) assert(names.includes(n), `library has ${n}`);
  assert(!SYMBOLS.some((s) => /BFV|BUTTERFLY/i.test(s.name + ' ' + s.label)), 'no butterfly valve in the library (OS&Y instead)');
  for (const s of SYMBOLS.filter((x) => x.category === 'head')) {
    for (const t of ['K', 'TEMP', 'ORIENT']) assert(s.attributes.some((a) => a.tag === t), `${s.name}: ${t} attribute`);
  }
  const ex = expandInsert({ kind: 'insert', layer: 'FP-VALV', block: 'FP-VLV-OSY', x: 1000, y: 500, rotationDeg: 90, scale: 100, attrs: { TAG: 'V1' } });
  assert(ex.length >= symbolDef('FP-VLV-OSY').geometry.length && ex.every((e) => e.kind !== 'insert'), 'expandInsert gives plain entities');
  const bb = entitiesBBox(ex);
  assert(bb.minX < 1000 && bb.maxX > 1000 && bb.minY < 500 && bb.maxY > 500, 'expanded symbol around its insertion point');
  console.log(`✓ library: ${SYMBOLS.length} blocks`);
}

const { p, ids } = finishedWithPumpRoom();
const mpuOf = (levelId: Id): number => p.levels.find((l) => l.id === levelId)!.drawing!.metresPerUnit;

// 2. Floor plan: heads and the zone control valve assembly
{
  for (const levelId of [ids.gf, ids.l1]) {
    const mpu = mpuOf(levelId);
    const ov = floorPipingOverlay(p, levelId);
    assert(!ov.some((o) => o.layer === 'FP-VALVE' && o.kind === 'circle'), 'no circle placeholders on FP-VALVE');
    assert(!ov.some((o) => o.layer === 'FP-SPKR' && o.kind === 'circle'), 'no circle placeholders for heads');
    const fp = p.levels.find((l) => l.id === levelId)!.generated.floorPiping!;
    for (const sys of fp.systems) {
      const heads = sys.nodes.filter((n) => n.kind === 'head');
      const hs = syms(ov).filter((o) => /^FP-SPK-/.test(o.block!) && heads.some((h) => dist(o.center!, h) < 1e-6));
      assert(hs.length === heads.length, `one head symbol per head (${hs.length}/${heads.length})`);
      for (const o of hs) {
        const h = heads.find((x) => dist(o.center!, x) < 1e-6)!;
        assert(HEAD_BLOCKS[o.attrs!.ORIENT] === o.block, `head block matches ORIENT (${o.block} / ${o.attrs!.ORIENT})`);
        assert(o.attrs!.K === String(h.k) && (o.attrs!.TEMP ?? '').length > 0 && /^H/.test(o.attrs!.TAG ?? ''), 'head K / TEMP / TAG');
      }
      // Trim: one symbol per item, the expected blocks, in order from the riser
      const fv = sys.nodes.find((n) => n.kind === 'fcva')!;
      const path = zoneValveAssembly(p, levelId, sys.systemId).path;
      const zcv = ofBlock(ov, 'FP-VLV-OSY-TS').filter((o) => o.attrs!.TAG === sys.trim.find((t) => t.kind === 'control-valve')!.tag);
      const fs = ofBlock(ov, 'FP-DEV-FS').filter((o) => o.attrs!.TAG === sys.trim.find((t) => t.kind === 'flow-switch')!.tag);
      const pg = ofBlock(ov, 'FP-DEV-PG').filter((o) => o.attrs!.TAG === sys.trim.find((t) => t.kind === 'pressure-gauge')!.tag);
      const td = ofBlock(ov, 'FP-VLV-ITD').filter((o) => o.attrs!.TAG === sys.trim.find((t) => t.kind === 'test-drain')!.tag);
      assert(zcv.length === 1 && fs.length === 1 && pg.length === 1 && td.length === 1, 'ZCV (OS&Y + TS), FS, PG, ITD symbols');
      assert(zcv[0].attrs!.SIZE.length > 0 && /"/.test(zcv[0].attrs!.SIZE), 'ZCV SIZE attribute in inches');
      for (const o of [zcv[0], fs[0]]) {
        const np = nearestPipe(sys, o.center!, path);
        assert(np.d <= 1, `${o.block} on the pipe (${np.d.toFixed(2)} units off)`);
        assert(angDiff180(o.rotationDeg!, np.angDeg) <= 1, `${o.block} parallel to its pipe`);
      }
      for (const o of [pg[0], td[0]]) assert(nearestPipe(sys, o.center!, path).d <= 2 / mpu, `${o.block} on a side stub next to the assembly pipe`);
      const dz = dist(zcv[0].center!, fv);
      const df = dist(fs[0].center!, fv);
      const dt = dist(td[0].center!, fv);
      assert(dz < df && df < dt, `order from the riser: ZCV, FS, ITD (${dz.toFixed(0)} < ${df.toFixed(0)} < ${dt.toFixed(0)})`);
      const sep = dist(zcv[0].center!, fs[0].center!);
      assert(sep >= (symLenU(zcv[0], mpu) + symLenU(fs[0], mpu)) / 2, 'ZCV and FS do not overlap');
      assert(syms(ov).some((o) => o.layer === 'FP-PIPE-DRAIN' || o.block === 'FP-RISER-DN'), 'ITD drain to the drain riser');
    }
    assert(!syms(ov).some((o) => o.block === 'FP-VLV-PRV'), 'no PRV on a floor that does not need one');
  }
  console.log('✓ floor plan: heads by type, OS&Y zone control valve assembly in order on the feed leg');
}

// 3. Feed main and FDC
{
  const sr = p.generated.riser!;
  const fm = sr.feedMain!;
  const mpu = mpuOf(fm.levelId);
  const ov = feedMainOverlay(p, fm.levelId);
  assert(!ov.some((o) => o.layer === 'FP-VALVE' && o.kind === 'circle'), 'feed main: no circle placeholders');
  const fdc = ofBlock(ov, 'FP-DEV-FDC-WALL');
  assert(fdc.length === 1 && dist(fdc[0].center!, fm.fdc) <= 1 && fdc[0].attrs!.TAG === 'FDC', 'FDC block at the FDC point');
  const line = fm.segments.find((s) => s.role === 'fdc')!.points;
  const pts: Pt[] = [];
  for (let i = 0; i + 1 < line.length; i += 2) pts.push({ x: line[i], y: line[i + 1] });
  const along = (q: Pt): number => {
    let acc = 0;
    let best = { d: Infinity, s: 0 };
    for (let i = 0; i + 1 < pts.length; i++) {
      const r = segDist(q, pts[i], pts[i + 1]);
      const L = dist(pts[i], pts[i + 1]);
      if (r.d < best.d) best = { d: r.d, s: acc + Math.min(L, dist(pts[i], q)) };
      acc += L;
    }
    return best.d <= 1 ? best.s : NaN;
  };
  const bd = ofBlock(ov, 'FP-VLV-BALLDRIP');
  const cv = ofBlock(ov, 'FP-VLV-CHK');
  assert(bd.length === 1 && cv.length === 1, 'one ball drip and one check valve on the FDC line');
  const sBd = along(bd[0].center!);
  const sCv = along(cv[0].center!);
  assert(!isNaN(sBd) && !isNaN(sCv) && sBd < sCv, 'from the FDC: ball drip, then check valve');
  const segIdx = pts.findIndex((q, i) => i + 1 < pts.length && segDist(cv[0].center!, q, pts[i + 1]).d <= 1);
  const flowDeg = (Math.atan2(pts[segIdx + 1].y - pts[segIdx].y, pts[segIdx + 1].x - pts[segIdx].x) * 180) / Math.PI;
  assert(angDiff360(cv[0].rotationDeg!, flowDeg) <= 1, 'check valve arrow points to the system');
  const valveBlocks = /^FP-VLV-(OSY|OSY-TS|BALL|GLOBE|ANGLE)$/;
  assert(!syms(ov).some((o) => valveBlocks.test(o.block!) && !isNaN(along(o.center!)) && along(o.center!) < sCv), 'no shutoff valve between the FDC and the check valve');
  const iso = fm.valves.filter((v) => v.kind === 'riser-isolation');
  const osy = ofBlock(ov, 'FP-VLV-OSY');
  assert(iso.every((v) => osy.some((o) => dist(o.center!, v) <= 1)), 'OS&Y riser isolation valve at each standpipe base');
  assert(cv[0].sizeM !== undefined && symLenU(cv[0], mpu) > 0, 'symbols carry their plotted size');
  // Room for the hookup on a shop drawing: FDC through the wall, ball drip, check valve, then the tie-in
  let fdcLen = 0;
  for (let i = 0; i + 1 < pts.length; i++) fdcLen += dist(pts[i], pts[i + 1]);
  assert(fm.fdc.manual || fdcLen * mpu >= 2.5, `automatic FDC line at least 2.5 m long (${(fdcLen * mpu).toFixed(2)} m)`);
  assert(dist(bd[0].center!, cv[0].center!) >= (symLenU(bd[0], mpu) + symLenU(cv[0], mpu)) / 2 + 0.3 / mpu, 'ball drip and check valve clear of each other');
  assert(dist(fdc[0].center!, bd[0].center!) >= 0.5 / mpu, 'ball drip clear of the FDC');
  console.log('✓ feed main: FDC, ball drip, check valve to the system, OS&Y at each riser');
}

// 4. PRVs only as the last option
{
  // Booster-zoned tower: no PRV anywhere
  let t6 = buildTower(6, 4).project;
  t6 = setProjectFinished(t6, true);
  assert(t6.generated.riser!.strategy === 'zoned', `tower 6 is zoned (${t6.generated.riser!.strategy})`);
  for (const l of t6.levels) {
    const ov = [...floorPipingOverlay(t6, l.id), ...riserPlanOverlay(t6, l.id)];
    assert(!syms(ov).some((o) => o.block === 'FP-VLV-PRV'), `no PRV symbol on ${l.name} of a booster-zoned riser`);
  }
  const d6 = generateFireDrawings(designFireProtectionSystem(treeToFireInput(t6)), { systemRiser: systemRiserSheetData(t6) });
  assert(!d6.entities.some((e) => e.kind === 'insert' && e.block === 'FP-VLV-PRV'), 'no PRV in the booster-zoned sheet set');

  // Thirty storeys: PRVs at the floors named in step 3 only, assembly ZCV, gauge, PRV, gauge + relief to drain
  let t30 = buildTower(30, 4).project;
  t30 = setProjectFinished(t30, true);
  const sr = t30.generated.riser!;
  assert(sr.strategy === 'prv' && sr.steps[2].outcome === 'solved', 'tower 30 reaches step 3');
  const prvFloors = sr.floorValves.filter((f) => f.prv);
  assert(prvFloors.length > 0, 'some floor valves need a PRV');
  for (const l of t30.levels) {
    const ov = [...floorPipingOverlay(t30, l.id), ...riserPlanOverlay(t30, l.id)];
    const hasPrv = prvFloors.some((f) => f.levelId === l.id);
    const prv = ofBlock(ov, 'FP-VLV-PRV');
    assert(hasPrv ? prv.length >= 1 : prv.length === 0, `${l.name}: PRV symbol only where step 3 put one`);
    if (!hasPrv || l.typicalOf) continue;
    assert(sr.steps[2].detail.includes(l.name), `${l.name} is named in step 3`);
    const fv = l.generated.floorPiping!.systems[0].nodes.find((n) => n.kind === 'fcva')!;
    const zcv = ofBlock(ov, 'FP-VLV-OSY-TS')[0];
    const gauges = ofBlock(ov, 'FP-DEV-PG').map((o) => dist(o.center!, fv)).sort((a, b) => a - b);
    const dPrv = dist(prv[0].center!, fv);
    const dZcv = dist(zcv.center!, fv);
    assert(gauges.length >= 3 && dZcv < dPrv, 'ZCV first, then the PRV (indicating valve on the PRV inlet, NFPA 13 §16.11)');
    assert(gauges.some((g) => g > dZcv && g < dPrv), 'gauge between the ZCV and the PRV (inlet side)');
    assert(gauges.some((g) => g > dPrv), 'gauge on the outlet side of the PRV');
    assert(ofBlock(ov, 'FP-VLV-RLF').length >= 1, 'relief valve on the PRV floor');
  }
  console.log(`✓ PRVs only as the last option (${prvFloors.length} floor PRVs on the 30-storey tower, none on the zoned tower)`);
}

// 5. Sheets: no butterfly, FP-201 symbols, FP-001 legend
const res = designFireProtectionSystem(treeToFireInput(p));
const dwg = generateFireDrawings(res, { systemRiser: systemRiserSheetData(p) });
{
  assert(!res.room.valves.some((v) => (v.kind as string) === 'butterfly'), 'pump room: OS&Y instead of butterfly valves');
  const allText = dwg.entities.filter((e) => e.kind === 'text').map((e) => (e as { text: string }).text).join('\n');
  assert(!/BUTTERFLY/i.test(allText), 'no butterfly valve named on any sheet');
  assert(dwg.entities.some((e) => e.kind === 'insert'), 'the sheet set uses block inserts');
  const used = new Set(dwg.entities.filter((e): e is Ins => e.kind === 'insert').map((e) => e.block));
  assert([...used].every((n) => dwg.blocks!.some((b) => b.name === n)), 'Drawing.blocks defines every used block');

  const s201 = dwg.sheets.find((s) => s.number === 'FP-201')!;
  const i201 = insertsIn(dwg, s201);
  const floors = p.generated.riser!.floorValves;
  const count = (b: string): number => i201.filter((e) => e.block === b).length;
  assert(count('FP-VLV-OSY-TS') >= floors.length && count('FP-DEV-FS') >= floors.length && count('FP-VLV-ITD') >= floors.length, 'FP-201: a zone control valve assembly per floor');
  const outlets = p.generated.riser!.standpipes.reduce((a, s) => a + s.levelIds.length, 0);
  assert(count('FP-VLV-HOSE25') >= outlets - 1, `FP-201: hose valves (${count('FP-VLV-HOSE25')} / ${outlets})`);
  assert(count('FP-DEV-FDC-WALL') >= 1 && count('FP-VLV-CHK') >= 1 && count('FP-VLV-BALLDRIP') >= 1 && count('FP-VLV-OSY') >= 1, 'FP-201: FDC, check, ball drip, riser isolation');

  assert(dwg.sheets[0].number === 'FP-001' && /LEGEND/i.test(dwg.sheets[0].title), 'FP-001 legend is the first sheet');
  const legendBlocks = new Set(insertsIn(dwg, dwg.sheets[0]).map((e) => e.block));
  const elsewhere = new Set(dwg.entities.filter((e): e is Ins => e.kind === 'insert' && !insertsIn(dwg, dwg.sheets[0]).includes(e)).map((e) => e.block));
  const missing = [...elsewhere].filter((b) => !legendBlocks.has(b) && symbolDef(b).category !== 'annotation');
  assert(missing.length === 0, `legend shows every symbol used: missing ${missing.join(', ')}`);
  const lt = textsIn(dwg, dwg.sheets[0]).join(' ');
  for (const a of ['ZCV', 'ITD', 'FDC', 'OS&Y']) assert(lt.includes(a), `FP-001 abbreviations: ${a}`);
  console.log(`✓ sheets: ${used.size} blocks used, FP-201 symbol riser, FP-001 legend`);
}

// 6. SVG preview expands inserts
{
  const svg = renderSvg(dwg);
  assert(svg.length > 1000, 'SVG rendered');
  const one = dwg.entities.find((e): e is Ins => e.kind === 'insert')!;
  const bb = entitiesBBox([one]);
  assert(bb.maxX > bb.minX && bb.maxY > bb.minY, 'bounding box includes the symbol extent');
  console.log('✓ SVG preview and bounding boxes expand the blocks');
}

// 7. AutoCAD 2000 DXF, read back with ezdxf
{
  const dir = mkdtempSync(join(tmpdir(), 'fpdxf-'));
  const check = `
import sys, json, ezdxf
doc = ezdxf.readfile(sys.argv[1])
aud = doc.audit()
msp = doc.modelspace()
ins = msp.query('INSERT')
out = {
  'ver': doc.dxfversion,
  'errors': len(aud.errors),
  'inserts': len(ins),
  'attribs': sum(len(i.attribs) for i in ins),
  'layouts': [l.name for l in doc.layouts],
  'lw': doc.layers.get('FP-PIPE-MAIN').dxf.lineweight if 'FP-PIPE-MAIN' in doc.layers else None,
  'blocks': [b.name for b in doc.blocks if not b.name.startswith('*')],
  'vports': sum(len(doc.layouts.get(n).query('VIEWPORT')) for n in doc.layouts.names() if n != 'Model'),
}
print(json.dumps(out))
`;
  writeFileSync(join(dir, 'check.py'), check);
  const run = (d: Drawing, name: string): Record<string, unknown> => {
    const txt = writeDxf(d);
    assert(txt.includes('AC1015'), `${name}: AC1015 header`);
    writeFileSync(join(dir, name), txt, 'latin1');
    return JSON.parse(execFileSync('python3', ['-I', join(dir, 'check.py'), join(dir, name)]).toString());
  };
  const r = run(dwg, 'sheets.dxf');
  const inserts = dwg.entities.filter((e): e is Ins => e.kind === 'insert');
  const attribs = inserts.reduce((a, e) => a + symbolDef(e.block).attributes.length, 0);
  assert(r.ver === 'AC1015' && r.errors === 0, `ezdxf reads it with a clean audit (${r.errors} errors)`);
  assert(r.inserts === inserts.length && r.attribs === attribs, `INSERT ${r.inserts}/${inserts.length}, ATTRIB ${r.attribs}/${attribs}`);
  const layouts = r.layouts as string[];
  assert(dwg.sheets.every((s) => layouts.includes(s.number)) && layouts.length === dwg.sheets.length + 1, 'one layout per sheet plus Model');
  assert((r.vports as number) >= dwg.sheets.length, 'a viewport on every sheet layout');
  assert(r.lw === 70, `FP-PIPE-MAIN lineweight 0.70 mm (${r.lw})`);
  assert(new Set(inserts.map((e) => e.block)).size === (r.blocks as string[]).filter((b) => /^FP-/.test(b)).length, 'one block definition per used symbol');

  const lvl = levelModelDrawing(p, ids.l1, { background: false, fireResult: res });
  assert(lvl.entities.some((e) => e.kind === 'insert' && /^FP-SPK-/.test(e.block)), 'level model DXF has head blocks');
  const r2 = run(lvl, 'level.dxf');
  assert(r2.errors === 0 && (r2.inserts as number) > 0, 'level model DXF reads back clean');
  console.log(`✓ DXF AC1015: ${r.inserts} inserts, ${r.attribs} attributes, ${layouts.length - 1} layouts, clean audit`);
}

console.log('fireShopSymbols: all assertions passed');
