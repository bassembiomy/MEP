/** HVAC project file (.mephvac): project data and every level with its rooms and floor plan. */
import type { BoundingBox, DxfEntity, DxfLayerInfo, ProjectMetadata, Zone } from '../../store/projectStore';
import type { CadUnit } from './underlay';

export interface HvacLevel {
  id: string;
  name: string;
  /** Floor level above the project zero, m. */
  elevation: number;
  zones: Zone[];
  dxfEntities: DxfEntity[];
  dxfBoundingBox: BoundingBox | null;
  dxfLayers: Record<string, DxfLayerInfo>;
  /** Floor plan file and its drawing unit; `sure` is false when the unit was guessed. */
  underlay: { fileName: string; unit: CadUnit; sure: boolean; /** Boxes of the inserted blocks; absent in older files. */ blocks?: DxfEntity[] } | null;
}

export interface HvacProjectFile {
  project: ProjectMetadata;
  levels: HvacLevel[];
  activeLevelId: string;
}

const APP = 'mep-hvac';
const VERSION = 1;

export const emptyLevel = (id: string, name: string, elevation: number): HvacLevel => ({ id, name, elevation, zones: [], dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null });

export const serializeHvacProject = (p: HvacProjectFile): string => JSON.stringify({ app: APP, schemaVersion: VERSION, ...p });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numbers = (v: unknown, min: number): v is number[] => Array.isArray(v) && v.length >= min && v.length % 2 === 0 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

export function parseHvacProject(text: string): HvacProjectFile {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error('This is not an HVAC project file.');
  }
  if (!isObject(o) || o.app !== APP || typeof o.schemaVersion !== 'number') throw new Error('This is not an HVAC project file.');
  if (o.schemaVersion > VERSION) throw new Error('This project was saved by a newer version of the application. Update the application to open it.');
  const p = o.project;
  if (!isObject(p) || typeof p.name !== 'string' || (p.units !== 'metric' && p.units !== 'imperial') || ![p.scale, p.outdoorDb, p.indoorDb].every((n) => Number.isFinite(n)) || !((p.scale as number) > 0)) throw new Error('The project file is damaged: project data is missing.');
  if (!Array.isArray(o.levels) || o.levels.length === 0) throw new Error('The project file is damaged: levels are missing.');
  const levels = o.levels.map((l: unknown, i): HvacLevel => {
    if (!isObject(l) || typeof l.id !== 'string' || !Array.isArray(l.zones)) throw new Error(`The project file is damaged: level ${i + 1} cannot be read.`);
    const zones = l.zones.map((z: unknown): Zone => {
      if (!isObject(z) || typeof z.id !== 'string' || !numbers(z.points, 6)) throw new Error(`The project file is damaged: a room of level ${i + 1} cannot be read.`);
      return { ...z, name: String(z.name ?? 'Room'), diffusers: Array.isArray(z.diffusers) ? z.diffusers : [], ducts: Array.isArray(z.ducts) ? z.ducts : [] } as unknown as Zone;
    });
    return {
      ...emptyLevel(l.id, String(l.name ?? `Level ${i + 1}`), Number.isFinite(l.elevation) ? (l.elevation as number) : 0),
      zones,
      dxfEntities: Array.isArray(l.dxfEntities) ? (l.dxfEntities as DxfEntity[]) : [],
      dxfBoundingBox: isObject(l.dxfBoundingBox) ? (l.dxfBoundingBox as unknown as BoundingBox) : null,
      dxfLayers: isObject(l.dxfLayers) ? (l.dxfLayers as Record<string, DxfLayerInfo>) : {},
      underlay: isObject(l.underlay) ? (l.underlay as unknown as HvacLevel['underlay']) : null
    };
  });
  if (new Set(levels.map((l) => l.id)).size !== levels.length) throw new Error('The project file is damaged: two levels have the same id.');
  const active = levels.some((l) => l.id === o.activeLevelId) ? (o.activeLevelId as string) : levels[0].id;
  return { project: p as unknown as ProjectMetadata, levels, activeLevelId: active };
}
