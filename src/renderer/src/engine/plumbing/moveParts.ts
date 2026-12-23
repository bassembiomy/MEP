/** Moving parts of a plumbing project by hand: fixtures keep their back to the wall, line up with others and never stand on each other. */
import { polygonsOverlap } from '../fireProtection/project/levelGeometry';
import { FIXTURES } from './codes';
import { chamberPoints, plantPoint, sewerPoint } from './drainage';
import { plId } from './plumbingFile';
import type { Fixture, PlumbingProject, Point } from './plTypes';
import { snapToWall, type Seg } from './wallSnap';

export interface PlumbingMove {
  project: PlumbingProject;
  problem?: string;
  guides: { x?: number; y?: number };
}
export interface MoveHelp {
  walls: readonly Seg[];
  /** Pull towards other parts, m; 0 = free. */
  pull: number;
}
const PLANT = ['sewer', 'groundTank', 'roofTank', 'sump'] as const;
const FLAT = new Set(['fd', 'gd', 'rd']);
/** A fixture this near to a wall stands against it, m. */
const WALL_PULL = 0.25;
/** Fixtures may touch, within this much, m. */
const TOUCH = 0.005;
const SHAFT = { w: 0.7, d: 0.6 };
const mm = (v: number): number => Math.round(v * 1000) / 1000;
const grid = (v: number): number => Math.round(v * 20) / 20;

/** The project with stored chambers when one of the automatic ones is moved, and the ids under the new names. */
export function withOwnChambers(p: PlumbingProject, ids: readonly string[]): { project: PlumbingProject; ids: string[] } {
  if (!ids.some((id) => id.startsWith('auto-'))) return { project: p, ids: [...ids] };
  const names = new Map<string, string>();
  const chambers = chamberPoints(p).map((c) => {
    if (!c.id.startsWith('auto-')) return c;
    const id = plId();
    names.set(c.id, id);
    return { ...c, id };
  });
  return { project: { ...p, site: { ...p.site, chambers } }, ids: ids.map((id) => names.get(id) ?? id) };
}

const corners = (x: number, y: number, rot: number, w: number, d: number): number[] => {
  const a = (rot * Math.PI) / 180;
  const [hw, hd] = [w / 2 - TOUCH, d / 2 - TOUCH];
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].flatMap(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]);
};
const bodyOf = (f: Fixture): number[] => corners(f.x, f.y, f.rot, FIXTURES[f.type].w, FIXTURES[f.type].d);

/** The first pair that stands on each other because of the move. */
function newClash(before: PlumbingProject, after: PlumbingProject, levelId: string, ids: ReadonlySet<string>): string | null {
  const parts = (p: PlumbingProject): Map<string, { box: number[]; name: string }> => {
    const out = new Map<string, { box: number[]; name: string }>();
    // floor drains lie flat under other fixtures
    for (const f of p.levels.find((l) => l.id === levelId)?.fixtures ?? []) if (!FLAT.has(f.type)) out.set(f.id, { box: bodyOf(f), name: FIXTURES[f.type].label.toLowerCase() });
    for (const s of p.shafts) out.set(s.id, { box: corners(s.x, s.y, 0, SHAFT.w, SHAFT.d), name: `shaft ${s.tag}` });
    return out;
  };
  const was = parts(before);
  const now = parts(after);
  for (const id of ids) {
    const a = now.get(id);
    if (!a) continue;
    for (const [other, b] of now) {
      if (ids.has(other) || !polygonsOverlap(a.box, b.box)) continue;
      const [a0, b0] = [was.get(id), was.get(other)];
      if (a0 && b0 && polygonsOverlap(a0.box, b0.box)) continue;
      return `${a.name[0].toUpperCase()}${a.name.slice(1)} would stand on ${b.name}.`;
    }
  }
  return null;
}

/** One fixture at `to`: its back goes to a wall that is near, and it keeps its turn against the wall. */
function atWall(f: Fixture, to: Point, walls: readonly Seg[]): Fixture | null {
  const size = FIXTURES[f.type];
  const home = snapToWall(f, walls, Math.max(size.w, size.d) / 2 + 0.05);
  const turn = home ? (Math.round((f.rot - home.rot) / 90) * 90 + 720) % 360 : 0;
  const off = (turn % 180 ? size.w : size.d) / 2;
  const w = snapToWall(to, walls, off + WALL_PULL);
  if (!w) return null;
  const a = (w.rot * Math.PI) / 180;
  return { ...f, x: mm(w.x - off * Math.sin(a)), y: mm(w.y + off * Math.cos(a)), rot: Math.round(((w.rot + turn) % 360) * 10) / 10 };
}

/** Moves the parts by d (m). `project` is the one given when the place is refused. */
export function movePlumbing(p: PlumbingProject, levelId: string, idList: readonly string[], d: Point, help: MoveHelp): PlumbingMove {
  const ids = new Set(idList);
  const guides: PlumbingMove['guides'] = {};
  const level = p.levels.find((l) => l.id === levelId);
  const own = level?.fixtures.filter((f) => ids.has(f.id)) ?? [];
  const chambers = chamberPoints(p);
  let shift = help.pull ? { x: grid(d.x), y: grid(d.y) } : { ...d };
  let single: Fixture | null = null;
  if (help.pull && ids.size === 1 && own.length === 1 && !FLAT.has(own[0].type)) single = atWall(own[0], { x: own[0].x + d.x, y: own[0].y + d.y }, help.walls);
  if (single) shift = { x: single.x - own[0].x, y: single.y - own[0].y };
  else if (help.pull) {
    const lead: Point | undefined = own[0] ?? p.shafts.find((q) => ids.has(q.id)) ?? level?.guides.find((q) => ids.has(q.id)) ?? chambers.find((q) => ids.has(q.id));
    const others: Point[] = [...(level?.fixtures ?? []), ...p.shafts, ...(level?.guides ?? []), ...(lead && chambers.includes(lead as never) ? chambers : [])].filter((q) => !ids.has(q.id));
    if (lead)
      for (const k of ['x', 'y'] as const) {
        let best = help.pull;
        for (const q of others) {
          const off = Math.abs(q[k] - lead[k] - d[k]);
          if (off < best) { best = off; shift[k] = q[k] - lead[k]; guides[k] = q[k]; }
        }
      }
  }
  const m = <T extends Point & { id: string }>(q: T): T => (ids.has(q.id) ? { ...q, x: mm(q.x + shift.x), y: mm(q.y + shift.y) } : q);
  const site = { ...p.site };
  if (chambers.some((c) => ids.has(c.id))) site.chambers = chambers.map(m);
  for (const k of PLANT) {
    if (!ids.has(k)) continue;
    const at = k === 'sewer' ? sewerPoint(p) : plantPoint(p, k);
    site[k] = { x: mm(at.x + shift.x), y: mm(at.y + shift.y) };
  }
  const project: PlumbingProject = {
    ...p,
    site,
    shafts: p.shafts.map(m),
    levels: p.levels.map((l) => (l.id === levelId ? { ...l, fixtures: l.fixtures.map((f) => (single && f.id === single.id ? single : m(f))), guides: l.guides.map(m) } : l))
  };
  const problem = newClash(p, project, levelId, ids);
  return problem ? { project: p, problem, guides: {} } : { project, guides };
}
