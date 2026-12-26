/** One floor plan for all disciplines: metres, y down, the corner of the plan at zero. */
import type { DxfEntity } from '../../store/projectStore';
import { type BimSources, type DiscKey } from '../bim/bimLevels';
import { type CadUnit, guessCadUnit, mapPlan, placeUnderlay } from '../hvacProject/underlay';
import { FT_PER_M, pixelsPerFoot } from '../units';

export interface FloorPlan { fileName: string; unit: CadUnit; /** False when the unit of the file was guessed. */ sure: boolean; entities: DxfEntity[]; blocks?: DxfEntity[]; w: number; h: number }

export const pxPerMetre = (s: Pick<BimSources, 'hvac'>): number => pixelsPerFoot(s.hvac.project) * FT_PER_M;

/** Limits of a drawing, as the DXF reader takes them. */
export function drawingBox(entities: readonly DxfEntity[]): { minX: number; minY: number; maxX: number; maxY: number } {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (x: number, y: number): void => { b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x); b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y); };
  for (const e of entities) {
    for (let i = 0; i + 1 < (e.points?.length ?? 0); i += 2) add(e.points![i], e.points![i + 1]);
    if (e.x !== undefined && e.y !== undefined) { const r = e.radius ?? 0; add(e.x - r, e.y - r); add(e.x + r, e.y + r); }
  }
  return Number.isFinite(b.minX) ? b : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

export function planFromFile(parsed: { entities: DxfEntity[]; blocks?: DxfEntity[]; bbox: { minX: number; minY: number; maxX: number; maxY: number }; insUnits: number | null }, fileName: string): FloorPlan {
  if (!parsed.entities.length) throw new Error('The file has no lines to show.');
  const { unit, sure } = guessCadUnit(parsed.insUnits, parsed.bbox);
  const at = placeUnderlay(parsed.entities, parsed.bbox, unit, 1);
  return { fileName, unit, sure, entities: at.entities, blocks: parsed.blocks && placeUnderlay(parsed.blocks, parsed.bbox, unit, 1).entities, w: at.bbox.maxX, h: at.bbox.maxY };
}

/** The plan that a discipline shows on one of its levels; `level` is the level id. */
export function planOf(s: BimSources, d: DiscKey, level: string): FloorPlan | null {
  if (d === 'fire') {
    const l = s.fire.levels.find((q) => q.id === level);
    const g = l?.drawing ?? s.fire.levels.find((q) => q.id === l?.typicalOf)?.drawing;
    if (!g) return null;
    const [b, k] = [drawingBox(g.entities), g.metresPerUnit];
    const put = (e: readonly DxfEntity[]): DxfEntity[] => mapPlan(e, k, -k, -b.minX * k, b.maxY * k);
    return { fileName: g.fileName, unit: 'mm', sure: g.scaleSource !== 'assumed', entities: put(g.entities), blocks: g.blocks && put(g.blocks), w: (b.maxX - b.minX) * k, h: (b.maxY - b.minY) * k };
  }
  if (d === 'hvac') {
    const l = s.hvac.levels.find((q) => q.id === level);
    if (!l?.underlay || !l.dxfBoundingBox) return null;
    const [b, k] = [l.dxfBoundingBox, 1 / pxPerMetre(s)];
    const put = (e: readonly DxfEntity[]): DxfEntity[] => mapPlan(e, k, k, -b.minX * k, -b.minY * k);
    return { fileName: l.underlay.fileName, unit: l.underlay.unit, sure: l.underlay.sure, entities: put(l.dxfEntities), blocks: l.underlay.blocks && put(l.underlay.blocks), w: (b.maxX - b.minX) * k, h: (b.maxY - b.minY) * k };
  }
  const u = s.plumbing.project.levels.find((q) => q.id === level)?.underlay;
  if (!u) return null;
  const put = (e: readonly DxfEntity[]): DxfEntity[] => mapPlan(e, 1, 1, -u.bbox.minX, -u.bbox.minY);
  return { fileName: u.fileName, unit: u.unit, sure: u.sure, entities: put(u.entities), blocks: u.blocks && put(u.blocks), w: u.bbox.maxX - u.bbox.minX, h: u.bbox.maxY - u.bbox.minY };
}
