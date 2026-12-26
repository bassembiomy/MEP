/** Layers and blocks of the mechanical sheets. Layer names follow the US National CAD Standard (discipline M). */
import type { Drawing, DrawEntity, LayerDef, Linetype, SymbolDef } from '../fireProtection/drawing/drawingTypes';
import { registerSymbols } from '../fireProtection/drawing/symbolLibrary';

const L = (name: string, color: number, linetype: Linetype, lineweightMm: number, description: string): LayerDef => ({ name, color, linetype, lineweightMm, description });

/** The shared sheet kit draws on these layers; they get their M- names when the set is finished. */
const RENAMED: Record<string, string> = {
  'FP-ANNO': 'M-ANNO-TEXT', 'FP-TABL': 'M-ANNO-TABL', 'FP-TBLK': 'M-ANNO-TTLB', 'FP-DIMS': 'M-ANNO-DIMS', 'FP-WALL-HTCH': 'M-DETL-PATT', 'FP-CNTR': 'M-DUCT-CNTR'
};

/** Layer of the inner lines of the blocks: thinner than the casing. */
export const FINE = 'M-HVAC-FINE';

export const M_LAYERS: LayerDef[] = [
  L('A-BKGD', 8, 'CONTINUOUS', 0.13, 'Architectural background'),
  L('A-ROOM', 9, 'CONTINUOUS', 0.35, 'Room outline'),
  L('M-DUCT-SUPL', 4, 'CONTINUOUS', 0.5, 'Supply air duct'),
  L('M-DUCT-RETN', 6, 'CONTINUOUS', 0.5, 'Return air duct'),
  L('M-DUCT-FITG', 8, 'CONTINUOUS', 0.18, 'Duct joints, turning vanes, end caps'),
  L('M-DUCT-FLEX', 3, 'CONTINUOUS', 0.25, 'Flexible duct and connectors'),
  L('FP-CNTR', 8, 'CENTER', 0.13, 'Duct centre line'),
  L('M-DUCT-DAMP', 1, 'CONTINUOUS', 0.35, 'Dampers'),
  L('M-HVAC-SDFF', 3, 'CONTINUOUS', 0.25, 'Supply air devices'),
  L('M-HVAC-RDFF', 6, 'CONTINUOUS', 0.25, 'Return air devices'),
  L('M-HVAC-EQPM', 1, 'CONTINUOUS', 0.35, 'Equipment'),
  L(FINE, 8, 'CONTINUOUS', 0.13, 'Inner parts of units and air devices'),
  L('M-REFG-PIPE', 30, 'CONTINUOUS', 0.35, 'Refrigerant line set'),
  L('M-CNDS-PIPE', 5, 'DASHED', 0.25, 'Condensate drain'),
  L('M-CHWS-PIPE', 4, 'CONTINUOUS', 0.35, 'Chilled water supply'),
  L('M-CHWR-PIPE', 6, 'DASHED', 0.35, 'Chilled water return'),
  L('M-DETL', 7, 'CONTINUOUS', 0.35, 'Details'),
  L('FP-WALL-HTCH', 8, 'CONTINUOUS', 0.13, 'Hatch'),
  L('FP-DIMS', 7, 'CONTINUOUS', 0.18, 'Dimensions'),
  L('FP-ANNO', 7, 'CONTINUOUS', 0.25, 'Text and leaders'),
  L('FP-TABL', 7, 'CONTINUOUS', 0.25, 'Schedules'),
  L('FP-TBLK', 7, 'CONTINUOUS', 0.5, 'Sheet frame and title block')
];

export const layerName = (n: string): string => RENAMED[n] ?? n;
export function renameLayers(d: Drawing): Drawing {
  const used = new Set([...d.entities.map((e) => e.layer), ...(d.entities.some((e) => e.kind === 'insert') ? [FINE] : [])]);
  return { ...d, layers: d.layers.filter((l) => used.has(l.name)).map((l) => ({ ...l, name: layerName(l.name) })), entities: d.entities.map((e) => ({ ...e, layer: layerName(e.layer) })) };
}

const pl = (points: [number, number][], closed = false): DrawEntity => ({ kind: 'polyline', layer: '0', points, closed });
const ln = (x1: number, y1: number, x2: number, y2: number): DrawEntity => ({ kind: 'line', layer: '0', x1, y1, x2, y2 });
const ci = (cx: number, cy: number, r: number): DrawEntity => ({ kind: 'circle', layer: '0', cx, cy, r });
const box = (w: number, h: number): DrawEntity => pl([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], true);

/** Blocks are 1 unit wide: the insert scale is the real width in mm. */
const block = (name: string, label: string, geometry: DrawEntity[]): SymbolDef => ({
  name, label, category: 'equipment', reference: 'ASHRAE Handbook, Fundamentals, abbreviations and symbols', geometry: name === 'M-NORTH' ? geometry : geometry.map((e, i) => (i ? { ...e, layer: FINE } : e)), ports: [],
  attributes: ['TAG', 'SIZE', 'FLOW', 'MODEL'].map((tag, i) => ({ tag, prompt: tag, x: 0, y: -i * 0.12, height: 0.1, visible: false }))
});

const rect = (x0: number, y0: number, x1: number, y1: number): DrawEntity => pl([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
const many = (n: number, f: (i: number) => DrawEntity | DrawEntity[]): DrawEntity[] => Array.from({ length: n }, (_, i) => f(i)).flat();

/** Plan views of the units, 1 wide and `r` deep. Air leaves through the bottom long side. */
const ductedUnit = (r: number): DrawEntity[] => {
  const h = r / 2;
  const fan = (x: number): DrawEntity[] => {
    const q = Math.min(0.1, r * 0.2);
    const y = h * 0.42;
    return [rect(x - q, y - q, x + q, y + q), ci(x, y, q * 0.8), ci(x, y, q * 0.25)];
  };
  return [
    rect(-0.5, -h, 0.5, h),
    // discharge collar, coil between its plates, fans on one shaft with the motor
    ln(-0.4, -h, -0.4, -h * 0.84), ln(0.4, -h, 0.4, -h * 0.84), ln(-0.4, -h * 0.84, 0.4, -h * 0.84),
    rect(-0.44, -h * 0.62, 0.4, -h * 0.2),
    ...many(14, (i) => ln(-0.44 + i * 0.06, -h * 0.62, -0.44 + (i + 1) * 0.06, -h * 0.2)),
    ...fan(-0.27), ...fan(0.23),
    rect(-0.07, h * 0.28, 0.03, h * 0.56), ln(-0.27 + Math.min(0.1, r * 0.2), h * 0.42, -0.07, h * 0.42), ln(0.03, h * 0.42, 0.23 - Math.min(0.1, r * 0.2), h * 0.42),
    // control box, pipe connections, hanger brackets
    rect(0.42, -h * 0.5, 0.5, h * 0.5),
    ci(-0.47, -h * 0.5, 0.012), ci(-0.47, -h * 0.3, 0.018), ln(-0.53, -h * 0.5, -0.482, -h * 0.5), ln(-0.53, -h * 0.3, -0.488, -h * 0.3),
    ...[-1, 1].flatMap((x) => [-0.78, 0.78].map((y) => rect(x > 0 ? 0.5 : -0.53, y * h - 0.02, x > 0 ? 0.53 : -0.5, y * h + 0.02)))
  ];
};
const packagedUnit = (r: number): DrawEntity[] => {
  const h = r / 2;
  const q = Math.min(0.2, r * 0.21);
  const condenser = (x: number): DrawEntity[] => [ci(x, h * 0.48, q), ci(x, h * 0.48, q * 0.22), ...many(3, (i) => {
    const a = (i * 2 * Math.PI) / 3 + 0.4;
    return pl([[x + q * 0.22 * Math.cos(a), h * 0.48 + q * 0.22 * Math.sin(a)], [x + q * 0.92 * Math.cos(a - 0.25), h * 0.48 + q * 0.92 * Math.sin(a - 0.25)], [x + q * 0.92 * Math.cos(a + 0.35), h * 0.48 + q * 0.92 * Math.sin(a + 0.35)]], true);
  })];
  return [
    rect(-0.5, -h, 0.5, h), rect(-0.48, -h + 0.02, 0.48, h - 0.02), ln(-0.48, 0, 0.48, 0),
    ...condenser(-0.24), ...condenser(0.24),
    // filters, cooling coil and supply fan of the air side
    ...many(6, (i) => pl([[-0.44, -h * 0.85 + (i * h * 0.7) / 6], [-0.4, -h * 0.85 + ((i + 0.5) * h * 0.7) / 6], [-0.44, -h * 0.85 + ((i + 1) * h * 0.7) / 6]])),
    rect(-0.32, -h * 0.85, -0.24, -h * 0.15), ln(-0.32, -h * 0.85, -0.24, -h * 0.15),
    rect(0, -h * 0.8, 0.3, -h * 0.2), ci(0.15, -h * 0.5, Math.min(0.13, h * 0.27)), ci(0.15, -h * 0.5, 0.03), rect(0.33, -h * 0.65, 0.43, -h * 0.35), ln(0.3, -h * 0.5, 0.33, -h * 0.5)
  ];
};
const airHandler = (r: number): DrawEntity[] => {
  const h = r / 2;
  return [
    rect(-0.5, -h, 0.5, h), rect(-0.48, -h + 0.02, 0.48, h - 0.02),
    ...[-0.25, 0.02].flatMap((x) => [ln(x - 0.006, -h, x - 0.006, h), ln(x + 0.006, -h, x + 0.006, h)]),
    ...many(8, (i) => pl([[-0.42, -h * 0.85 + (i * h * 1.7) / 8], [-0.32, -h * 0.85 + ((i + 0.5) * h * 1.7) / 8], [-0.42, -h * 0.85 + ((i + 1) * h * 1.7) / 8]])),
    rect(-0.17, -h * 0.85, -0.06, h * 0.85), ...many(8, (i) => ln(-0.17, -h * 0.85 + (i * h * 1.7) / 8, -0.06, -h * 0.85 + ((i + 1) * h * 1.7) / 8)),
    rect(0.1, -h * 0.6, 0.1 + Math.min(0.24, h * 0.9), h * 0.3), ci(0.1 + Math.min(0.12, h * 0.45), -h * 0.15, Math.min(0.1, h * 0.38)), ci(0.1 + Math.min(0.12, h * 0.45), -h * 0.15, 0.025),
    rect(0.37, -h * 0.35, 0.45, h * 0.05), ln(0.1 + Math.min(0.24, h * 0.9), -h * 0.15, 0.37, -h * 0.15)
  ];
};
const cassetteUnit = (): DrawEntity[] => [
  box(1, 1), box(0.92, 0.92), box(0.5, 0.5),
  ...many(6, (i) => [ln(-0.25 + (i + 1) / 14, -0.25, -0.25 + (i + 1) / 14, 0.25), ln(-0.25, -0.25 + (i + 1) / 14, 0.25, -0.25 + (i + 1) / 14)]),
  rect(-0.3, 0.33, 0.3, 0.4), rect(-0.3, -0.4, 0.3, -0.33), rect(0.33, -0.3, 0.4, 0.3), rect(-0.4, -0.3, -0.33, 0.3),
  ln(-0.46, -0.46, -0.25, -0.25), ln(0.46, -0.46, 0.25, -0.25), ln(0.46, 0.46, 0.25, 0.25), ln(-0.46, 0.46, -0.25, 0.25)
];
const wallUnit = (r: number): DrawEntity[] => [
  rect(-0.5, -r / 2, 0.5, r / 2), ln(-0.5, r * 0.36, 0.5, r * 0.36), ln(-0.42, -r * 0.32, 0.38, -r * 0.32), ln(-0.42, -r * 0.4, 0.38, -r * 0.4), ln(-0.42, -r * 0.32, -0.42, -r * 0.4), ln(0.38, -r * 0.32, 0.38, -r * 0.4),
  ln(0.42, -r / 2, 0.42, r * 0.36), ln(-0.42, r * 0.1, 0.38, r * 0.1)
];
/** Side discharge condensing unit: fan guard at the bottom side, coil at the back and one end, valves at the other end. */
const condensingUnit = (r: number): DrawEntity[] => {
  const h = r / 2;
  return [
    rect(-0.5, -h, 0.5, h), ln(0.22, -h, 0.22, h),
    pl([[-0.47, -h * 0.7], [-0.47, h * 0.86], [0.2, h * 0.86]]), pl([[-0.43, -h * 0.7], [-0.43, h * 0.66], [0.2, h * 0.66]]),
    ...many(11, (i) => ln(-0.42 + i * 0.056, h * 0.66, -0.4 + i * 0.056, h * 0.86)),
    rect(-0.38, -h - 0.02, 0.14, -h), ...many(7, (i) => ln(-0.38 + (i + 1) * 0.065, -h - 0.02, -0.38 + (i + 1) * 0.065, -h)),
    pl([[-0.12, -h * 0.45], [-0.36, -h * 0.72], [-0.34, -h * 0.5], [-0.12, -h * 0.45], [0.12, -h * 0.72], [0.1, -h * 0.5], [-0.12, -h * 0.45]]), rect(-0.17, -h * 0.4, -0.07, h * 0.1),
    ci(0.35, 0, Math.min(0.09, h * 0.5)), ci(0.53, h * 0.35, 0.015), ci(0.53, h * 0.6, 0.02), ln(0.5, h * 0.35, 0.515, h * 0.35), ln(0.5, h * 0.6, 0.51, h * 0.6)
  ];
};

export type UnitKind = 'M-EQ-FCU' | 'M-EQ-CASS' | 'M-EQ-WALL' | 'M-EQ-RTU' | 'M-EQ-AHU' | 'M-EQ-CU';
const UNITS: Record<UnitKind, { label: string; ratio: number; draw: (r: number) => DrawEntity[] }> = {
  'M-EQ-FCU': { label: 'DUCTED INDOOR UNIT (CONCEALED)', ratio: 0.55, draw: ductedUnit },
  'M-EQ-CASS': { label: 'CEILING CASSETTE UNIT', ratio: 1, draw: cassetteUnit },
  'M-EQ-WALL': { label: 'HIGH WALL UNIT', ratio: 0.25, draw: wallUnit },
  'M-EQ-RTU': { label: 'PACKAGED UNIT', ratio: 0.65, draw: packagedUnit },
  'M-EQ-AHU': { label: 'AIR HANDLING UNIT', ratio: 0.5, draw: airHandler },
  'M-EQ-CU': { label: 'OUTDOOR CONDENSING UNIT', ratio: 0.4, draw: condensingUnit }
};
const SIZED = new Map<string, number>();
/** Block of a unit with the depth of its model, made when first needed. Returns its name and depth / width. */
export function unitBlock(kind: UnitKind, model: string | undefined, ratio: number | undefined): { block: string; ratio: number } {
  const u = UNITS[kind];
  if (!model || !ratio || kind === 'M-EQ-CASS') return { block: kind, ratio: u.ratio };
  const r = Math.min(1.4, Math.max(0.15, ratio));
  const name = `${kind}-${model.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  if (!SIZED.has(name)) {
    SIZED.set(name, r);
    registerSymbols([block(name, `${u.label}, ${model.toUpperCase()}`, u.draw(r))]);
  }
  return { block: name, ratio: SIZED.get(name)! };
}

export const HVAC_SYMBOLS: SymbolDef[] = [
  block('M-DIFF-SUPL', 'SUPPLY AIR DIFFUSER, 4-WAY', [box(1, 1), box(0.9, 0.9), box(0.66, 0.66), box(0.44, 0.44), box(0.24, 0.24), ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ln(x * 0.45, y * 0.45, x * 0.12, y * 0.12))]),
  block('M-GRIL-RETN', 'RETURN AIR GRILLE', [box(1, 1), box(0.86, 0.86), ...many(5, (i) => ln(-0.43, -0.287 + i * 0.1435, 0.43, -0.287 + i * 0.1435)), ln(-0.43, -0.43, 0.43, 0.43)]),
  ...(Object.keys(UNITS) as UnitKind[]).map((k) => block(k, UNITS[k].label, UNITS[k].draw(UNITS[k].ratio))),
  block('M-DAMP-VOLU', 'MANUAL VOLUME DAMPER (VD)', [ln(-0.14, -0.46, 0.14, 0.46), ln(-0.16, -0.55, -0.16, 0.55), ln(0.16, -0.55, 0.16, 0.55), ci(0, 0, 0.05), ln(0, 0.5, 0, 0.72), ln(0, 0.72, 0.16, 0.72)]),
  block('M-NORTH', 'NORTH', [ci(0, 0, 0.4), { kind: 'solid', layer: '0', points: [[0, 0.5], [-0.15, -0.3], [0, -0.15]] }, pl([[0, 0.5], [0.15, -0.3], [0, -0.15]]), { kind: 'text', layer: '0', x: 0, y: 0.55, height: 0.2, text: 'N', rotationDeg: 0, align: 'center', vAlign: 'baseline' }])
];
registerSymbols(HVAC_SYMBOLS);
