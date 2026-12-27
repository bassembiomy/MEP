/** Defaults, fixture blocks and the .mepplumb project file. */
import { readPricing } from '../pricing/servicePricing';
import { FIXTURES, LITRES, PUBLIC } from './codes';
import { TANK_MATERIALS } from './plantRoom';
import type { Fixture, FixtureType, Occupancy, PlLevel, PlSettings, PlSite, PlumbingProject, Point, TankMaterial } from './plTypes';

export const PLUMBING_FORMAT = 'mep-plumbing-project';

export const defaultSettings = (occ: Occupancy = 'residential'): PlSettings => ({
  supply: 'roof-tank', hot: occ === 'hotel' || occ === 'hospital' ? 'central' : 'local', drainage: 'single', tables: 'IPC', pipe: 'ppr',
  litresPerPerson: LITRES[occ], storageDays: 1, roofShare: 1 / 3, roofTankStand: 1, fireReserveM3: 0, fillHours: 4, maxStaticBar: 5,
  coldVelocity: 2, hotVelocity: 1.5, coldTemp: 20, hotTemp: 60, rainfall: 50, roofDrainArea: 150, garageDrainArea: 150, garageFlow: 5, rampArea: 0,
  siteLevel: -0.15, sewerInvert: -2.5, sewerSlope: 1
});

const uid = (): string => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `p${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`);
export { uid as plId };

export function newLevel(name: string, o: Partial<PlLevel> = {}): PlLevel {
  return { id: uid(), name, floorToFloor: 3, below: false, use: 'occupied', count: 1, people: 0, publicUse: false, areaM2: 0, fixtures: [], guides: [], quantities: {}, underlay: null, ...o };
}

export function newProject(occ: Occupancy = 'residential'): PlumbingProject {
  const publicUse = PUBLIC[occ];
  return {
    name: 'New Project', number: '', designer: '', location: '', code: 'IPC', occupancy: occ, settings: defaultSettings(occ),
    levels: [newLevel('Ground Floor', { publicUse }), newLevel('Typical Floor', { count: 5, publicUse }), newLevel('Roof', { use: 'roof', areaM2: 300 })],
    shafts: [], site: { chambers: [], sewer: null, groundTank: null, roofTank: null, sump: null }
  };
}

export interface BlockItem { type: FixtureType; x: number; y: number; rot: number }
export interface FixtureBlock { id: string; label: string; w: number; h: number; items: BlockItem[] }
/** Groups placed with one click; the wall that carries the pipes is at y = 0. */
export const FIXTURE_BLOCKS: FixtureBlock[] = [
  { id: 'bathroom', label: 'Bathroom', w: 2.4, h: 1.8, items: [
    { type: 'lav', x: 0.4, y: 0.23, rot: 0 }, { type: 'wc', x: 1.05, y: 0.34, rot: 0 }, { type: 'shower', x: 1.9, y: 0.45, rot: 0 }, { type: 'fd', x: 1.05, y: 1.2, rot: 0 }, { type: 'heater', x: 0.4, y: 1.4, rot: 270 }] },
  { id: 'master', label: 'Large bathroom', w: 3.6, h: 2, items: [
    { type: 'lav', x: 0.4, y: 0.23, rot: 0 }, { type: 'bidet', x: 1, y: 0.28, rot: 0 }, { type: 'wc', x: 1.5, y: 0.34, rot: 0 }, { type: 'bath', x: 2.7, y: 0.38, rot: 0 }, { type: 'fd', x: 1.5, y: 1.3, rot: 0 }, { type: 'heater', x: 0.4, y: 1.5, rot: 270 }] },
  { id: 'kitchen', label: 'Kitchen', w: 2.6, h: 1, items: [
    { type: 'sink', x: 0.5, y: 0.25, rot: 0 }, { type: 'dw', x: 1.3, y: 0.3, rot: 0 }, { type: 'wm', x: 2, y: 0.3, rot: 0 }] },
  { id: 'toilets', label: 'Public toilets', w: 6.4, h: 2, items: [
    { type: 'wc', x: 0.5, y: 0.34, rot: 0 }, { type: 'wc', x: 1.5, y: 0.34, rot: 0 }, { type: 'wc', x: 2.5, y: 0.34, rot: 0 }, { type: 'urinal', x: 3.4, y: 0.17, rot: 0 }, { type: 'urinal', x: 4.1, y: 0.17, rot: 0 },
    { type: 'lav', x: 4.9, y: 0.23, rot: 0 }, { type: 'lav', x: 5.7, y: 0.23, rot: 0 }, { type: 'fd', x: 2.5, y: 1.4, rot: 0 }, { type: 'fd', x: 4.9, y: 1.2, rot: 0 }] }
];

/** Fixtures of a block with its pipe wall at (x, y), turned by rot. */
export function placeBlock(b: FixtureBlock, x: number, y: number, rot: number): Fixture[] {
  const a = (rot * Math.PI) / 180;
  return b.items.map((i) => {
    const u = i.x - b.w / 2;
    return { id: uid(), type: i.type, x: Math.round((x + u * Math.cos(a) - i.y * Math.sin(a)) * 1000) / 1000, y: Math.round((y + u * Math.sin(a) + i.y * Math.cos(a)) * 1000) / 1000, rot: (i.rot + rot) % 360 };
  });
}

export const serializePlumbing = (project: PlumbingProject): string => JSON.stringify({ format: PLUMBING_FORMAT, version: 1, project });

export function parsePlumbing(json: string): PlumbingProject {
  let raw: { format?: string; version?: number; project?: Partial<PlumbingProject> };
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('This file is not a plumbing project.');
  }
  if (raw?.format !== PLUMBING_FORMAT || !raw.project) throw new Error('This file is not a plumbing project.');
  if ((raw.version ?? 0) > 1) throw new Error('This project was saved by a newer version of the program.');
  const q = raw.project;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!Array.isArray(q.levels) || q.levels.length === 0 || !Array.isArray(q.shafts)) throw new Error('The project file is damaged: levels are missing.');
  const base = newProject(q.occupancy ?? 'residential');
  const settings = { ...base.settings } as Record<string, unknown>;
  for (const [k, v] of Object.entries(q.settings ?? {})) if (k in settings && typeof v === typeof settings[k] && (typeof v !== 'number' || num(v))) settings[k] = v;
  const levels = q.levels.map((l) => {
    const level = { ...newLevel('Level'), ...l };
    if (!num(level.floorToFloor) || !num(level.count) || !num(level.people) || !Array.isArray(level.fixtures) || level.fixtures.some((x) => !(x.type in FIXTURES) || !num(x.x) || !num(x.y))) throw new Error(`The project file is damaged: level "${level.name}".`);
    return level;
  });
  if (q.shafts.some((x) => !num(x.x) || !num(x.y))) throw new Error('The project file is damaged: shafts.');
  return { ...base, ...q, ...(q.pricing !== undefined ? { pricing: readPricing(q.pricing) } : {}), settings: settings as unknown as PlSettings, levels, shafts: q.shafts, site: readSite({ ...base.site, ...q.site }) };
}
/** Drops what a damaged file holds in the places of the plant. */
function readSite(s: PlSite): PlSite {
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const at = (q: unknown): Point | null => (q && typeof q === 'object' && num((q as Point).x) && num((q as Point).y) ? { x: (q as Point).x, y: (q as Point).y } : null);
  const plant: PlSite['plant'] = {};
  for (const k of ['ground', 'roof'] as const) {
    const c = s.plant?.[k];
    if (!c || typeof c !== 'object') continue;
    plant[k] = {
      outline: Array.isArray(c.outline) && c.outline.length >= 6 && c.outline.length % 2 === 0 && c.outline.every(num) ? c.outline : null,
      levelId: typeof c.levelId === 'string' ? c.levelId : null, tank: at(c.tank), rot: c.rot === 0 || c.rot === 90 ? c.rot : null,
      material: TANK_MATERIALS.includes(c.material as TankMaterial) ? c.material! : 'reinforced-concrete', depth: num(c.depth) && c.depth > 0 ? c.depth : null, buried: c.buried === true
    };
  }
  const leaders = Object.fromEntries(Object.entries(s.leaders ?? {}).flatMap(([id, q]) => { const v = at(q); return v ? [[id, v]] : []; }));
  return { ...s, chambers: (Array.isArray(s.chambers) ? s.chambers : []).filter((q) => at(q)), sewer: at(s.sewer), groundTank: at(s.groundTank), roofTank: at(s.roofTank), sump: at(s.sump), plant, leaders, interceptor: at(s.interceptor), outfall: at(s.outfall) };
}
