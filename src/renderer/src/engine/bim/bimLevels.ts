/** Levels of the building model and the height that each service gets above the ceiling. */
import type { PipeEdge } from './pipeFamilies';
import type { ProjectMetadata } from '../../store/projectStore';
import type { HvacLevel } from '../hvacProject/hvacProjectFile';
import type { FireProject } from '../fireProtection/project/fireProjectTypes';
import type { PlumbingDesign, PlumbingProject } from '../plumbing/plTypes';
import { BANDS, type Band, type BandPlace, type BimLevel, type LevelZones } from './bimTypes';

export interface BimSources {
  hvac: { project: ProjectMetadata; levels: HvacLevel[] };
  fire: FireProject;
  plumbing: { project: PlumbingProject; design: PlumbingDesign };
}
export type DiscKey = 'hvac' | 'fire' | 'plumbing';
export interface Shift { x: number; y: number }
export interface BimSettings {
  levels: BimLevel[];
  /** Move of a whole discipline on the plan, m (x right, y up). */
  shift: Record<DiscKey, Shift>;
  /** Free gap between the insulated faces of two services, m. */
  clearance: number;
  supports: boolean;
  /** Offsets of pipes at crossings, by pipe id: from and to along the pipe, m, and the change of height, m. */
  offsets: Record<string, PipeOffset[]>;
  /** Route of the chilled water pipes that the offsets belong to, by HVAC level. */
  routes?: Record<string, ChwRoute>;
  /** Levels the user keeps out of the building: `hvac:id`, `fire:id`, `plumbing:level#storey`. */
  leftOut?: string[];
  /** Decisions of the coordinator by clash key. */
  review: Record<string, { status: ClashStatus; note?: string }>;
}
/** `z`: supply pipe, m. `dx`, `dy`: step to the side of all pipes on one vertical or horizontal line of the plan, m, by its place on the plan. `turn`: the connection of a unit runs along y first. */
export interface ChwRoute { z: number; dx: Record<string, number>; dy: Record<string, number>; turn: boolean; /** The pipes go up into the units from below, not beside them. */ under?: boolean; /** Pipes that found their own way, by line, with the nets each may touch. */ own?: Record<string, { edges: PipeEdge[]; nets: [string, string[]][] }> }
/** `side`: step to the left of the pipe direction on the plan, m. `xy`: step of a vertical pipe on the plan, m. */
export interface PipeOffset { from: number; to: number; dz: number; side?: number; xy?: [number, number] }
export type ClashStatus = 'new' | 'active' | 'reviewed' | 'approved' | 'resolved';

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
interface Row { name: string; elev: number; height: number; roof: boolean }

export const hvacUsed = (s: BimSources): boolean => s.hvac.levels.some((l) => l.zones.length > 0);
export const fireUsed = (s: BimSources): boolean => s.fire.levels.some((l) => l.rooms.length > 0 || l.generated.floorPiping);
export const plumbingUsed = (s: BimSources): boolean => s.plumbing.project.levels.some((l) => l.fixtures.length > 0);

const hvacRows = (s: BimSources): Row[] => s.hvac.levels.map((l, i, a) => ({ name: l.name, elev: l.elevation, height: a[i + 1] ? a[i + 1].elevation - l.elevation : i ? l.elevation - a[i - 1].elevation : 3.5, roof: false }));
const fireRows = (s: BimSources): Row[] => [...s.fire.levels].sort((a, b) => a.elevationM - b.elevationM).map((l) => ({ name: l.name, elev: l.elevationM, height: l.floorToFloorM, roof: l.isRoof }));
const plRows = (s: BimSources): Row[] => s.plumbing.design.storeys.map((q) => ({ name: q.label, elev: q.z, height: q.ftf, roof: q.use === 'roof' }));

/** Plumbing floors that somebody worked on; a new project starts with a template of floors. */
export const plumbingTouched = (s: Pick<BimSources, 'plumbing'>): boolean => {
  const p = s.plumbing.project;
  return p.shafts.length > 0 || p.levels.some((l) => l.fixtures.length > 0 || l.people > 0 || l.underlay !== null || l.guides.length > 0 || Object.keys(l.quantities).length > 0)
    || p.levels.map((l) => `${l.name}|${l.count}|${l.floorToFloor}`).join() !== 'Ground Floor|1|3,Typical Floor|5|3,Roof|1|3';
};
/** The disciplines whose floors are floors of the building. */
export function included(s: BimSources): Record<DiscKey, boolean> {
  const fire = s.fire.levels.length > 0;
  const plumbing = plumbingTouched(s);
  return { fire, plumbing, hvac: hvacUsed(s) || s.hvac.levels.length > 1 || s.hvac.levels.some((l) => l.underlay !== null) || (!fire && !plumbing) };
}

/** One floor of a discipline. */
export interface DiscLevel { key: string; name: string; elev: number; height: number; roof: boolean; plan: string | null }
export const storeyKey = (s: Pick<BimSources, 'plumbing'>, index: number): string | undefined => {
  const q = s.plumbing.design.storeys[index];
  return q && `${q.levelId}#${s.plumbing.design.storeys.slice(0, index).filter((o) => o.levelId === q.levelId).length}`;
};
export function discLevels(s: BimSources, d: DiscKey): DiscLevel[] {
  if (d === 'hvac') return hvacRows(s).map((r, i) => ({ ...r, key: s.hvac.levels[i].id, plan: s.hvac.levels[i].underlay?.fileName ?? null }));
  if (d === 'fire') return [...s.fire.levels].sort((a, b) => a.elevationM - b.elevationM).map((l, i) => ({ ...fireRows(s)[i], key: l.id, plan: l.drawing?.fileName ?? null }));
  const once = new Map(s.plumbing.project.levels.map((l) => [l.id, l.count === 1 ? l.underlay?.fileName ?? null : null]));
  return plRows(s).map((r, i) => ({ ...r, key: String(s.plumbing.design.storeys[i].index), plan: once.get(s.plumbing.design.storeys[i].levelId) ?? null }));
}
const DISCS: DiscKey[] = ['hvac', 'fire', 'plumbing'];
const plain = (name: string): string => name.toLowerCase().replace(/\b(floor|level|storey|fl|lvl)\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Finds the floor of each level: the same plan file first, when it is used on one floor only, then the elevation, then the name. */
function pair(rows: readonly { name: string; elev: number; plan: string | null }[], items: readonly DiscLevel[]): Map<number, DiscLevel> {
  const out = new Map<number, DiscLevel>();
  const left = new Set(items);
  const free = (): number[] => rows.map((_, i) => i).filter((i) => !out.has(i));
  const take = (i: number, q: DiscLevel): void => { out.set(i, q); left.delete(q); };
  const only = (key: (q: { name: string; plan: string | null }) => string | null): void => {
    for (const q of [...left]) {
      const k = key(q);
      if (!k || items.filter((o) => key(o) === k).length > 1) continue;
      const found = rows.flatMap((r, i) => (key(r) === k ? [i] : []));
      if (found.length === 1 && !out.has(found[0])) take(found[0], q);
    }
  };
  only((q) => q.plan);
  const gaps = free().flatMap((i) => [...left].map((q) => ({ i, q, d: Math.abs(rows[i].elev - q.elev) }))).filter((g) => g.d <= 1).sort((a, b) => a.d - b.d);
  for (const g of gaps) if (!out.has(g.i) && left.has(g.q)) take(g.i, g.q);
  only((q) => plain(q.name) || null);
  return out;
}

const blank = (r: { name: string; elev: number; height: number; roof: boolean }, id: string): BimLevel => ({
  id, name: r.name, elev: r3(r.elev), height: r3(r.height), slab: 0.2, beam: r.roof || r.height < 3.3 ? 0 : 0.4, ceiling: r.roof || /garage|basement|parking|roof/i.test(r.name) ? null : r3(Math.min(2.6, r.height - 0.65)),
  hvac: null, fire: null, plumbing: null, order: [...BANDS], fixed: {}
});
export const nextId = (levels: readonly BimLevel[]): string => `BL-${Math.max(0, ...levels.map((l) => Number(l.id.replace(/\D/g, '')) || 0)) + 1}`;

/** Floors of the building from the projects: the discipline with most levels leads, the levels of the others join their floor or make a new one. */
export function levelsFromProjects(s: BimSources): BimLevel[] {
  const used = [hvacUsed(s) ? hvacRows(s) : [], fireUsed(s) ? fireRows(s) : [], plumbingUsed(s) ? plRows(s) : []];
  const has = included(s);
  const sets = used.some((r) => r.length) ? used : [has.hvac ? hvacRows(s) : [], has.fire ? fireRows(s) : [], has.plumbing ? plRows(s) : []];
  const rows = sets.reduce((a, b) => (b.length > a.length ? b : a));
  return withMissing(linkLevels((rows.length ? rows : hvacRows(s)).map((r, i) => blank(r, `BL-${i + 1}`)), s), s);
}
/** Matches the levels of the disciplines again after the elevations changed. */
export function linkLevels(levels: BimLevel[], s: BimSources): BimLevel[] {
  const plans = levels.map((): string | null => null);
  const out = levels.map((l): BimLevel => ({ ...l, hvac: null, fire: null, plumbing: null, plumbingOn: undefined }));
  const has = included(s);
  const byName = DISCS.filter((d) => has[d]).map((d) => ({ d, items: discLevels(s, d) })).sort((a, b) => b.items.length - a.items.length);
  for (const { d, items } of byName) for (const [i, q] of pair(out.map((l, j) => ({ ...l, plan: plans[j] })), items)) {
    plans[i] ??= q.plan;
    if (d === 'plumbing') { out[i].plumbing = Number(q.key); out[i].plumbingOn = storeyKey(s, Number(q.key)); } else out[i][d] = q.key;
  }
  return out;
}
/** Adds the levels of the projects that no floor shows, each on its own floor. Levels the user has left out stay out. */
export function withMissing(levels: BimLevel[], s: BimSources, leftOut: readonly string[] = []): BimLevel[] {
  const has = included(s);
  const out = [...levels];
  for (const d of DISCS) if (has[d]) for (const q of discLevels(s, d)) {
    if (out.some((l) => String(l[d]) === q.key) || leftOut.includes(`${d}:${d === 'plumbing' ? storeyKey(s, Number(q.key)) : q.key}`)) continue;
    const l = blank(q, nextId(out));
    if (d === 'plumbing') { l.plumbing = Number(q.key); l.plumbingOn = storeyKey(s, Number(q.key)); } else l[d] = q.key;
    out.push(l);
  }
  return out.length === levels.length ? levels : out.sort((a, b) => a.elev - b.elev);
}
/** Links made earlier stay when heights change. A deleted level loses its link, a new one is linked by plan, elevation or name. '' and -1 = the user wants none. */
export function keepLinks(levels: BimLevel[], s: BimSources, leftOut: readonly string[] = []): BimLevel[] {
  const has = { hvac: new Set(s.hvac.levels.map((l) => l.id)), fire: new Set(s.fire.levels.map((l) => l.id)) };
  const storeys = s.plumbing.design.storeys;
  const byKey = new Map(storeys.map((q) => [storeyKey(s, q.index)!, q.index]));
  const kept = levels.map((l): BimLevel => {
    const plumbing = l.plumbing === -1 ? -1 : l.plumbingOn !== undefined ? byKey.get(l.plumbingOn) ?? null : l.plumbing !== null && storeys.some((q) => q.index === l.plumbing) ? l.plumbing : null;
    return { ...l, hvac: l.hvac === '' || has.hvac.has(l.hvac ?? '') ? l.hvac : null, fire: l.fire === '' || has.fire.has(l.fire ?? '') ? l.fire : null, plumbing, plumbingOn: plumbing === null || plumbing < 0 ? undefined : storeyKey(s, plumbing) };
  });
  const auto = linkLevels(levels, s).map((l) => ({ ...l, hvac: leftOut.includes(`hvac:${l.hvac}`) ? null : l.hvac, fire: leftOut.includes(`fire:${l.fire}`) ? null : l.fire, plumbing: leftOut.includes(`plumbing:${l.plumbingOn}`) ? null : l.plumbing }));
  const taken = { hvac: new Set(kept.map((l) => l.hvac)), fire: new Set(kept.map((l) => l.fire)), plumbing: new Set(kept.map((l) => l.plumbing)) };
  return kept.map((l, i) => {
    const plumbing = l.plumbing === null && !taken.plumbing.has(auto[i].plumbing) ? auto[i].plumbing : l.plumbing;
    return {
      ...l, plumbing, plumbingOn: plumbing === null || plumbing < 0 ? undefined : storeyKey(s, plumbing),
      hvac: l.hvac === null && !taken.hvac.has(auto[i].hvac) ? auto[i].hvac : l.hvac, fire: l.fire === null && !taken.fire.has(auto[i].fire) ? auto[i].fire : l.fire
    };
  });
}
/** Levels of a project with content that no level of the model shows. */
export function unlinked(levels: readonly BimLevel[], s: BimSources): string[] {
  const [h, f, p] = [new Set(levels.map((l) => l.hvac)), new Set(levels.map((l) => l.fire)), new Set(levels.map((l) => l.plumbing))];
  return [
    ...s.hvac.levels.filter((l) => l.zones.length > 0 && !h.has(l.id)).map((l) => `${l.name} (HVAC)`),
    ...(fireUsed(s) ? s.fire.levels.filter((l) => l.rooms.length > 0 && !f.has(l.id)).map((l) => `${l.name} (Fire)`) : []),
    ...(plumbingUsed(s) ? s.plumbing.design.storeys.filter((q) => !p.has(q.index)).map((q) => `${q.label} (Plumbing)`) : [])
  ];
}
/** New floor heights: the levels above move with them; the level at zero stays. */
export function setHeight(levels: readonly BimLevel[], id: string, height: number): BimLevel[] {
  const out = levels.map((l) => (l.id === id ? { ...l, height } : { ...l }));
  const zero = out.reduce((b, l, i) => (Math.abs(l.elev) < Math.abs(out[b].elev) ? i : b), 0);
  for (let i = zero + 1; i < out.length; i++) out[i].elev = r3(out[i - 1].elev + out[i - 1].height);
  for (let i = zero - 1; i >= 0; i--) out[i].elev = r3(out[i + 1].elev - out[i].height);
  return out;
}

const GAP = 0.05;
const SMALL: Band[] = ['sprinkler', 'water', 'refrigerant'];
/** Stacks the services from the beams down. `flat`: supply and return do not cross on this level and share one height. */
export function placeBands(l: BimLevel, depth: Partial<Record<Band, number>>, flat: boolean, clearance: number, drainDepth = 0): LevelZones {
  const soffit = l.elev + l.height - l.slab;
  const beamBottom = soffit - l.beam;
  const gap = Math.max(GAP, clearance);
  let z = beamBottom - gap;
  const bands: BandPlace[] = [];
  const order = [...l.order, ...BANDS.filter((b) => !l.order.includes(b))];
  for (const band of order) {
    const d = depth[band] ?? 0;
    if (!d) continue;
    // water pipes share the wet areas with the drains of the floor above and stay below them
    if (band === 'water' && drainDepth) z = Math.min(z, soffit - drainDepth - gap);
    const mate = flat && (band === 'supply' || band === 'return') ? bands.find((b) => b.band === (band === 'supply' ? 'return' : 'supply')) : undefined;
    const small = l.shared && !(band === 'water' && drainDepth) && SMALL.includes(band) ? bands.find((b) => SMALL.includes(b.band) && l.fixed[b.band] === undefined) : undefined;
    if (l.fixed[band] !== undefined) bands.push({ band, depth: d, z: l.elev + l.fixed[band]! });
    else if (mate) {
      // both hang from the same top; the deeper one sets the height
      const top = mate.z + mate.depth / 2;
      bands.push({ band, depth: d, z: top - d / 2 });
      z = Math.min(z, top - d - gap);
    } else if (small) {
      const top = small.z + small.depth / 2;
      bands.push({ band, depth: d, z: top - d / 2 });
      z = Math.min(z, top - d - gap);
    } else {
      bands.push({ band, depth: d, z: z - d / 2 });
      z -= d + gap;
    }
  }
  const low = Math.min(beamBottom, ...bands.map((b) => b.z - b.depth / 2));
  const ceiling = l.ceiling === null ? null : l.elev + l.ceiling;
  return { levelId: l.id, bands, soffit, beamBottom, ceiling, needed: r3(beamBottom - low + GAP), available: r3(beamBottom - (ceiling ?? l.elev + 2.1)) };
}
