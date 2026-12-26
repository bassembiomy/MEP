/** The air of a designed room reaches the whole floor, and CFM / Btu conversions hold. Run: npx tsx src/renderer/src/engine/__tests__/coverage.test.ts */
import { airForCooling, coolingOfAir, DEFAULT_BASIS, fromBtuh, fromCfm, toBtuh, toCfm } from '../airUnits';
import { COVERAGE_TARGET, coverageOf } from '../coverage';
import { coverRoom } from '../coverageLayout';
import { layoutClashes } from '../hvacEdit/moveParts';
import { roomStatus } from '../hvacProject/roomStatus';
import { catalogOf, zoneLoads } from '../hvacDrawing/hvacData';
import { outdoorUnitsOf, unitsOf } from '../hvacDrawing/tags';
import { isPointInPolygon } from '../geometry';
import { generateSystemCandidates } from '../systemDesigner';
import { createDeploymentPreview } from '../deploymentManager';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { useProjectStore, type Zone } from '../../store/projectStore';

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
};
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

const M = 32.8084;
const S = useProjectStore.getState;
const room = (id: string, systemType: Zone['systemType'], metres: number[], more: Partial<Zone> = {}): Zone =>
  ({ id, name: id, points: metres.map((v) => v * M), spaceTypeId: 'office', ceilingHeight: 2.7, occupants: 0, systemType, diffusers: [], ducts: [], ...more }) as Zone;
const design = (z: Zone): Zone => {
  useProjectStore.setState({ project: { ...S().project, units: 'metric', scale: M }, zones: [z], selectedZoneId: z.id, undoStack: [] });
  S().designRooms([z.id]);
  return S().zones[0];
};
const box = (w: number, h: number): number[] => [0, 0, w, 0, w, h, 0, h];
const SHAPES: Record<string, number[]> = {
  small: box(4, 3), office: box(8, 6), corridor: box(20, 3), square: box(12, 10), hall: box(25, 15),
  'L-shape': [0, 0, 12, 0, 12, 4, 4, 4, 4, 10, 0, 10],
  'U-shape': [0, 0, 16, 0, 16, 10, 12, 10, 12, 4, 4, 4, 4, 10, 0, 10],
  turned: [0, 0, 8, 6, 2, 14, -6, 8]
};

for (const type of ['concealed', 'packaged', 'cassette', 'high-wall'] as const) {
  for (const [name, pts] of Object.entries(SHAPES)) {
    if (type === 'high-wall' && name === 'hall') continue;
    const z = design(room(name, type, pts));
    const c = coverageOf(z, S().project);
    check(`${type}, ${name}: the air reaches the whole floor`, !!c && c.ratio >= COVERAGE_TARGET, c?.ratio);
    check(`${type}, ${name}: everything fits`, layoutClashes(z, S().project).length === 0, layoutClashes(z, S().project));
    const parts = [...unitsOf(z), ...z.diffusers];
    check(`${type}, ${name}: every part is in the room`, parts.every((p) => isPointInPolygon(p.x, p.y, z.points)));
    const n = unitsOf(z).length;
    const load = zoneLoads(z, S().project);
    if (type === 'cassette' || type === 'high-wall') {
      check(`${type}, ${name}: the units carry the load`, n * catalogOf(z)!.totalCapacityBtuPerHour >= load.totalLoad * 0.98);
      check(`${type}, ${name}: an outdoor unit for each`, outdoorUnitsOf(z).length === n && z.catalogQty === n, [outdoorUnitsOf(z).length, n]);
    }
  }
}

// a wall unit cannot blow to the middle of a hall: the app says so instead of passing it
{
  const z = design(room('hall', 'high-wall', SHAPES.hall));
  const c = coverageOf(z, S().project)!;
  check('hall with wall units: the open floor is reported', c.ratio < COVERAGE_TARGET && c.gaps[0].areaFt2 > 50 && c.open.length > 0, c.ratio);
  check('hall with wall units: the room table says so', roomStatus(z, S().project).kind === 'check');
}
// a wall in between stops the air
{
  const l = room('L', 'cassette', SHAPES['L-shape'], { catalogModel: '40KMC036', diffusers: [{ id: 'c', x: 10 * M, y: 2 * M, cfm: 1000, size: '36K', type: 'cassette' }] });
  const c = coverageOf(l, S().project)!;
  check('round the corner there is no air', c.open.some((s) => s.y > 8 * M) && c.ratio < 0.7, c.ratio);
  check('covering the room fixes it', coverageOf(coverRoom(l, S().project), S().project)!.ratio >= COVERAGE_TARGET);
  const locked = { ...l, isDiffusersLocked: true };
  check('locked parts stay', coverRoom(locked, S().project) === locked);
  const byHand = { ...l, manualLayout: { base: { supplyCfm: 1000, cfm: {} } } } as Zone;
  check('parts placed by hand stay', coverRoom(byHand, S().project) === byHand);
  check('a longer throw from the data sheet needs fewer units', unitsOf(coverRoom({ ...l, unitReachFt: 40 }, S().project)).length <= unitsOf(coverRoom(l, S().project)).length);
}
// airflow is only shared out again, never lost
{
  const flowOf = (z: Pick<Zone, 'diffusers'>): number => z.diffusers.filter((d) => d.type !== 'return').reduce((a, d) => a + d.cfm, 0);
  const raw = room('long', 'concealed', SHAPES.corridor);
  const before = { ...raw, ...designAirDistributionForZone(raw, S().project).payload };
  const after = coverRoom(before, S().project);
  check('this corridor had to be set out again', after !== before && coverageOf(before, S().project)!.ratio < COVERAGE_TARGET);
  check('the diffusers together give the same airflow as before', near(flowOf(before), flowOf(after), after.diffusers.length), [flowOf(before), flowOf(after)]);
}
// the model picked in the optimizer: preview and result are the same covering layout
for (const type of ['concealed', 'cassette', 'high-wall'] as const) {
  const z = room('pick', type, SHAPES['L-shape']);
  useProjectStore.setState({ zones: [z], selectedZoneId: z.id });
  const load = zoneLoads(z, S().project);
  const best = generateSystemCandidates(load.totalLoad, load.sensibleLoad, load.supplyCfm, 'office', 800, true, {}, [type]).candidates.find((c) => c.isValid)!;
  const preview = createDeploymentPreview(best, z, [z], S().project);
  const applied = S().applyCandidateTransaction(best);
  const done = S().zones[0];
  check(`optimizer, ${type}: applied and covering`, applied.success && coverageOf(done, S().project)!.ratio >= COVERAGE_TARGET, coverageOf(done, S().project)?.ratio);
  check(`optimizer, ${type}: the chosen model stays`, done.catalogModel === best.equipment.model, done.catalogModel);
  check(`optimizer, ${type}: the preview is what is applied`, JSON.stringify(preview.manifest.terminals.map((d) => [d.x, d.y])) === JSON.stringify(done.diffusers.map((d) => [d.x, d.y])) && (type !== 'high-wall' || preview.unitPositions?.length === unitsOf(done).length));
}

check('1000 CFM is 471.9 L/s', near(fromCfm(1000, 'lps'), 471.9, 0.1), fromCfm(1000, 'lps'));
check('1000 CFM is 1699 m³/h', near(fromCfm(1000, 'm3h'), 1699, 0.5), fromCfm(1000, 'm3h'));
check('12,000 Btu/h is 1 TR, 3.517 kW and 1.5 HP on the market', near(fromBtuh(12000, 'tr'), 1, 1e-9) && near(fromBtuh(12000, 'kw'), 3.517, 0.001) && near(fromBtuh(12000, 'hp'), 1.5, 1e-9));
check('conversions go back to where they started', near(toCfm(fromCfm(777, 'm3h'), 'm3h'), 777, 1e-6) && near(toBtuh(fromBtuh(54321, 'kw'), 'kw'), 54321, 1e-6));
check('400 CFM at 20 °F and SHR 0.75 is 11,520 Btu/h', near(coolingOfAir(400, DEFAULT_BASIS), 11520, 1), coolingOfAir(400, DEFAULT_BASIS));
check('CFM to Btu/h and back', near(airForCooling(coolingOfAir(850, DEFAULT_BASIS), DEFAULT_BASIS), 850, 1e-6));

console.log(failures ? `${failures} failed` : 'All passed');
if (failures) process.exit(1);
