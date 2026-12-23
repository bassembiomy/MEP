/** Layers and blocks of the mechanical sheets. Layer names follow the US National CAD Standard (discipline M). */
import type { Drawing, DrawEntity, LayerDef, Linetype, SymbolDef } from '../fireProtection/drawing/drawingTypes';
import { registerSymbols } from '../fireProtection/drawing/symbolLibrary';

const L = (name: string, color: number, linetype: Linetype, lineweightMm: number, description: string): LayerDef => ({ name, color, linetype, lineweightMm, description });

/** The shared sheet kit draws on these layers; they get their M- names when the set is finished. */
const RENAMED: Record<string, string> = {
  'FP-ANNO': 'M-ANNO-TEXT', 'FP-TABL': 'M-ANNO-TABL', 'FP-TBLK': 'M-ANNO-TTLB', 'FP-DIMS': 'M-ANNO-DIMS', 'FP-WALL-HTCH': 'M-DETL-PATT', 'FP-CNTR': 'M-DUCT-CNTR'
};

export const M_LAYERS: LayerDef[] = [
  L('A-BKGD', 8, 'CONTINUOUS', 0.13, 'Architectural background'),
  L('A-ROOM', 9, 'CONTINUOUS', 0.35, 'Room outline'),
  L('M-DUCT-SUPL', 4, 'CONTINUOUS', 0.5, 'Supply air duct'),
  L('M-DUCT-RETN', 6, 'CONTINUOUS', 0.5, 'Return air duct'),
  L('FP-CNTR', 8, 'CENTER', 0.13, 'Duct centre line'),
  L('M-DUCT-DAMP', 1, 'CONTINUOUS', 0.35, 'Dampers'),
  L('M-HVAC-SDFF', 3, 'CONTINUOUS', 0.25, 'Supply air devices'),
  L('M-HVAC-RDFF', 6, 'CONTINUOUS', 0.25, 'Return air devices'),
  L('M-HVAC-EQPM', 1, 'CONTINUOUS', 0.5, 'Equipment'),
  L('M-REFG-PIPE', 30, 'CONTINUOUS', 0.35, 'Refrigerant line set'),
  L('M-CNDS-PIPE', 5, 'DASHED', 0.25, 'Condensate drain'),
  L('M-DETL', 7, 'CONTINUOUS', 0.35, 'Details'),
  L('FP-WALL-HTCH', 8, 'CONTINUOUS', 0.13, 'Hatch'),
  L('FP-DIMS', 7, 'CONTINUOUS', 0.18, 'Dimensions'),
  L('FP-ANNO', 7, 'CONTINUOUS', 0.25, 'Text and leaders'),
  L('FP-TABL', 7, 'CONTINUOUS', 0.25, 'Schedules'),
  L('FP-TBLK', 7, 'CONTINUOUS', 0.5, 'Sheet frame and title block')
];

export const layerName = (n: string): string => RENAMED[n] ?? n;
export function renameLayers(d: Drawing): Drawing {
  const used = new Set(d.entities.map((e) => e.layer));
  return { ...d, layers: d.layers.filter((l) => used.has(l.name)).map((l) => ({ ...l, name: layerName(l.name) })), entities: d.entities.map((e) => ({ ...e, layer: layerName(e.layer) })) };
}

const pl = (points: [number, number][], closed = false): DrawEntity => ({ kind: 'polyline', layer: '0', points, closed });
const ln = (x1: number, y1: number, x2: number, y2: number): DrawEntity => ({ kind: 'line', layer: '0', x1, y1, x2, y2 });
const ci = (cx: number, cy: number, r: number): DrawEntity => ({ kind: 'circle', layer: '0', cx, cy, r });
const box = (w: number, h: number): DrawEntity => pl([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], true);

/** Blocks are 1 unit wide: the insert scale is the real width in mm. */
const block = (name: string, label: string, geometry: DrawEntity[]): SymbolDef => ({
  name, label, category: 'equipment', reference: 'ASHRAE Handbook, Fundamentals, abbreviations and symbols', geometry, ports: [],
  attributes: ['TAG', 'SIZE', 'FLOW', 'MODEL'].map((tag, i) => ({ tag, prompt: tag, x: 0, y: -i * 0.12, height: 0.1, visible: false }))
});

export const HVAC_SYMBOLS: SymbolDef[] = [
  block('M-DIFF-SUPL', 'SUPPLY AIR DIFFUSER, 4-WAY', [box(1, 1), box(0.5, 0.5), ln(-0.5, -0.5, -0.25, -0.25), ln(0.5, -0.5, 0.25, -0.25), ln(0.5, 0.5, 0.25, 0.25), ln(-0.5, 0.5, -0.25, 0.25)]),
  block('M-GRIL-RETN', 'RETURN AIR GRILLE', [box(1, 1), box(0.86, 0.86), ln(-0.43, -0.43, 0.43, 0.43)]),
  block('M-EQ-FCU', 'DUCTED INDOOR UNIT (CONCEALED)', [box(1, 0.5), ci(-0.2, 0, 0.14), ci(0.2, 0, 0.14), ln(-0.5, -0.17, 0.5, -0.17)]),
  block('M-EQ-CASS', 'CEILING CASSETTE UNIT', [box(1, 1), box(0.6, 0.6), ln(-0.3, -0.3, 0.3, 0.3), ln(-0.3, 0.3, 0.3, -0.3)]),
  block('M-EQ-WALL', 'HIGH WALL UNIT', [box(1, 0.25), ln(-0.5, -0.06, 0.5, -0.06)]),
  block('M-EQ-RTU', 'PACKAGED UNIT / AIR HANDLING UNIT', [box(1, 0.6), ci(-0.25, 0, 0.2), ln(0.05, -0.3, 0.05, 0.3), ln(0.05, -0.3, 0.5, 0.3)]),
  block('M-EQ-CU', 'OUTDOOR CONDENSING UNIT', [box(1, 0.4), ci(0, 0, 0.16), ln(-0.11, -0.11, 0.11, 0.11), ln(-0.11, 0.11, 0.11, -0.11)]),
  block('M-DAMP-VOLU', 'MANUAL VOLUME DAMPER (VD)', [ln(-0.2, -0.5, 0.2, 0.5), ci(0, 0, 0.08), ln(0, -0.65, 0, 0.65)]),
  block('M-NORTH', 'NORTH', [ci(0, 0, 0.4), { kind: 'solid', layer: '0', points: [[0, 0.5], [-0.15, -0.3], [0, -0.15]] }, pl([[0, 0.5], [0.15, -0.3], [0, -0.15]]), { kind: 'text', layer: '0', x: 0, y: 0.55, height: 0.2, text: 'N', rotationDeg: 0, align: 'center', vAlign: 'baseline' }])
];
registerSymbols(HVAC_SYMBOLS);
