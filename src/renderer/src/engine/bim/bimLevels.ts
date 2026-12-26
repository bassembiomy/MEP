/** Levels of the building model and the height that each service gets above the ceiling. */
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
  /** Decisions of the coordinator by clash key. */
  review: Record<string, { status: ClashStatus; note?: string }>;
}
/** `z`: supply pipe, m. `dx`, `dy`: step to the side of all pipes on one vertical or horizontal line of the plan, m, by its place on the plan. `turn`: the connection of a unit runs along y first. */
export interface ChwRoute { z: number; dx: Record<string, number>; dy: Record<string, number>; turn: boolean }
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

const near = <T,>(list: readonly T[], z: (t: T) => number, elev: number): T | undefined => {
  const best = list.reduce<T | undefined>((b, t) => (b === undefined || Math.abs(z(t) - elev) < Math.abs(z(b) - elev) ? t : b), undefined);
  return best !== undefined && Math.abs(z(best) - elev) <= 1 ? best : undefined;
};

/** Levels taken from the projects: the discipline with most levels leads, the others are matched by elevation. */
export function levelsFromProjects(s: BimSources): BimLevel[] {
  const sets = [hvacUsed(s) ? hvacRows(s) : [], fireUsed(s) ? fireRows(s) : [], plumbingUsed(s) ? plRows(s) : []];
  const rows = sets.reduce((a, b) => (b.length > a.length ? b : a));
  return linkLevels((rows.length ? rows : hvacRows(s)).map((r, i) => ({
    id: `BL-${i + 1}`, name: r.name, elev: r3(r.elev), height: r3(r.height), slab: 0.2, beam: r.roof || r.height < 3.3 ? 0 : 0.4, ceiling: r.roof || /garage|basement|parking|roof/i.test(r.name) ? null : r3(Math.min(2.6, r.height - 0.65)),
    hvac: null, fire: null, plumbing: null, order: [...BANDS], fixed: {}
  })), s);
}
/** Matches the levels of the disciplines again after the elevations changed. */
export function linkLevels(levels: BimLevel[], s: BimSources): BimLevel[] {
  return levels.map((l) => ({
    ...l,
    hvac: near(s.hvac.levels, (q) => q.elevation, l.elev)?.id ?? null,
    fire: near(s.fire.levels, (q) => q.elevationM, l.elev)?.id ?? null,
    plumbing: near(s.plumbing.design.storeys, (q) => q.z, l.elev)?.index ?? null
  }));
}
/** Links made earlier stay when heights change. A deleted level loses its link, a new one is linked by its elevation. '' and -1 = the user wants none. */
export function keepLinks(levels: BimLevel[], s: BimSources): BimLevel[] {
  const auto = linkLevels(levels, s);
  const has = { hvac: new Set(s.hvac.levels.map((l) => l.id)), fire: new Set(s.fire.levels.map((l) => l.id)) };
  const storeys = new Set(s.plumbing.design.storeys.map((q) => q.index));
  const used = { hvac: new Set(levels.map((l) => l.hvac)), fire: new Set(levels.map((l) => l.fire)), plumbing: new Set(levels.map((l) => l.plumbing)) };
  return levels.map((l, i) => {
    const pick = (k: 'hvac' | 'fire'): string | null => (l[k] === '' || (l[k] && has[k].has(l[k]!)) ? l[k] : used[k].has(auto[i][k]) ? null : auto[i][k]);
    const plumbing = l.plumbing === -1 || (l.plumbing !== null && storeys.has(l.plumbing)) ? l.plumbing : used.plumbing.has(auto[i].plumbing) ? null : auto[i].plumbing;
    return { ...l, hvac: pick('hvac'), fire: pick('fire'), plumbing };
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
