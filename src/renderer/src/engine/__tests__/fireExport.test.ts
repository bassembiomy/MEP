/**
 * Acceptance tests — sub-project 6: per-level model DXF, IFC4 model and the export package.
 * Spec: docs/superpowers/specs/2026-12-05-fire-cad-bim-export-design.md
 * Run: npx tsx <file>
 */
import { floorFinishedHook } from '../fireProtection/floor/floorPiping';
import { agentFloorFinishedHook } from '../fireProtection/agent/agentDesign';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import {
  registerFloorFinishedHook,
  registerProjectFinishedHook,
  setFloorFinished,
  setProjectFinished,
  setPumpRoom,
  setTank
} from '../fireProtection/project/fireProjectModel';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import type { FireProject } from '../fireProtection/project/fireProjectTypes';
import { levelModelDrawing } from '../fireProtection/export/levelModelDxf';
import { writeIfc } from '../fireProtection/export/ifcWriter';
import { makeZip } from '../fireProtection/export/zipWriter';
import { buildExportPackage } from '../fireProtection/export/exportPackage';
import { projectAgentDesigns } from '../fireProtection/agent/agentDesign';
import { sprinklerPlanData } from '../fireProtection/drawing/sheetSprinklerPlan';
import { systemRiserSheetData } from '../fireProtection/drawing/sheetSystemRiser';
import { generateFireDrawings } from '../fireProtection/drawing/sheets';
import { entitiesBBox } from '../fireProtection/drawing/drawingBuilder';
import { textCollisions } from './textCollisions';
import { assert, buildFixture } from './fireProjectFixture';

registerFloorFinishedHook(floorFinishedHook);
registerFloorFinishedHook(agentFloorFinishedHook);
registerProjectFinishedHook(riserProjectFinishedHook);

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

const { project, ids } = buildFixture();
let p: FireProject = project;
p = setPumpRoom(p, ids.gf, { origin: { x: 10000, y: -15000 }, angleRad: 0, lengthM: 8, widthM: 15 });
p = setTank(p, ids.gf, { origin: { x: 0, y: -15000 }, angleRad: 0, lengthM: 9.6, widthM: 15 });
for (const id of [ids.b1, ids.gf, ids.l1, ids.roof]) p = setFloorFinished(p, id, true);
p = setProjectFinished(p, true);
assert(p.status === 'finished' && p.generated.riser !== null, 'fixture finished');
const result = designFireProtectionSystem(treeToFireInput(p));
const l1 = p.levels.find((l) => l.id === ids.l1)!;
const fp = l1.generated.floorPiping!;
assert(!!fp && fp.systems.length > 0, 'L1 has floor piping');

// 1. Level model DXF: drawing units, overlay layers, optional background
{
  const d = levelModelDrawing(p, ids.l1, { background: true, fireResult: result });
  assert(d.sheets.length === 0, 'model space only');
  const layers = new Set(d.entities.map((e) => e.layer));
  for (const l of ['FP-ROOM', 'FP-SPKR', 'FP-PIPE-BRANCH', 'FP-STANDPIPE', 'FP-AGENT']) assert(layers.has(l), `layer ${l} present`);
  assert([...layers].some((l) => /^A-BKGD-/.test(l)), 'background on A-BKGD-* layers');
  const bg = d.entities.filter((e) => /^A-BKGD-/.test(e.layer));
  assert(bg.length === l1.drawing!.entities.length, `every background entity exported (${bg.length} vs ${l1.drawing!.entities.length})`);
  const defs = new Set(d.layers.map((l) => l.name));
  assert([...layers].every((l) => defs.has(l)), 'a LayerDef for every layer used');
  assert(d.layers.find((l) => l.name.startsWith('A-BKGD-'))!.color === 8, 'background grey');
  assert(d.layers.find((l) => l.name === 'FP-STANDPIPE')!.color === 5 && d.layers.find((l) => l.name === 'FP-AGENT')!.color === 6, 'colours');
  // Heads at their drawing-unit coordinates (no scaling or shift)
  const head = fp.systems[0].nodes.find((n) => n.kind === 'head')!;
  assert(
    d.entities.some((e) => e.kind === 'insert' && e.layer === 'FP-SPKR' && /^FP-SPK-/.test(e.block) && near(e.x, head.x, 1e-6) && near(e.y, head.y, 1e-6)),
    'sprinkler block insert at the head position in drawing units'
  );
  // Room outline: closed polyline equal to the room polygon
  const room = l1.rooms[0];
  assert(
    d.entities.some((e) => e.kind === 'polyline' && e.layer === 'FP-ROOM' && e.closed && e.points.length === room.polygon.length / 2),
    'room as a closed polyline'
  );
  const noBg = levelModelDrawing(p, ids.l1, { background: false, fireResult: result });
  assert(!noBg.entities.some((e) => /^A-BKGD-/.test(e.layer)) && noBg.entities.length === d.entities.length - bg.length, 'without background');
  const dxf = writeDxf(d, { ltScale: 0.001 / l1.drawing!.metresPerUnit });
  assert(/\$LTSCALE\r?\n\s*40\r?\n1\.0\r?\n/.test(dxf), 'LTSCALE 1.0 for a mm drawing');
  assert(dxf.includes('A-BKGD-') && dxf.includes('FP-SPKR') && /EOF\s*$/.test(dxf), 'DXF written');
  assert(writeDxf(d) === writeDxf(d, {}), 'writeDxf without options unchanged');
  // Covered level: owner content, typical title
  const l2 = levelModelDrawing(p, ids.l2, { background: false, fireResult: result });
  assert(/typical of Level 1/.test(l2.title), `covered level title: ${l2.title}`);
  assert(l2.entities.filter((e) => e.layer === 'FP-SPKR').length === noBg.entities.filter((e) => e.layer === 'FP-SPKR').length, 'covered level shows the owner heads');
  // Pump room overlay on GF only
  const gf = levelModelDrawing(p, ids.gf, { background: false, fireResult: result });
  assert(gf.entities.some((e) => e.layer === 'FP-EQUIP') && gf.entities.some((e) => e.layer === 'FP-TANK'), 'pump room and tank on GF');
  assert(!d.entities.some((e) => e.layer === 'FP-EQUIP'), 'no pump room on L1');
  console.log(`✓ level DXF: L1 ${d.entities.length} entities on ${layers.size} layers`);
}

// 2. IFC4 model
{
  const ts = '2026-12-05T00:00:00';
  const ifc = writeIfc(p, result, { timestamp: ts });
  assert(ifc.startsWith('ISO-10303-21;') && /FILE_SCHEMA\(\('IFC4'\)\)/.test(ifc) && /END-ISO-10303-21;\s*$/.test(ifc), 'STEP envelope, IFC4');
  assert(ifc === writeIfc(p, result, { timestamp: ts }), 'deterministic');
  const lines = ifc.split(/\r?\n/).filter((l) => /^#\d+=/.test(l));
  const count = (t: string) => lines.filter((l) => new RegExp(`^#\\d+=${t}\\(`).test(l)).length;
  assert(count('IFCPROJECT') === 1 && count('IFCSITE') === 1 && count('IFCBUILDING') === 1, 'project / site / building');
  assert(count('IFCBUILDINGSTOREY') === p.levels.length, `one storey per level (${count('IFCBUILDINGSTOREY')})`);
  // Every #ref used is defined; ids unique
  const defined = new Set(lines.map((l) => l.match(/^#(\d+)=/)![1]));
  assert(defined.size === lines.length, 'unique entity ids');
  const refs = new Set([...ifc.replace(/^#\d+=/gm, '').matchAll(/#(\d+)/g)].map((m) => m[1]));
  assert([...refs].every((r) => defined.has(r)), 'every reference resolves');
  const gids = [...ifc.matchAll(/^#\d+=IFC\w+\('([0-9A-Za-z_$]{22})'/gm)].map((m) => m[1]);
  assert(gids.length > 10 && new Set(gids).size === gids.length, 'unique 22-char GlobalIds');
  // Floor piping: owner L1 + covered L2/L3 + others
  const owners = p.levels.filter((l) => l.typicalOf === null && l.generated.floorPiping && !l.generated.stale);
  const segs = p.levels.reduce((a, l) => {
    const o = l.typicalOf ? p.levels.find((x) => x.id === l.typicalOf)! : l;
    return a + (o.generated.floorPiping && !o.generated.stale ? o.generated.floorPiping.systems.reduce((s, sy) => s + sy.segments.length, 0) : 0);
  }, 0);
  const heads = p.levels.reduce((a, l) => {
    const o = l.typicalOf ? p.levels.find((x) => x.id === l.typicalOf)! : l;
    return a + (o.generated.floorPiping && !o.generated.stale ? o.generated.floorPiping.systems.reduce((s, sy) => s + sy.nodes.filter((n) => n.kind === 'head').length, 0) : 0);
  }, 0);
  assert(owners.length >= 3, 'several owner levels with piping');
  assert(count('IFCPIPESEGMENT') >= segs, `pipe segments ≥ floor segments (${count('IFCPIPESEGMENT')} vs ${segs})`);
  assert(lines.filter((l) => /^#\d+=IFCFIRESUPPRESSIONTERMINAL\(.*\.SPRINKLER\.\);$/.test(l)).length === heads, `one sprinkler terminal per head (${heads})`);
  assert(lines.some((l) => /IFCFIRESUPPRESSIONTERMINAL\(.*'HoseValve'/.test(l)), 'hose valves');
  assert(lines.some((l) => /IFCFIRESUPPRESSIONTERMINAL\(.*'CleanAgentNozzle'/.test(l)) && lines.some((l) => /IFCTANK\(.*\.PRESSUREVESSEL\./.test(l)), 'agent nozzles and cylinders');
  const nPumps = result.room.equipment.filter((e) => e.kind === 'fire-pump' || e.kind === 'jockey-pump').length;
  assert(count('IFCPUMP') === nPumps, `pumps (${count('IFCPUMP')} vs ${nPumps})`);
  assert(lines.some((l) => /IFCTANK\(.*\.STORAGE\./.test(l)), 'fire water tank');
  assert(lines.some((l) => /IFCUNITARYCONTROLELEMENT\(.*\.CONTROLPANEL\./.test(l)), 'controllers');
  assert(lines.some((l) => /IFCDISTRIBUTIONSYSTEM\(.*\.FIREPROTECTION\./.test(l)) && count('IFCRELASSIGNSTOGROUP') >= 1, 'fire protection system');
  assert(count('IFCRELCONTAINEDINSPATIALSTRUCTURE') >= owners.length, 'elements contained in storeys');
  assert(/'MEP_FireProtection'/.test(ifc) && /'Pset_PipeSegmentTypeCommon'/.test(ifc), 'property sets');
  assert(/IFCSIUNIT\(\*,\.LENGTHUNIT\.,\$,\.METRE\.\)/.test(ifc), 'metres');
  // A storey elevation in metres
  assert(lines.some((l) => /IFCBUILDINGSTOREY\(.*'Level 1'.*,4\.?0*\);$/.test(l)), 'Level 1 storey at 4.0 m');
  // Without a result: no pump room, still valid
  const ifc0 = writeIfc(p, null, { timestamp: ts });
  assert(!/IFCPUMP\(/.test(ifc0) && /IFCPIPESEGMENT\(/.test(ifc0), 'no result → no pump room elements');
  console.log(`✓ IFC: ${lines.length} entities, ${count('IFCPIPESEGMENT')} pipes, ${heads} sprinklers, ${nPumps} pumps`);
}

// 3. ZIP writer
{
  const z = makeZip([
    { name: 'a.txt', data: 'hello' },
    { name: 'dir/b.bin', data: new Uint8Array([0, 1, 2, 255]) }
  ]);
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  assert(dv.getUint32(0, true) === 0x04034b50, 'local file header');
  assert(dv.getUint32(14, true) === 0x3610a686, 'CRC-32 of "hello"');
  assert(dv.getUint32(18, true) === 5 && dv.getUint16(8, true) === 0, 'stored, size 5');
  const eocd = z.byteLength - 22;
  assert(dv.getUint32(eocd, true) === 0x06054b50 && dv.getUint16(eocd + 10, true) === 2, 'end of central directory, 2 entries');
  const cdOff = dv.getUint32(eocd + 16, true);
  assert(dv.getUint32(cdOff, true) === 0x02014b50, 'central directory');
  console.log('✓ zip');
}

// 4. Export package
{
  const files = buildExportPackage(p, result, { systemRiser: null });
  const names = files.map((f) => f.name);
  assert(names.some((n) => /^sheets\/.+\.dxf$/.test(n)), 'sheet set DXF');
  const lv = names.filter((n) => /^levels\/\d\d_[A-Za-z0-9_.-]+\.dxf$/.test(n));
  assert(lv.length === p.levels.length, `one DXF per level (${lv.length})`);
  assert(lv[0].startsWith('levels/01_B1'), `ascending elevation (${lv[0]})`);
  assert(names.includes('model/FX-01.ifc') && names.includes('README.txt'), 'IFC and README');
  assert(names.includes('plot/MEP-MONO.ctb'), 'plot style file');
  assert(names.every((n) => /^[A-Za-z0-9_./-]+$/.test(n)), 'clean names');
  const readme = files.find((f) => f.name === 'README.txt')!.data as string;
  assert(/XREF/.test(readme) && /Link CAD/.test(readme) && /Link IFC/.test(readme) && /origin/i.test(readme), 'README explains XREF / Revit');
  const zip = makeZip(files);
  assert(zip.byteLength > files.reduce((a, f) => a + f.data.length, 0), 'package zips');
  console.log(`✓ package: ${names.length} files`);
}

// 5. The whole sheet set: every sheet complete inside its frame, no text on another text, no zero-size block
{
  const d = generateFireDrawings(result, { sprinklerPlans: sprinklerPlanData(p), systemRiser: systemRiserSheetData(p), agentSchedule: projectAgentDesigns(p) });
  const hits = textCollisions(d);
  assert(hits.length === 0, `texts do not collide (${hits.slice(0, 3).join('; ')})`);
  assert(d.entities.every((e) => e.kind !== 'insert' || e.scale > 0), 'every block has a size');
  for (const e of d.entities) {
    const b = entitiesBBox([e]);
    assert(d.sheets.some((s) => b.minX >= s.originX - 1 && b.maxX <= s.originX + s.paperWidthMm * s.scale + 1 && b.minY >= s.originY - 1 && b.maxY <= s.originY + s.paperHeightMm * s.scale + 1), `inside a sheet: ${JSON.stringify(e).slice(0, 160)}`);
  }
  console.log(`✓ sheet set: ${d.sheets.length} sheets`);
}

console.log('fireExport: all assertions passed');
