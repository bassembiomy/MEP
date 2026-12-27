/** Every ducted room gets return ducts to its grilles, in every way of designing it. */
import { useProjectStore, type Zone } from '../../store/projectStore';
import { buildDeploymentManifest, executeDeploymentTransaction } from '../deploymentManager';
import { coverRoom, ductOutside } from '../coverageLayout';
import { mmPerPixel } from '../hvacDrawing/components';
import { isReturn } from '../hvacDrawing/tags';
import { layoutClashes } from '../hvacEdit/moveParts';
import { lacksReturn, looseReturns, unitsWithoutReturn } from '../hvacEdit/returnPath';
import { calculateZoneLoad } from '../loadCalc';
import { generateSystemCandidates } from '../systemDesigner';
import { pixelsPerFoot } from '../units';

const assert = (c: boolean, m: string): void => { if (!c) throw new Error(`Assertion failed: ${m}`); };
const st = useProjectStore;
const project = st.getState().project;
const m = 1000 / mmPerPixel(project);
const shapes: Record<string, number[]> = { L: [0, 0, 10, 0, 10, 5, 5, 5, 5, 10, 0, 10], slant: [0, 0, 8, 1, 9, 7, 1, 6], U: [0, 0, 12, 0, 12, 8, 8, 8, 8, 3, 4, 3, 4, 8, 0, 8] };
for (const [w, h] of [[3, 3], [4, 3], [3, 5], [5, 4], [6, 5], [8, 6], [12, 8], [2, 12], [1.8, 6], [15, 4]]) shapes[`${w}x${h}`] = [0, 0, w, 0, w, h, 0, h];
let rooms = 0;
let narrow = 0;
let kept: Zone | null = null;
for (const type of ['concealed', 'packaged', 'fcu', 'ahu'] as const) for (const [name, pts] of Object.entries(shapes)) for (const way of ['rooms', 'candidate'] as const) {
  const z = { id: 'z1', name, points: pts.map((v) => Math.round(v * m + 100)), spaceTypeId: 'office', ceilingHeight: 3, occupants: 4, diffusers: [], ducts: [], systemType: type } as unknown as Zone;
  st.setState({ zones: [z], levels: [], selectedZoneId: 'z1' });
  let out: Zone;
  if (way === 'rooms') { st.getState().designRooms(['z1']); out = st.getState().zones[0]; }
  else {
    const l = calculateZoneLoad(z, project);
    const c = generateSystemCandidates(l.totalLoad, l.sensibleLoad, l.supplyCfm, 'office', l.area, false, st.getState().optimizationWeights, [type], st.getState().loadedCatalogs, [], [], pixelsPerFoot(project)).candidates[0];
    const x = executeDeploymentTransaction(buildDeploymentManifest(c, z, [z], project), [z]);
    assert(x.success, `${type} ${name}: applied`);
    out = x.updatedZones[0];
  }
  const what = `${type}, room ${name}, ${way}`;
  if (out.freeReturn) {
    // no way for a duct: the floor standing unit takes the air through its own casing
    narrow++;
    assert(name === '1.8x6' && ['packaged', 'ahu'].includes(type), `${what}: only a floor standing unit in a narrow corridor goes without a return duct`);
    assert(unitsWithoutReturn(out, project) === 0 && !looseReturns(out, project).length, `${what}: each unit has its return air`);
    const drawn = out.ducts.filter((d) => d.type === 'return').length;
    assert(drawn === 0 || out.diffusers.some(isReturn), `${what}: no return duct that ends nowhere`);
    rooms++;
    continue;
  }
  assert(out.diffusers.some(isReturn), `${what}: a return grille`);
  if (looseReturns(out, project).length) { narrow++; assert(name === '1.8x6' && way === 'rooms' && out.ducts.some((d) => d.type === 'return'), `${what}: only a narrow corridor falls back to the ceiling void`); } else assert(out.ducts.some((d) => d.type === 'return') && looseReturns(out, project).length === 0, `${what}: a duct to each return grille`);
  const [supply, back] = [false, true].map((r) => out.diffusers.filter((d) => isReturn(d) === r).reduce((a, d) => a + d.cfm, 0));
  assert(back > supply * 0.6 && back <= supply * 1.05, `${what}: return ${back} of supply ${supply}`);
  assert(unitsWithoutReturn(out, project) === 0, `${what}: each unit has a return grille`);
  const wrong = layoutClashes(out, project).filter((q) => q.key.startsWith('return-') || q.key.startsWith('terminal-') || q.key.includes('|RAG-'));
  assert(wrong.length === 0, `${what}: ${wrong.map((q) => q.text).join('; ')}`);
  rooms++;
  if (name === '6x5') kept = out;
}
// two units side by side fill the corridor: they stand one after the other instead, each with its own return
{
  const m2 = 1 / mmPerPixel(project);
  const [w, h] = [Math.round(24500 * m2), Math.round(1500 * m2)];
  const unit = (y: number): { x: number; y: number } => ({ x: w - 20, y });
  for (const [type, n] of [['concealed', 2], ['fcu', 2], ['concealed', 3]] as const) {
    const ys = Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) * h) / n));
    const z = {
      id: 'c', name: 'Corridor', points: [0, 0, w, 0, w, h, 0, h], spaceTypeId: 'corridor', ceilingHeight: 3, occupants: 4, systemType: type, unitPos: unit(ys[0]), unitPositions: ys.map(unit),
      diffusers: ys.flatMap((y, i) => [{ id: `s${i}`, x: w / 2, y, cfm: 440, size: '15"x15"', type: 'supply' }, { id: `r${i}`, x: 80, y, cfm: 400, size: '15"x15"', type: 'return' }]),
      ducts: ys.map((y, i) => ({ id: `duct-c-${i}-1`, type: 'trunk', points: [w - 20, y, w / 2, y], widthIn: 12, heightIn: 8, cfm: 440 }))
    } as unknown as Zone;
    const out = coverRoom(z, project);
    const what = `corridor, ${n} ${type} units`;
    assert(!lacksReturn(out, project) && unitsWithoutReturn(out, project) === 0, `${what}: each unit has its return`);
    assert(layoutClashes(out, project).length === 0, `${what}: ${layoutClashes(out, project).map((q) => q.text).join()}`);
    const units = out.unitPositions!;
    assert(out.ducts.every((d) => { let q = d; for (let k = 0; k < 20; k++) { const at = { x: q.points[0], y: q.points[1] }; if (units.some((u) => Math.hypot(u.x - at.x, u.y - at.y) < 3)) return true; const up = out.ducts.find((o) => o !== q && Math.hypot(o.points[o.points.length - 2] - at.x, o.points[o.points.length - 1] - at.y) < 3); if (!up) return false; q = up; } return false; }), `${what}: no duct is left over from the old places`);
  }
}

// the ceiling void stays when the user asks for it, and the ducts come back
st.setState({ zones: [kept!] });
st.getState().setReturnAir('plenum');
assert(looseReturns(st.getState().zones[0], st.getState().project).length > 0, 'ceiling void as return path');
st.getState().setReturnAir('ducted');
assert(looseReturns(st.getState().zones[0], st.getState().project).length === 0, 'ducts again');
// rooms saved without return grilles, also arranged by hand: the grille and its duct are added, the supply stays
const bare: Zone = { ...st.getState().zones[0], manualLayout: {}, diffusers: st.getState().zones[0].diffusers.filter((d) => !isReturn(d)), ducts: st.getState().zones[0].ducts.filter((d) => d.type !== 'return') };
st.setState({ zones: [bare] });
assert(lacksReturn(bare, st.getState().project), 'missing return is found');
st.getState().completeReturns();
const full = st.getState().zones[0];
assert(!lacksReturn(full, st.getState().project) && full.ducts.some((d) => d.type === 'return'), 'return air added');
assert(JSON.stringify(full.ducts.filter((d) => d.type !== 'return')) === JSON.stringify(bare.ducts), 'supply unchanged');
assert(layoutClashes(full, st.getState().project).length <= layoutClashes(bare, st.getState().project).length, 'no new clash');
st.getState().undo();
assert(lacksReturn(st.getState().zones[0], st.getState().project), 'undo');
console.log(`return ducts: ${rooms} designs checked, ${narrow} through the ceiling void`);

// a packaged unit in a room too small for any duct blows straight into it, and gets ducts again once the room is larger
{
  const m = 1000 / mmPerPixel(st.getState().project);
  const room = (w: number, h: number): Zone => ({ id: 'tiny', name: 'Tiny', points: [0, 0, w, 0, w, h, 0, h].map((v) => Math.round(v * m + 100)), spaceTypeId: 'office', ceilingHeight: 3, occupants: 1, diffusers: [], ducts: [], systemType: 'packaged' }) as unknown as Zone;
  st.setState({ zones: [room(2.6, 1.6)] });
  st.getState().designRooms(['tiny']);
  const tiny = st.getState().zones[0];
  assert(!!tiny.freeSupply && tiny.freeReturn?.length === 1 && !tiny.ducts.length && !tiny.diffusers.length, 'free blow and return without loose parts');
  st.setState({ zones: [{ ...tiny, points: room(9, 7).points }] });
  st.getState().designRooms(['tiny']);
  const large = st.getState().zones[0];
  assert(!large.freeSupply && large.ducts.some((d) => d.type !== 'return') && large.diffusers.some((d) => !isReturn(d)), 'ducts again in a larger room');
}

// no duct leaves its room: across the open side of an L or U, or through the wall of a narrow room
{
  const mm = mmPerPixel(st.getState().project);
  const shapes = [[0, 0, 16, 0, 16, 11, 12.6, 11, 12.6, 4, 3.4, 4, 3.4, 11, 0, 11], [0, 0, 15, 0, 15, 4, 4, 4, 4, 12, 0, 12], [0, 0, 6.5, 0, 6.5, 1.5, 0, 1.5], [0, 0, 1.6, 0, 1.6, 8.4, 0, 8.4], [0, 0, 11, 0.4, 10.7, 1.8, 0.2, 1.4]];
  for (const shape of shapes) for (const systemType of ['packaged', 'ahu', 'fcu', 'concealed']) {
    st.setState({ zones: [{ id: 'q', name: 'Q', points: shape.map((v) => Math.round((v * 1000) / mm + 100)), spaceTypeId: 'office', ceilingHeight: 3, occupants: 3, diffusers: [], ducts: [], systemType } as unknown as Zone] });
    st.getState().designRooms(['q']);
    const z = st.getState().zones[0];
    const far = Math.max(0, ...z.ducts.map((d) => ductOutside(d, z.points, mm) * mm));
    assert(!!z.unitPos && far <= 51, `${systemType} in a room of ${shape.length / 2} corners, ${shape[2]} m wide: a duct stands ${Math.round(far)} mm outside`);
  }
}
