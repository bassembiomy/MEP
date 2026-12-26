/** Chillers, pumps and pipes of the plant in plan, metres from the plant point; y grows down like the canvas. Footprints are typical. */
import type { ChwDesign, UnitSize } from './chwDesign';

export interface Block { tag: string; x: number; y: number; w: number; d: number; h: number }
export interface PlantRun { service: 'supply' | 'return' | 'pump'; a: [number, number]; b: [number, number]; dn: 'main' | 'each' }
export interface PlantLayout { chillers: Block[]; pumps: Block[]; tank: Block; runs: PlantRun[]; /** Where the mains from the riser arrive, on the riser side. */ entry: number; half: number }

/** Typical sizes, m, until the data of the selected products is entered. */
export const typicalChiller = (kw: number): UnitSize => (kw >= 150 ? { w: 2.25, d: 1.4 + kw * 0.008, h: 2.4 } : { w: 1.2, d: 1.4 + kw * 0.01, h: 1.8 });
export const TYPICAL_PUMP: UnitSize = { w: 0.5, d: 0.9, h: 0.75 };

/** Clear way between chillers, m. */
const WAY = 1.5;
export function plantLayout(d: ChwDesign): PlantLayout {
  const { w, d: len, h } = d.settings.chillerSize ?? typicalChiller(d.chillerKw);
  const ps = d.settings.pumpSize ?? TYPICAL_PUMP;
  // the pumps start 1.3 m from the plant line; the return header runs behind them
  const back = 1.3 + ps.d;
  const header = back + 0.5;
  const port = Math.min(0.35, w * 0.3);
  const n = d.chillersTotal;
  const chillers = Array.from({ length: n }, (_, i): Block => ({ tag: `CH-${i + 1}`, x: (i - (n - 1) / 2) * (w + WAY), y: -1.2 - len / 2, w, d: len, h }));
  const p = d.pumps.total;
  const step = Math.max(1.2, 0.8 + d.pumps.motorKw * 0.01, ps.w + 0.7);
  const pumps = Array.from({ length: p }, (_, i): Block => ({ tag: `CHWP-${i + 1}`, x: (i - (p - 1) / 2) * step, y: 1.3 + ps.d / 2, ...ps }));
  const half = Math.max(chillers[n - 1].x + port + 0.35, pumps[p - 1].x + 0.3);
  const side = d.riser.x <= d.plant.x ? -1 : 1;
  const entry = side * (half + 0.9);
  const tank: Block = { tag: 'ET-1', x: -side * (half + 0.9), y: header, w: 0.6, d: 0.6, h: 1.2 };
  const runs: PlantRun[] = [
    { service: 'supply', a: [entry, 0], b: [-side * half, 0], dn: 'main' },
    { service: 'return', a: [entry, 0], b: [entry, header], dn: 'main' },
    { service: 'return', a: [entry, header], b: [tank.x, header], dn: 'main' },
    { service: 'pump', a: [-half, 0.8], b: [half, 0.8], dn: 'main' },
    ...chillers.flatMap((c): PlantRun[] => [{ service: 'supply', a: [c.x - port, 0], b: [c.x - port, -1.2], dn: 'each' }, { service: 'pump', a: [c.x + port, 0.8], b: [c.x + port, -1.2], dn: 'each' }]),
    ...pumps.flatMap((c): PlantRun[] => [{ service: 'return', a: [c.x, header], b: [c.x, back], dn: 'each' }, { service: 'pump', a: [c.x, 0.8], b: [c.x, 1.3], dn: 'each' }])
  ];
  return { chillers, pumps, tank, runs, entry, half };
}
