import { allLevels, useProjectStore } from '../../store/projectStore';
import { closedOutline, gridStep, snapCorners, snapPointer } from '../../canvas/drawSnap';
import { parseDxfText } from '../dxfParser';
import { calculateZoneLoad } from '../loadCalc';
import { generateHvacDrawings } from '../hvacDrawing/hvacSheets';
import { unitTags, unitsOf } from '../hvacDrawing/tags';
import { parseHvacProject, serializeHvacProject } from '../hvacProject/hvacProjectFile';
import { roomStatus } from '../hvacProject/roomStatus';
import { guessCadUnit } from '../hvacProject/underlay';
import { optimizeMultiUnitCandidates } from '../systemArchitecture/equipmentOptimizer';
import { textCollisions } from './textCollisions';

let failed = 0;
const check = (name: string, ok: boolean, info: unknown = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${String(info)}`}`);
  if (!ok) failed++;
};
const near = (a: number, b: number, t = 0.01): boolean => Math.abs(a - b) <= t;
const S = useProjectStore.getState;

// ── unit selection ──
for (const type of ['concealed', 'packaged', 'ahu', 'fcu']) {
  for (const load of [8000, 20800, 42000, 95000, 230000]) {
    const r = optimizeMultiUnitCandidates({ roomName: 'r', sensibleLoadBtu: load * 0.8, totalLoadBtu: load, requiredCfm: load / 30, roomAreaSqFt: 1100, systemType: type });
    const ratio = (c: { totalDeliveredCapacityBtu: number }): number => c.totalDeliveredCapacityBtu / load;
    const best = r.recommendedOption;
    const fits = r.candidates.filter((c) => ratio(c) >= 0.95 && ratio(c) <= 1.25);
    const covering = r.candidates.filter((c) => ratio(c) >= 0.95);
    check(`${type} ${load} Btu/h: capacity fits the load`, fits.length ? fits.includes(best) : ratio(best) <= Math.min(...covering.map(ratio)) + 0.3 && ratio(best) >= 0.9, `${best.unitCount} x ${best.unitModel} = ${ratio(best).toFixed(2)} of ${r.candidates.map((c) => ratio(c).toFixed(2))}`);
  }
}

// ── floor plan import: a 12 x 8 m room in mm, y up, with a mark near the top left ──
const dxf = (ins: number | null, k: number): string => {
  const line = (a: number[]): string => `0\nLINE\n8\nA-WALL\n10\n${a[0] * k}\n20\n${a[1] * k}\n11\n${a[2] * k}\n21\n${a[3] * k}\n`;
  return `0\nSECTION\n2\nHEADER\n${ins === null ? '' : `9\n$INSUNITS\n70\n${ins}\n`}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${[[100, 50, 112, 50], [112, 50, 112, 58], [112, 58, 100, 58], [100, 58, 100, 50]].map(line).join('')}0\nCIRCLE\n8\n0\n10\n${101 * k}\n20\n${57 * k}\n40\n${0.5 * k}\n0\nENDSEC\n0\nEOF\n`;
};
const sizeM = (): [number, number] => {
  const b = S().dxfBoundingBox!;
  return [(b.maxX - b.minX) / S().project.scale, (b.maxY - b.minY) / S().project.scale];
};
for (const [name, ins, k] of [['mm', 4, 1000], ['m', 6, 1], ['cm', 5, 100], ['feet', 2, 1 / 0.3048], ['mm without unit', null, 1000], ['metres without unit', null, 1]] as const) {
  S().importUnderlay(parseDxfText(dxf(ins, k)), 'plan.dxf');
  const [w, h] = sizeM();
  check(`import ${name}: real size`, near(w, 12, 0.02) && near(h, 8, 0.02), `${w} x ${h}`);
}
const circle = S().dxfEntities.find((e) => e.type === 'CIRCLE')!;
check('import: the plan is not upside down', near(circle.x! / S().project.scale, 1) && near(circle.y! / S().project.scale, 1), `${circle.x} ${circle.y}`);
check('a wrong unit in the file is not trusted', !guessCadUnit(6, { minX: 0, minY: 0, maxX: 30000, maxY: 20000 }).sure && guessCadUnit(6, { minX: 0, minY: 0, maxX: 30000, maxY: 20000 }).unit === 'mm');
S().setUnderlayUnit('cm');
check('correcting the unit resizes the plan', near(sizeM()[0], 0.12, 0.001) && S().underlay!.sure);
S().setUnderlayUnit('m');
const k = S().project.scale;
const box = (x: number, y: number, w: number, h: number): number[] => [x, y, x + w, y, x + w, y + h, x, y + h].map((v) => Math.round(v * k));
S().addZone(box(0, 0, 12, 8));
const area = calculateZoneLoad(S().zones[0], S().project).area;
check('a room traced on the plan has its real area', near(area, 96, 1), area);

const c = snapCorners(S().dxfEntities, S().dxfLayers, []);
const hit = snapPointer({ x: 12 * k + 3, y: 8 * k - 2 }, c, 6, gridStep(S().project));
check('drawing catches a floor plan corner', hit.corner && near(hit.x, 12 * k) && near(hit.y, 8 * k), JSON.stringify(hit));
const grid = snapPointer({ x: 5.04 * k, y: 3.98 * k }, c, 6, gridStep(S().project));
check('elsewhere it uses a 0.1 m grid', !grid.corner && near(grid.x, 5 * k) && near(grid.y, 4 * k));
check('outline drops the closing point', closedOutline([0, 0, 50, 0, 50, 50, 50, 50, 0, 50, 0, 0], 1)?.length === 8 && closedOutline([0, 0, 50, 0, 100, 0], 1) === null);

// ── levels ──
S().updateZone(S().zones[0].id, { name: 'Office', systemType: 'packaged' });
S().addZone(box(12.2, 0, 8, 8));
S().updateZone(S().zones[1].id, { name: 'Lobby', systemType: 'cassette' });
const bad = S().designRooms(S().zones.map((z) => z.id));
check('rooms are designed together', bad.length === 0 && S().zones.every((z) => unitsOf(z).length > 0) && S().zones[1].systemType === 'cassette', bad);
check('design can be undone', S().undoStack.length === 1);
S().updateZone(S().zones[0].id, { isEquipmentLocked: true });
const before = S().zones[0];
S().designRooms([before.id]);
check('a locked room keeps its design', S().zones[0] === before);
S().updateZone(before.id, { isEquipmentLocked: false });
const ground = S().activeLevelId;
S().copyLevel();
check('copied level has the same rooms with new ids', S().zones.length === 2 && S().zones.every((z) => !S().levels.find((l) => l.id === ground)!.zones.some((q) => q.id === z.id)));
S().updateZone(S().zones[0].id, { name: 'Upper Office' });
S().addLevel();
check('new level is empty and above', S().zones.length === 0 && S().dxfEntities.length === 0 && near(S().levels[2].elevation, 7));
S().setActiveLevel(ground);
check('levels do not mix', S().zones[0].name === 'Office' && allLevels(S())[1].zones[0].name === 'Upper Office');
const tags = [...unitTags(allLevels(S()).flatMap((l) => l.zones)).values()].flat();
check('tags are unique in the building', new Set(tags).size === tags.length && tags.length >= 4, tags);
S().updateLevel(ground, { elevation: 100 });
check('levels stay in height order', S().levels[2].id === ground && S().zones[0].name === 'Office');
S().updateLevel(ground, { elevation: 0 });
const heights = allLevels(S()).map((l) => l.zones[0]?.ceilingHeight);
S().setUnits('imperial');
check('units change on every level', near(allLevels(S())[1].zones[0].ceilingHeight, heights[1]! * 3.28084, 0.02));
S().setUnits('metric');

// ── sheets of the building ──
const set = generateHvacDrawings({ project: S().project, levels: allLevels(S()).map((l) => ({ name: l.name, zones: l.zones, background: l.dxfEntities })) });
const nos = set.sheets.map((s) => s.number);
check('plans for every level', nos.includes('M-104') && new Set(nos).size === nos.length && set.sheets.some((s) => s.title.includes('GROUND FLOOR')) && set.sheets.some((s) => s.title.includes('LEVEL 1')), nos);
check('floor plan lines are on the sheets', set.entities.filter((e) => e.layer === 'A-BKGD' && e.kind === 'line').length >= 4);
check('building set: no text over text', textCollisions(set).length === 0, textCollisions(set).slice(0, 4).join(' ; '));
check('status compares capacity with load', roomStatus(S().zones[0], S().project).ratio! > 0.9);

// ── file ──
const file = serializeHvacProject({ project: S().project, levels: allLevels(S()), activeLevelId: S().activeLevelId });
const back = parseHvacProject(file);
check('file gives back the same project', JSON.stringify(back.levels) === JSON.stringify(allLevels(S())) && JSON.stringify(back.project) === JSON.stringify(S().project) && back.activeLevelId === ground);
const rejects = (t: string): boolean => {
  try {
    parseHvacProject(t);
    return false;
  } catch {
    return true;
  }
};
check('foreign and damaged files are refused', rejects('hello') && rejects('{"schemaVersion":1,"levels":[]}') && rejects(file.replace('"schemaVersion":1', '"schemaVersion":9')) && rejects(file.replace(/"points":\[[^\]]*\]/, '"points":[1,null]')) && rejects(file.replace('"units":"metric"', '"units":"x"')));

const main = async (): Promise<void> => {
  const g = globalThis as unknown as { window?: unknown };
  let disk = '';
  g.window = { api: { saveHvacProject: async (p: { json: string; path?: string }) => ((disk = p.json), { ok: true, path: p.path ?? '/x/a.mephvac' }), openHvacProject: async () => ({ ok: true, path: '/x/a.mephvac', json: disk }) } };
  check('changes are marked as unsaved', S().dirty);
  await S().saveProject();
  check('saving clears the mark', !S().dirty && S().filePath === '/x/a.mephvac');
  S().newProject();
  check('new project is empty', S().zones.length === 0 && S().levels.length === 1 && !S().dirty && S().filePath === null);
  await S().openProject();
  check('open brings the project back', S().zones[0].name === 'Office' && S().levels.length === 3 && !S().dirty && S().dxfEntities.length === 5);
  disk = 'broken';
  await S().openProject();
  check('a bad file leaves the project alone', S().zones[0].name === 'Office' && !!S().fileError);
  S().deleteLevel(ground);
  check('deleting the active level opens another', S().levels.length === 2 && S().levels.some((l) => l.id === S().activeLevelId) && S().zones[0]?.name === 'Upper Office');
  if (failed) {
    console.error(`${failed} failed`);
    process.exit(1);
  }
  console.log('ALL PASS');
};
void main();
