/** Chillers, pumps and pipes of the plant in plan, metres from the plant point; y grows down like the canvas. Footprints are typical. */
import type { ChwDesign } from './chwDesign';

export interface Block { tag: string; x: number; y: number; w: number; d: number; h: number }
export interface PlantRun { service: 'supply' | 'return' | 'pump'; a: [number, number]; b: [number, number]; dn: 'main' | 'each' }
export interface PlantLayout { chillers: Block[]; pumps: Block[]; tank: Block; runs: PlantRun[]; /** Where the mains from the riser arrive, on the riser side. */ entry: number; half: number }

/** Clear way between chillers, m. */
const WAY = 1.5;
export function plantLayout(d: ChwDesign): PlantLayout {
  const big = d.chillerKw >= 150;
  const [w, len, h] = big ? [2.25, 1.4 + d.chillerKw * 0.008, 2.4] : [1.2, 1.4 + d.chillerKw * 0.01, 1.8];
  const n = d.chillersTotal;
  const chillers = Array.from({ length: n }, (_, i): Block => ({ tag: `CH-${i + 1}`, x: (i - (n - 1) / 2) * (w + WAY), y: -1.2 - len / 2, w, d: len, h }));
  const p = d.pumps.total;
  const step = Math.max(1.2, 0.8 + d.pumps.motorKw * 0.01);
  const pumps = Array.from({ length: p }, (_, i): Block => ({ tag: `CHWP-${i + 1}`, x: (i - (p - 1) / 2) * step, y: 1.75, w: 0.5, d: 0.9, h: 0.75 }));
  const half = Math.max(chillers[n - 1].x + 0.7, pumps[p - 1].x + 0.3);
  const side = d.riser.x <= d.plant.x ? -1 : 1;
  const entry = side * (half + 0.9);
  const tank: Block = { tag: 'ET-1', x: -side * (half + 0.9), y: 2.7, w: 0.6, d: 0.6, h: 1.2 };
  const runs: PlantRun[] = [
    { service: 'supply', a: [entry, 0], b: [-side * half, 0], dn: 'main' },
    { service: 'return', a: [entry, 0], b: [entry, 2.7], dn: 'main' },
    { service: 'return', a: [entry, 2.7], b: [tank.x, 2.7], dn: 'main' },
    { service: 'pump', a: [-half, 0.8], b: [half, 0.8], dn: 'main' },
    ...chillers.flatMap((c): PlantRun[] => [{ service: 'supply', a: [c.x - 0.35, 0], b: [c.x - 0.35, -1.2], dn: 'each' }, { service: 'pump', a: [c.x + 0.35, 0.8], b: [c.x + 0.35, -1.2], dn: 'each' }]),
    ...pumps.flatMap((c): PlantRun[] => [{ service: 'return', a: [c.x, 2.7], b: [c.x, 2.2], dn: 'each' }, { service: 'pump', a: [c.x, 0.8], b: [c.x, 1.3], dn: 'each' }])
  ];
  return { chillers, pumps, tank, runs, entry, half };
}
