/** Building file (.mepbim): the three project files as they are, and the settings of the model. */
import type { BimSettings } from './bimLevels';
import { BANDS } from './bimTypes';

export interface BimFile { settings: BimSettings; hvac: string; fire: string; plumbing: string }
const FORMAT = 'mep-building';
export const serializeBimFile = (f: BimFile): string => JSON.stringify({ format: FORMAT, version: 1, settings: f.settings, hvac: JSON.parse(f.hvac), fire: JSON.parse(f.fire), plumbing: JSON.parse(f.plumbing) });

export function parseBimFile(json: string): BimFile {
  let o: Record<string, unknown>;
  try { o = JSON.parse(json); } catch { throw new Error('This is not a building file: it cannot be read as JSON.'); }
  if (o?.format !== FORMAT || !o.hvac || !o.fire || !o.plumbing) throw new Error('This is not a building file (.mepbim).');
  if (Number(o.version) > 1) throw new Error('The file was saved by a newer version of the program.');
  const s = (o.settings ?? {}) as Partial<BimSettings>;
  const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const move = (v: { x?: unknown; y?: unknown } | undefined): { x: number; y: number } => ({ x: num(v?.x, 0, -1e5, 1e5), y: num(v?.y, 0, -1e5, 1e5) });
  const levels = (Array.isArray(s.levels) ? s.levels : []).filter((l) => l && typeof l.id === 'string').map((l) => ({
    ...l, name: String(l.name ?? 'Level'), elev: num(l.elev, 0, -500, 2000), height: num(l.height, 3.5, 1.5, 50), slab: num(l.slab, 0.2, 0.05, 2), beam: num(l.beam, 0, 0, 3),
    ceiling: typeof l.ceiling === 'number' ? num(l.ceiling, 2.6, 1.5, 50) : null, order: Array.isArray(l.order) ? l.order.filter((b) => BANDS.includes(b)) : [...BANDS], fixed: l.fixed ?? {}
  }));
  return {
    settings: { levels, shift: { hvac: move(s.shift?.hvac), fire: move(s.shift?.fire), plumbing: move(s.shift?.plumbing) }, clearance: num(s.clearance, 0.025, 0, 0.5), supports: s.supports !== false, offsets: s.offsets ?? {}, review: s.review ?? {}, ...(Array.isArray(s.leftOut) ? { leftOut: s.leftOut.map(String) } : {}) },
    hvac: JSON.stringify(o.hvac), fire: JSON.stringify(o.fire), plumbing: JSON.stringify(o.plumbing)
  };
}
