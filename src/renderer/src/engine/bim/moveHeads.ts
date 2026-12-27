/** Sprinklers that meet other services: the head moves along its branch line, or the whole line moves aside, within the spacing rules of NFPA 13 that the fire module checks. */
import { isPointInPolygon } from '../geometry';
import { standpipeAnchor } from '../fireProtection/riser/riserPlanOverlay';
import type { BimSources } from './bimLevels';
import type { BimElement, V2 } from './bimTypes';
import { blockedBy, deflectorOf, sprayBlocks } from './spray';
import type { Clash } from './clash';
import { PlacedParts } from './clash';
import { rod } from './bimTypes';
import { generateFloorPiping } from '../fireProtection/floor/floorPiping';
import { checkRoomHeads, headRulesFor, roomFrame } from '../fireProtection/floor/sprinklerLayout';
import type { FireProject, Level, Room } from '../fireProtection/project/fireProjectTypes';
import { riserProjectFinishedHook } from '../fireProtection/riser/systemRiser';

type Fire = BimSources['fire'];
type ToWorld = (x: number, y: number) => V2;
/** Heads this close to one line are fed by one branch line, m. */
const LINE = 0.05;

const rulesOf = (p: Fire, l: Level, r: Room): ReturnType<typeof headRulesFor> => { const s = l.systems.find((q) => q.id === r.systemId); return headRulesFor(r, s?.kind === 'sprinkler' ? s.systemType : null, p.settings); };

/** The project with some heads of a room moved and the floor piping designed again; null when a rule of NFPA 13 is broken or the floor valve pressure no longer does. */
export function withHeadsMoved(p: FireProject, levelId: string, roomId: string, to: ReadonlyMap<string, { x: number; y: number }>): FireProject | null {
  const l = p.levels.find((q) => q.id === levelId);
  const r = l?.rooms.find((q) => q.id === roomId);
  if (!l || !r || !l.generated.floorPiping) return null;
  const sprinklers = r.sprinklers.map((h) => { const q = to.get(h.id); return q ? { ...h, ...q, manual: true } : h; });
  const mpu = l.drawing?.metresPerUnit ?? 0.001;
  const rules = rulesOf(p, l, r);
  const had = new Set(checkRoomHeads(r, r.sprinklers, mpu, rules).map((v) => v.code));
  if (checkRoomHeads(r, sprinklers, mpu, rules).some((v) => !had.has(v.code))) return null;
  const set = (over: Partial<Level>): FireProject => ({ ...p, levels: p.levels.map((q) => (q.id === levelId ? { ...q, ...over } : q)) });
  const rooms = l.rooms.map((q) => (q.id === roomId ? { ...q, sprinklers } : q));
  let floorPiping: ReturnType<typeof generateFloorPiping>;
  try { floorPiping = generateFloorPiping(set({ rooms }), levelId); } catch { return null; }
  const was = l.generated.floorPiping;
  if (floorPiping.systems.some((s) => { const q = was.systems.find((v) => v.systemId === s.systemId); return (q?.calc.passes ?? true) && !s.calc.passes || (s.routing?.unreached.length ?? 0) > (q?.routing?.unreached.length ?? 0); })) return null;
  return set({ rooms, generated: { ...l.generated, floorPiping } });
}

/** The riser and pump design of a finished project follow the new floors. */
export const settled = (p: FireProject): FireProject => (p.status === 'finished' ? riserProjectFinishedHook(p) || p : p);

/** Number of sprinklers that stand elsewhere than before. */
export const headsMoved = (a: FireProject, b: FireProject): number => { const was = new Map(a.levels.flatMap((l) => l.rooms.flatMap((r) => r.sprinklers.map((h) => [`${l.id}/${h.id}`, h] as const)))); return b.levels.reduce((n, l) => n + l.rooms.reduce((m, r) => m + r.sprinklers.filter((h) => { const q = was.get(`${l.id}/${h.id}`); return q && (q.x !== h.x || q.y !== h.y); }).length, 0), 0); };

export interface HeadJob { levelId: string; roomId: string; key: string; /** Those with a free spray and no pipe in the way first, then the nearest. */ tries: { d: number; /** Pipes stand there that can step aside. */ pipes: boolean; dry: boolean; to: Map<string, { x: number; y: number }> }[] }

/** Water pipes under pressure find a way round a sprinkler; ducts and drains do not. */
export const stepsAside = (e: BimElement): boolean => ['pipe', 'pipe-fitting'].includes(e.cat) && ['COLD-WATER', 'HOT-WATER', 'CHILLED-WATER'].includes(e.system);
/** What can move for a clash of a sprinkler, its drop or its branch line; null when nothing of it can. */
export function headJob(p: Fire, c: Clash, elements: readonly BimElement[], levels: readonly { id: string; fire: string | null; elev?: number }[], place: (id: string) => ToWorld, /** Branch lines move too. */ lines: boolean): HeadJob | null {
  const e = c.a.disc === 'FIRE' ? c.a : c.b;
  const o = e === c.a ? c.b : c.a;
  if (e.disc !== 'FIRE' || o.disc === 'FIRE' || e.system !== 'SPRINKLER' || !['sprinkler', 'pipe', 'pipe-fitting'].includes(e.cat)) return null;
  const id = levels.find((l) => l.id === e.levelId)?.fire;
  const shown = p.levels.find((l) => l.id === id);
  const l = shown?.typicalOf ? p.levels.find((q) => q.id === shown.typicalOf) : shown;
  const q = e.parts[0];
  if (!id || !l || q.k !== 'rod') return null;
  const at = place(id);
  const mpu = l.drawing?.metresPerUnit ?? 0.001;
  const heads = l.rooms.filter((r) => r.protection === 'sprinkler').flatMap((r) => r.sprinklers.map((h) => ({ r, h, w: at(h.x, h.y) })));
  const run: V2 = [q.b[0] - q.a[0], q.b[1] - q.a[1]];
  const len = Math.hypot(...run);
  let near = heads.filter((h) => Math.hypot(h.w[0] - q.a[0], h.w[1] - q.a[1]) < 0.12)[0];
  const flat = len > 0.12;
  if (flat || !near) {
    if (!lines || !flat) return null;
    const mid: V2 = [(q.a[0] + q.b[0]) / 2, (q.a[1] + q.b[1]) / 2];
    near = heads.filter((h) => Math.abs((h.w[0] - q.a[0]) * run[1] - (h.w[1] - q.a[1]) * run[0]) / len < LINE).sort((a, b) => Math.hypot(a.w[0] - mid[0], a.w[1] - mid[1]) - Math.hypot(b.w[0] - mid[0], b.w[1] - mid[1]))[0];
    if (!near) return null;
  }
  const { r, h } = near;
  // the direction of the branch line at the head, on the drawing
  const a = roomFrame(r.polygon, mpu).angleRad;
  const axes: V2[] = [[Math.cos(a), Math.sin(a)], [-Math.sin(a), Math.cos(a)]];
  const nodes = new Map((l.generated.floorPiping?.systems ?? []).flatMap((s) => s.nodes.map((n) => [n.id, n] as const)));
  const pull: V2 = [0, 0];
  for (const s of (l.generated.floorPiping?.systems ?? []).flatMap((v) => v.segments)) {
    const [f, t] = [nodes.get(s.from), nodes.get(s.to)];
    if (s.role !== 'branch' || !f || !t || ![f, t].some((n) => Math.hypot(n.x - h.x, n.y - h.y) * mpu < 0.02)) continue;
    axes.forEach((v, i) => { pull[i] += Math.abs((t.x - f.x) * v[0] + (t.y - f.y) * v[1]); });
  }
  const [along, across] = pull[1] > pull[0] ? [axes[1], axes[0]] : axes;
  const row = r.sprinklers.filter((v) => Math.abs((v.x - h.x) * across[0] + (v.y - h.y) * across[1]) * mpu < LINE);
  const moved = (list: typeof row, v: V2, d: number): Map<string, { x: number; y: number }> => new Map(list.map((s) => [s.id, { x: s.x + (v[0] * d) / mpu, y: s.y + (v[1] * d) / mpu }]));
  const z = Math.max(...elements.filter((s) => s.system === 'SPRINKLER' && s.levelId === e.levelId && s.cat === 'pipe').map((s) => (s.parts[0].k === 'rod' ? s.parts[0].a[2] : -Infinity)), q.a[2]);
  const low = Math.min(...elements.filter((s) => s.cat === 'sprinkler' && s.levelId === e.levelId).flatMap((s) => (s.parts[0].k === 'rod' ? [s.parts[0].b[2] - 0.05] : [])), z - 0.1);
  const bodies = elements.filter((s) => s.disc !== 'FIRE' && s.cat !== 'wall' && s.cat !== 'slab');
  const others = new PlacedParts(bodies.filter((s) => !stepsAside(s)), 0.04);
  const water = new PlacedParts(bodies.filter(stepsAside), 0.04);
  const blocks = sprayBlocks(elements.filter((s) => s.levelId === e.levelId));
  const deflectors = elements.filter((s) => s.cat === 'sprinkler' && s.levelId === e.levelId).map(deflectorOf);
  const deflector = deflectors.length ? Math.min(...deflectors) : low;
  const floor = levels.find((v) => v.id === e.levelId)?.elev ?? -Infinity;
  const tries: HeadJob['tries'] = [];
  for (let i = 1; i <= 12; i++) for (const s of [1, -1]) for (const [list, v] of [...(flat ? [] : [[[h], along]]), [row, across]] as [typeof row, V2][]) {
    const to = moved(list, v, (s * i) / 10);
    const column = [...to.values()].map((n, k): BimElement => { const w = at(n.x, n.y); return { ...e, id: `t${k}`, nets: [], parts: [rod([...w, z], [...w, low], 0.035)] }; });
    if (!others.count(column, false, 1)) tries.push({ d: i, pipes: !!water.count(column, false, 1), dry: [...to.values()].some((n) => blockedBy(at(n.x, n.y), deflector, floor, blocks)), to });
  }
  tries.sort((p, q) => Number(p.dry) - Number(q.dry) || Number(p.pipes) - Number(q.pipes) || p.d - q.d);
  return tries.length ? { levelId: l.id, roomId: r.id, key: `${l.id}/${r.id}/${flat ? 'line' : ''}${h.id}`, tries } : null;
}

/** The standpipe of a stair moved by some metres on every floor, as long as it stays in the stair. */
export function withStandpipeMoved(p: FireProject, tag: string, x: number, y: number): FireProject | null {
  let ok = true;
  const levels = p.levels.map((l) => (!l.stairAreas.some((s) => s.tag === tag) ? l : { ...l, stairAreas: l.stairAreas.map((s) => {
    if (s.tag !== tag) return s;
    const had = s.pipeShift ?? { x: 0, y: 0 };
    const moved = { ...s, pipeShift: { x: Math.round((had.x + x) * 1000) / 1000, y: Math.round((had.y + y) * 1000) / 1000 } };
    const at = standpipeAnchor(l, moved);
    ok = ok && isPointInPolygon(at.x, at.y, s.polygon);
    return moved;
  }) }));
  return ok ? { ...p, levels } : null;
}
export const standpipesMoved = (a: FireProject, b: FireProject): number => new Set(b.levels.flatMap((l) => l.stairAreas.filter((s) => { const was = a.levels.find((q) => q.id === l.id)?.stairAreas.find((q) => q.id === s.id); return was && (was.pipeShift?.x !== s.pipeShift?.x || was.pipeShift?.y !== s.pipeShift?.y); }).map((s) => s.tag))).size;
