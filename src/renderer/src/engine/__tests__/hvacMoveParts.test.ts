/** Moving air terminals, indoor and outdoor units by hand: the ducts follow and the layout stays clean. */
import assert from 'node:assert';
import { useProjectStore, type Zone } from '../../store/projectStore';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import { mmPerPixel, zoneDuctGeometry } from '../hvacDrawing/components';
import { beginMove, keepLayout, layoutClashes, ownership, partPosition, refitZone, type HvacPart } from '../hvacEdit/moveParts';

const store = useProjectStore.getState();
store.loadDemoSystems();
const { project, zones: demo } = useProjectStore.getState();
const k = mmPerPixel(project);
const P = (...a: number[]): number[] => a.map((v) => Math.round(v * project.scale));
const room = (id: string, systemType: Zone['systemType'], points: number[]): Zone => {
  const base = { ...demo[0], id, systemType, points, occupants: Math.round((points[4] * points[5]) / project.scale ** 2 / 5) } as Zone;
  return { ...base, ...designAirDistributionForZone(base, project).payload } as Zone;
};
const rect = (w: number, h: number): number[] => P(0, 0, w, 0, w, h, 0, h);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// ── an L-shaped room: no grille on a diffuser, no two taps at one place
{
  const l = room('ell', 'concealed', P(0, 0, 17.2, 0, 17.2, 8, 7.8, 8, 7.8, 4, 0, 4));
  assert.deepEqual(layoutClashes(l, project).map((c) => c.text), [], 'the design of an L-shaped room is clean');
}

// ── one unit of several moves alone
const hall = room('hall', 'concealed', rect(24, 12));
assert(hall.unitPositions!.length > 1);
{
  const own = ownership(hall, project);
  const at = partPosition(hall, { kind: 'unit', index: 0 })!;
  const r = beginMove(hall, project, [hall], { kind: 'unit', index: 0 })({ x: at.x - 1000 / k, y: at.y }, 0);
  assert(!r.problem, r.problem);
  assert(!same(partPosition(r.zone, { kind: 'unit', index: 0 }), at));
  const ductsOf = (z: Zone, i: number): string => {
    const o = ownership(z, project);
    return JSON.stringify(z.ducts.filter((d) => o.ducts.get(d.id) === i));
  };
  for (let i = 1; i < hall.unitPositions!.length; i++) assert.strictEqual(ductsOf(r.zone, i), ductsOf(hall, i), 'the other units keep their ducts');
  assert(own.ducts.size > 0);
  assert.strictEqual(layoutClashes(r.zone, project).length, layoutClashes(hall, project).length);
}
// ── a diffuser pulls its duct along; a place outside the room is refused
{
  const d = hall.diffusers.find((q) => q.type === 'supply')!;
  const go = beginMove(hall, project, [hall], { kind: 'terminal', id: d.id });
  const r = go({ x: d.x + 500 / k, y: d.y + 400 / k }, 0);
  const moved = r.zone.diffusers.find((q) => q.id === d.id)!;
  assert(!same(r.zone.ducts, hall.ducts));
  assert(r.zone.ducts.some((q) => [0, 2].some((i) => Math.hypot(q.points[i] - moved.x, q.points[i + 1] - moved.y) * k < 130)), 'a duct ends at the diffuser');
  const out = go({ x: d.x, y: -20000 / k }, 0);
  assert(out.problem);
  const q = out.zone.diffusers.find((e) => e.id === d.id)!;
  assert(q.y > 0, 'it stays in the room');
}
// ── a condenser stands outside every room
{
  const at = partPosition(hall, { kind: 'outdoor', index: 0 })!;
  const go = beginMove(hall, project, [hall], { kind: 'outdoor', index: 0 });
  const r = go({ x: at.x + 1500 / k, y: at.y }, 0);
  assert(!same(partPosition(r.zone, { kind: 'outdoor', index: 0 }), at));
  assert(same(r.zone.ducts, hall.ducts));
  assert(go({ x: 12 * project.scale, y: 6 * project.scale }, 0).problem);
}
// ── random moves leave no clash, no loose terminal and no broken outline
{
  let seed = 11;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const list = [hall, room('small', 'concealed', rect(8, 6)), room('L', 'concealed', P(0, 0, 17.2, 0, 17.2, 8, 7.8, 8, 7.8, 4, 0, 4)), room('rtu', 'packaged', rect(16, 9)), room('ahu', 'ahu', rect(12, 8)), ...demo];
  for (const first of list) {
    const known = new Set(layoutClashes(first, project).map((c) => c.key));
    const parts: HvacPart[] = [
      ...first.diffusers.map((d): HvacPart => ({ kind: 'terminal', id: d.id })),
      ...(first.unitPositions ?? [first.unitPos]).filter(Boolean).map((_, index): HvacPart => ({ kind: 'unit', index })),
      ...(first.outdoorUnitPositions ?? [first.outdoorUnitPos]).filter(Boolean).map((_, index): HvacPart => ({ kind: 'outdoor', index }))
    ];
    const X = first.points.filter((_, i) => i % 2 === 0);
    const Y = first.points.filter((_, i) => i % 2);
    let z = first;
    for (let n = 0; n < 24; n++) {
      const part = parts[Math.floor(rnd() * parts.length)];
      const m = part.kind === 'outdoor' ? 3000 / k : 0;
      const to = { x: Math.min(...X) - m + rnd() * (Math.max(...X) - Math.min(...X) + 2 * m), y: Math.min(...Y) - m + rnd() * (Math.max(...Y) - Math.min(...Y) + 2 * m) };
      z = beginMove(z, project, [z], part)(to, 10).zone;
      assert.deepStrictEqual(layoutClashes(z, project).filter((c) => !known.has(c.key)).map((c) => c.key), [], first.id);
      if (z.ducts.length) for (const d of z.diffusers) if (d.type === 'supply') assert(z.ducts.some((q) => [0, 2].some((i) => Math.hypot(q.points[i] - d.x, q.points[i + 1] - d.y) * k < 130)), `${first.id}: loose diffuser`);
      assert.strictEqual(new Set(z.ducts.map((d) => d.id)).size, z.ducts.length);
      for (const p of zoneDuctGeometry(z, project, (x, y) => [x * k, y * k]).pieces) assert(p.lengthMm >= 0 && p.outline.flat().every(Number.isFinite));
    }
  }
}
// ── a load change keeps the hand-made places, and going back gives the first flows again
{
  const d = hall.diffusers.find((q) => q.type === 'supply')!;
  const moved = beginMove(hall, project, [hall], { kind: 'terminal', id: d.id })({ x: d.x + 500 / k, y: d.y }, 0).zone;
  const total = moved.diffusers.filter((q) => q.type === 'supply').reduce((s, q) => s + q.cfm, 0);
  const up = keepLayout(moved, project, total, total * 0.01);
  const back = keepLayout(up, project, total * 0.01, total);
  assert.deepStrictEqual(back.diffusers.map((q) => [q.x, q.y]), moved.diffusers.map((q) => [q.x, q.y]));
  for (const [i, q] of back.diffusers.entries()) assert(Math.abs(q.cfm - moved.diffusers[i].cfm) <= 1, `${q.cfm} ${moved.diffusers[i].cfm}`);
}
// ── a smaller room pulls its parts in
{
  const w = 22 * project.scale;
  const z = refitZone({ ...hall, points: hall.points.map((v, i) => (i % 2 ? v : Math.min(v, w))) }, project);
  for (const d of z.diffusers) assert(d.x > 0 && d.x < w, `${d.id} is outside`);
  for (const u of z.unitPositions!) assert(u.x > 0 && u.x < w);
}
console.log('hvacMoveParts: all tests passed');
