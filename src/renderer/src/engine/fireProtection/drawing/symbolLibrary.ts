/**
 * Fire-protection symbol library (NFPA 170 + common US MEP piping legend) = the AutoCAD block definitions.
 *
 * Every block is a unit block: 1 unit = 1 paper mm, +x along the pipe (flow towards +x), origin on the pipe
 * centreline, +y to the left of the flow. In-line items have two ports on the x axis, symmetric about the origin
 * (the pipe is broken between them); side items (angle valves, gauge stubs) list their inlet as the only port and the
 * drain / hose / discharge connection in `outlets`. Geometry is on layer '0' and uses only line, polyline, circle, arc,
 * text and solid, so a block takes the layer of its insert and no nested inserts exist.
 *
 * Plan symbols are 4-6 mm long on paper; they are inserted at scale = sheet scale. Schematic and detail sheets insert
 * the same blocks with scale = pipe-size-derived length / UNIT_LEN (see symbols.ts).
 */
import type { DrawEntity, SymbolAttribute, SymbolCategory, SymbolDef, SymbolPort } from './drawingTypes';

export type { SymbolDef, SymbolAttribute, SymbolPort, SymbolCategory } from './drawingTypes';

type Pt = [number, number];
type Ins = Extract<DrawEntity, { kind: 'insert' }>;

/** Nominal body length of the in-line valve blocks, in block units (paper mm). */
export const UNIT_LEN = 5;

// ───────────────────────────── geometry helpers ─────────────────────────────
const Z = '0';
const ln = (x1: number, y1: number, x2: number, y2: number): DrawEntity => ({ kind: 'line', layer: Z, x1, y1, x2, y2 });
const pl = (points: Pt[], closed = false): DrawEntity => ({ kind: 'polyline', layer: Z, points, closed });
const rect = (x0: number, y0: number, x1: number, y1: number): DrawEntity => pl([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
const ci = (cx: number, cy: number, r: number): DrawEntity => ({ kind: 'circle', layer: Z, cx, cy, r });
const ar = (cx: number, cy: number, r: number, startDeg: number, endDeg: number): DrawEntity => ({ kind: 'arc', layer: Z, cx, cy, r, startDeg, endDeg });
const so = (points: Pt[]): DrawEntity => ({ kind: 'solid', layer: Z, points });
const tx = (x: number, y: number, height: number, text: string, rotationDeg = 0): DrawEntity => ({
  kind: 'text',
  layer: Z,
  x,
  y,
  height,
  text,
  rotationDeg,
  align: 'center',
  vAlign: 'middle'
});
/** Filled disc: two overlapping solid squares (octagon). */
const disc = (x: number, y: number, r: number): DrawEntity[] => {
  const q = r * Math.SQRT2;
  return [so([[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]]), so([[x, y - q], [x + q, y], [x, y + q], [x - q, y]])];
};
/** Solid arrowhead with its tip at (x, y) pointing along angle a (deg). */
const head = (x: number, y: number, aDeg: number, len = 0.8, half = 0.4): DrawEntity => {
  const a = (aDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const bx = x - c * len;
  const by = y - s * len;
  return so([[x, y], [bx - s * half, by + c * half], [bx + s * half, by - c * half]]);
};
/** Bow-tie body of half length a and half height h (two triangles tip to tip), left half optionally solid. */
const bow = (a = 2.5, h = 1.5, fillLeft = false): DrawEntity[] => [
  fillLeft ? so([[-a, -h], [-a, h], [0, 0]]) : pl([[-a, -h], [-a, h], [0, 0]], true),
  pl([[a, -h], [a, h], [0, 0]], true)
];

const att = (tag: string, prompt: string, x: number, y: number, height: number, visible: boolean, align?: 'left' | 'center'): SymbolAttribute => ({
  tag,
  prompt,
  x,
  y,
  height,
  visible,
  ...(align ? { align } : {})
});

interface AttrOpts {
  tag: [number, number, ('left' | 'center')?];
  /** SIZE is visible (valves) at this anchor. */
  size?: [number, number, ('left' | 'center')?];
  /** Extra attributes appended after the four standard ones. */
  extra?: SymbolAttribute[];
  tagVisible?: boolean;
}
/** TAG, SIZE, MODEL, REMARKS on every block; only TAG (and SIZE on valves) is visible. */
function stdAttrs(o: AttrOpts): SymbolAttribute[] {
  const t = o.tag;
  const s = o.size;
  return [
    att('TAG', 'Tag', t[0], t[1], 1.4, o.tagVisible ?? true, t[2] ?? 'center'),
    att('SIZE', 'Size', s ? s[0] : t[0], s ? s[1] : t[1] - 1.8, 1.4, !!s, s?.[2] ?? t[2] ?? 'center'),
    att('MODEL', 'Model / listing', t[0], t[1] - 3.6, 1.4, false, t[2] ?? 'center'),
    att('REMARKS', 'Remarks', t[0], t[1] - 5.4, 1.4, false, t[2] ?? 'center'),
    ...(o.extra ?? [])
  ];
}

const port = (x: number, y: number, dirDeg: number): SymbolPort => ({ x, y, dirDeg });
const inline = (half: number): SymbolPort[] => [port(-half, 0, 180), port(half, 0, 0)];

interface Def {
  name: string;
  category: SymbolCategory;
  label: string;
  reference: string;
  geometry: DrawEntity[];
  ports: SymbolPort[];
  outlets?: SymbolPort[];
  attributes: SymbolAttribute[];
}
const def = (d: Def): SymbolDef => d;

// ───────────────────────────── sprinkler heads ─────────────────────────────
const HEAD_REF = 'NFPA 170 sprinklers / NFPA 13 ch. 10, 11';
/** K, TEMP and ORIENT on every head; the head label (TAG) is the only visible attribute. */
const headAttrs = (): SymbolAttribute[] => [
  att('TAG', 'Head tag', 2.1, 1.9, 1.4, true, 'left'),
  att('SIZE', 'Orifice size', 2.1, 0, 1.4, false, 'left'),
  att('MODEL', 'Model / listing', 2.1, -1.8, 1.4, false, 'left'),
  att('REMARKS', 'Remarks', 2.1, -3.6, 1.4, false, 'left'),
  att('K', 'K-factor', 2.1, -5.4, 1.4, false, 'left'),
  att('TEMP', 'Temperature rating', 2.1, -7.2, 1.4, false, 'left'),
  att('ORIENT', 'Orientation', 2.1, -9, 1.4, false, 'left')
];
const headPorts = (): SymbolPort[] => [port(0, 0, 270)];
const dashedRing = (r: number, n = 8): DrawEntity[] => {
  const out: DrawEntity[] = [];
  const step = 360 / n;
  for (let i = 0; i < n; i++) out.push(ar(0, 0, r, i * step + 4, i * step + step * 0.55));
  return out;
};

const HEADS: SymbolDef[] = [
  def({
    name: 'FP-SPK-PENDENT',
    category: 'head',
    label: 'SPRINKLER, PENDENT',
    reference: HEAD_REF,
    geometry: [ci(0, 0, 1.5), ...disc(0, 0, 0.5)],
    ports: headPorts(),
    attributes: headAttrs()
  }),
  def({
    name: 'FP-SPK-UPRIGHT',
    category: 'head',
    label: 'SPRINKLER, UPRIGHT',
    reference: HEAD_REF,
    geometry: [ci(0, 0, 1.5), ln(-1.5, 0, 1.5, 0), ln(0, -1.5, 0, 1.5)],
    ports: headPorts(),
    attributes: headAttrs()
  }),
  def({
    name: 'FP-SPK-SIDEWALL',
    category: 'head',
    label: 'SPRINKLER, SIDEWALL (FLAT SIDE TO WALL)',
    reference: HEAD_REF,
    geometry: [ar(0, 0, 1.6, 0, 180), ln(-1.6, 0, 1.6, 0), ln(0, 0, 0, 1.6), ln(-2.4, -0.45, 2.4, -0.45)],
    ports: headPorts(),
    attributes: headAttrs()
  }),
  def({
    name: 'FP-SPK-CONCEALED',
    category: 'head',
    label: 'SPRINKLER, CONCEALED PENDENT (COVER PLATE)',
    reference: HEAD_REF,
    geometry: [rect(-2, -2, 2, 2), ci(0, 0, 1.3), ...disc(0, 0, 0.4)],
    ports: headPorts(),
    attributes: headAttrs()
  }),
  def({
    name: 'FP-SPK-DRYPENDENT',
    category: 'head',
    label: 'SPRINKLER, DRY PENDENT',
    reference: HEAD_REF + ' / NFPA 13 §7.2',
    geometry: [ci(0, 0, 1.5), ...disc(0, 0, 0.5), tx(2.3, -1.9, 1.4, 'D')],
    ports: headPorts(),
    attributes: headAttrs().map((a) => (a.tag === 'TAG' ? { ...a, x: 2.9, y: 1.9 } : a))
  }),
  def({
    name: 'FP-SPK-OPEN',
    category: 'head',
    label: 'OPEN SPRINKLER / DELUGE NOZZLE',
    reference: HEAD_REF + ' / NFPA 15',
    geometry: [ci(0, 0, 1.1), ...dashedRing(1.9)],
    ports: headPorts(),
    attributes: headAttrs()
  })
];

// ───────────────────────────── valves ─────────────────────────────
const VALVE_REF = 'NFPA 170 valves';

/** OS&Y gate: bow-tie, yoke, rising stem and handwheel. */
const osyGeometry = (): DrawEntity[] => [
  ...bow(),
  ln(-0.5, 0.3, -0.5, 4),
  ln(0.5, 0.3, 0.5, 4),
  ln(0, 0, 0, 5.6),
  rect(-1.5, 4.6, 1.5, 5)
];

const valveAttrs = (): SymbolAttribute[] => stdAttrs({ tag: [0, -2.8], size: [0, -4.6] });

const VALVES: SymbolDef[] = [
  def({
    name: 'FP-VLV-OSY',
    category: 'valve',
    label: 'OS&Y GATE VALVE, INDICATING (SUPERVISED OPEN)',
    reference: VALVE_REF + ' / NFPA 13 §16.9 / NFPA 20 §4.14',
    geometry: osyGeometry(),
    ports: inline(2.5),
    attributes: valveAttrs()
  }),
  def({
    name: 'FP-VLV-OSY-TS',
    category: 'valve',
    label: 'OS&Y GATE VALVE WITH TAMPER SWITCH (ZONE CONTROL VALVE)',
    reference: VALVE_REF + ' / NFPA 13 §16.9.3, §16.9.4 / NFPA 72 supervisory',
    geometry: [...osyGeometry(), rect(1.1, 2.0, 3.4, 3.2), ln(0.5, 2.6, 1.1, 2.6), tx(2.25, 2.6, 0.95, 'TS')],
    ports: inline(2.5),
    attributes: valveAttrs()
  }),
  def({
    name: 'FP-VLV-CHK',
    category: 'valve',
    label: 'SWING CHECK VALVE',
    reference: VALVE_REF + ' / NFPA 13 §16.9.6 / NFPA 14 §6.4',
    geometry: [...bow(2.5, 1.5, true), ln(-1.25, 2.5, 1.25, 2.5), pl([[0.5, 2.9], [1.25, 2.5], [0.5, 2.1]])],
    ports: inline(2.5),
    attributes: valveAttrs()
  }),
  def({
    name: 'FP-VLV-ALM',
    category: 'valve',
    label: 'ALARM CHECK VALVE WITH RETARD CHAMBER',
    reference: VALVE_REF + ' / NFPA 13 §8.2, §16.9',
    geometry: [
      ...bow(2.5, 1.5, true),
      ln(-1.25, -2.5, 1.25, -2.5),
      pl([[0.5, -2.1], [1.25, -2.5], [0.5, -2.9]]),
      ln(0, 0.3, 0, 2.5),
      ci(0, 3.9, 1.4),
      tx(0, 3.9, 1.1, 'RC'),
      ln(1.4, 3.9, 3.4, 3.9)
    ],
    ports: inline(2.5),
    attributes: stdAttrs({ tag: [0, -4.0], size: [0, -5.8] })
  }),
  def({
    name: 'FP-VLV-PRV',
    category: 'valve',
    label: 'PRESSURE REDUCING VALVE',
    reference: VALVE_REF + ' / NFPA 14 §7.2.3, §7.9 (last option)',
    geometry: [
      ...bow(),
      ln(0, 0, 0, 2.3),
      ln(-1.4, 2.3, 1.4, 2.3),
      ar(0, 2.3, 1.4, 0, 180),
      ln(-1.9, -1.1, 1.9, 1.1),
      head(1.9, 1.1, 30.0, 0.9, 0.4)
    ],
    ports: inline(2.5),
    attributes: valveAttrs()
  }),
  def({
    name: 'FP-VLV-RLF',
    category: 'valve',
    label: 'PRESSURE RELIEF VALVE (ANGLE, SPRING LOADED)',
    reference: VALVE_REF + ' / NFPA 20 §4.19',
    geometry: [
      pl([[-2.5, -1.5], [-2.5, 1.5], [0, 0]], true),
      pl([[-1.5, -2.5], [1.5, -2.5], [0, 0]], true),
      ln(0, -2.5, 0, -4.25),
      ln(-2.5, 0, -3.75, 0),
      pl([[0, 0.5], [0.7, 1.05], [-0.7, 1.55], [0.7, 2.05], [-0.7, 2.55], [0.7, 3.05], [-0.7, 3.55], [0, 4.05]]),
      ln(-1, 4.75, 1, 4.75),
      ln(0, 4.05, 0, 5.5)
    ],
    ports: [port(-3.75, 0, 180)],
    outlets: [port(0, -4.25, 270)],
    attributes: stdAttrs({ tag: [2.2, 2.4, 'left'], size: [2.2, 0.6, 'left'] })
  }),
  def({
    name: 'FP-VLV-BALL',
    category: 'valve',
    label: 'BALL VALVE',
    reference: VALVE_REF + ' / NFPA 13 §16.9',
    geometry: [...bow(), ...disc(0, 0, 0.5), ln(0, 0.5, 0, 2.75), ln(-0.5, 2.75, 1.75, 2.75)],
    ports: inline(2.5),
    attributes: valveAttrs()
  }),
  def({
    name: 'FP-VLV-GLOBE',
    category: 'valve',
    label: 'GLOBE VALVE',
    reference: VALVE_REF,
    geometry: [...bow(), ci(0, 0, 0.85), ln(0, 0.85, 0, 3.6), ln(-1.2, 3.6, 1.2, 3.6)],
    ports: inline(2.5),
    attributes: valveAttrs()
  }),
  def({
    name: 'FP-VLV-ANGLE',
    category: 'valve',
    label: 'ANGLE VALVE',
    reference: VALVE_REF,
    geometry: [
      pl([[-2.5, -1.5], [-2.5, 1.5], [0, 0]], true),
      pl([[-1.5, -2.5], [1.5, -2.5], [0, 0]], true),
      ln(0, 0, 0, 3),
      ln(-1.2, 3, 1.2, 3)
    ],
    ports: [port(-2.5, 0, 180)],
    outlets: [port(0, -2.5, 270)],
    attributes: stdAttrs({ tag: [2.2, 1.6, 'left'], size: [2.2, -0.2, 'left'] })
  }),
  def({
    name: 'FP-VLV-HOSE25',
    category: 'valve',
    label: '2-1/2" HOSE VALVE, ANGLE, WITH CAP AND CHAIN',
    reference: VALVE_REF + ' / NFPA 14 §7.3, §7.4',
    geometry: [
      pl([[-2.5, -1.5], [-2.5, 1.5], [0, 0]], true),
      pl([[-1.5, 2.5], [1.5, 2.5], [0, 0]], true),
      ln(0, 2.5, 0, 4),
      rect(-1, 4, 1, 4.75),
      ln(0, 0, 0, -3),
      ln(-1.25, -3, 1.25, -3)
    ],
    ports: [port(-2.5, 0, 180)],
    outlets: [port(0, 4.75, 90)],
    attributes: stdAttrs({ tag: [2.2, -1.2, 'left'], size: [2.2, -3.0, 'left'] })
  }),
  def({
    name: 'FP-VLV-HOSE15',
    category: 'valve',
    label: '1-1/2" HOSE VALVE WITH REDUCER AND CAP',
    reference: VALVE_REF + ' / NFPA 14 §7.3.2',
    geometry: [
      pl([[-2.5, -1.5], [-2.5, 1.5], [0, 0]], true),
      pl([[-1.5, 2.5], [1.5, 2.5], [0, 0]], true),
      ln(0, 2.5, 0, 3.4),
      pl([[-1, 3.4], [1, 3.4], [0.6, 4.3], [-0.6, 4.3]], true),
      rect(-0.6, 4.3, 0.6, 5),
      ln(0, 0, 0, -3),
      ln(-1.25, -3, 1.25, -3)
    ],
    ports: [port(-2.5, 0, 180)],
    outlets: [port(0, 5, 90)],
    attributes: stdAttrs({ tag: [2.2, -1.2, 'left'], size: [2.2, -3.0, 'left'] })
  }),
  def({
    name: 'FP-VLV-ITD',
    category: 'valve',
    label: "INSPECTOR'S TEST AND DRAIN VALVE WITH SIGHT GLASS AND ORIFICE",
    reference: VALVE_REF + ' / NFPA 13 §16.10 (test connection, Table 16.10.4.2)',
    geometry: [
      pl([[-2.5, -1.5], [-2.5, 1.5], [0, 0]], true),
      pl([[-1.5, -2.5], [1.5, -2.5], [0, 0]], true),
      ln(0, 0, 0, 3),
      ln(-1.2, 3, 1.2, 3),
      ln(0, -2.5, 0, -3.2),
      rect(-0.9, -5.4, 0.9, -3.2),
      ci(0, -4.3, 0.45),
      ln(0, -5.4, 0, -5.8),
      ln(-0.9, -5.8, -0.3, -5.8),
      ln(0.3, -5.8, 0.9, -5.8),
      ln(0, -5.8, 0, -7)
    ],
    ports: [port(-2.5, 0, 180)],
    outlets: [port(0, -7, 270)],
    attributes: stdAttrs({ tag: [2.2, 1.6, 'left'], size: [2.2, -0.2, 'left'] })
  }),
  def({
    name: 'FP-VLV-BALLDRIP',
    category: 'valve',
    label: 'BALL DRIP (AUTOMATIC DRAIN) VALVE',
    reference: VALVE_REF + ' / NFPA 13 §16.12.3 / NFPA 14 §6.4',
    geometry: [
      ...bow(1.5, 0.9),
      ...disc(0, 0, 0.3),
      ln(0, 0.3, 0, 1.7),
      ln(-0.5, 1.7, 0.9, 1.7),
      ln(0, -0.6, 0, -2.6),
      ln(-0.5, -2.6, 0.5, -2.6)
    ],
    ports: inline(1.5),
    outlets: [port(0, -2.6, 270)],
    attributes: stdAttrs({ tag: [0, 3.0], size: [0, -4.2] })
  })
];

// ───────────────────────────── devices ─────────────────────────────
const DEV_REF = 'NFPA 170 / NFPA 72 devices';
const DEVICES: SymbolDef[] = [
  def({
    name: 'FP-DEV-FS',
    category: 'device',
    label: 'WATERFLOW (VANE) SWITCH',
    reference: DEV_REF + ' / NFPA 13 §16.12, §8.17',
    geometry: [rect(-2, -1, 2, 1), ln(0, -1, 0.9, 0.5), ln(0, 1, 0, 2.6), ci(0, 3.9, 1.3), tx(0, 3.9, 1.1, 'FS')],
    ports: inline(2),
    attributes: stdAttrs({ tag: [0, -2.4] })
  }),
  def({
    name: 'FP-DEV-TS',
    category: 'device',
    label: 'VALVE TAMPER SWITCH (SUPERVISORY)',
    reference: DEV_REF + ' / NFPA 13 §16.9.3 / NFPA 72 §17.16',
    geometry: [ln(0, 0, 0, 1.6), rect(-1.4, 1.6, 1.4, 2.9), tx(0, 2.25, 0.95, 'TS')],
    ports: [port(0, 0, 270)],
    attributes: stdAttrs({ tag: [2.0, 2.25, 'left'] })
  }),
  def({
    name: 'FP-DEV-PS',
    category: 'device',
    label: 'PRESSURE SWITCH',
    reference: DEV_REF + ' / NFPA 13 §8.17',
    geometry: [ln(0, 0, 0, 1.4), pl([[0, 1.4], [1.3, 2.7], [0, 4], [-1.3, 2.7]], true), tx(0, 2.7, 0.95, 'PS')],
    ports: [port(0, 0, 270)],
    attributes: stdAttrs({ tag: [2.0, 2.7, 'left'] })
  }),
  def({
    name: 'FP-DEV-PG',
    category: 'device',
    label: 'PRESSURE GAUGE WITH 1/4" GAUGE VALVE',
    reference: DEV_REF + ' / NFPA 13 §8.17.4, §16.9.4',
    geometry: [
      ln(0, 0, 0, 0.5),
      pl([[-0.5, 0.5], [0.5, 0.5], [0, 1.1]], true),
      pl([[-0.5, 1.7], [0.5, 1.7], [0, 1.1]], true),
      ln(0, 1.7, 0, 3),
      ci(0, 4.5, 1.5),
      ln(0, 4.5, 0.9, 5.2),
      ...disc(0, 4.5, 0.18)
    ],
    ports: [port(0, 0, 270)],
    attributes: stdAttrs({ tag: [2.2, 4.5, 'left'] })
  }),
  def({
    name: 'FP-DEV-FM',
    category: 'device',
    label: 'FLOW METER (TEST LINE)',
    reference: DEV_REF + ' / NFPA 20 §14.2.6',
    geometry: [ci(0, 0, 2.5), ln(-2.5, -2.5, -2.5, 2.5), ln(2.5, -2.5, 2.5, 2.5), tx(0, 0, 1.8, 'FM')],
    ports: inline(2.5),
    attributes: stdAttrs({ tag: [0, -3.9], size: [0, -5.7] })
  }),
  def({
    name: 'FP-DEV-STR',
    category: 'device',
    label: 'Y STRAINER',
    reference: DEV_REF,
    geometry: [pl([[-2.5, -0.9], [-2.5, 0.9], [2.5, 0.9], [2.5, -0.9]], true), ln(0.3, -0.9, 1.9, -3), ln(1.3, -3.4, 2.5, -2.6)],
    ports: inline(2.5),
    attributes: stdAttrs({ tag: [0, 2.4] })
  }),
  def({
    name: 'FP-DEV-FLEX',
    category: 'device',
    label: 'FLEXIBLE COUPLING',
    reference: DEV_REF + ' / NFPA 20 §4.14',
    geometry: [ln(-0.75, -3, -0.75, 3), ln(0.75, -3, 0.75, 3), ln(-0.75, 2.5, 0.75, 2.5), ln(-0.75, -2.5, 0.75, -2.5)],
    ports: inline(0.75),
    attributes: stdAttrs({ tag: [0, -4.4] })
  }),
  def({
    name: 'FP-DEV-FDC-WALL',
    category: 'device',
    label: 'FIRE DEPARTMENT CONNECTION, WALL TYPE (SIAMESE)',
    reference: 'NFPA 170 / NFPA 14 §6.4 / NFPA 13 §16.12',
    geometry: [
      ln(0, -4, 0, 4),
      ln(1.2, -4, 1.2, 4),
      ln(0, -2, 1.2, -4),
      ln(0, 0, 1.2, -2),
      ln(0, 2, 1.2, 0),
      ln(0, 4, 1.2, 2),
      ln(5, 0, -1.2, 0),
      ln(-1.2, 0, -3, 1.6),
      ln(-1.2, 0, -3, -1.6),
      ci(-3.9, 1.9, 0.95),
      ci(-3.9, -1.9, 0.95),
      ...disc(-3.9, 1.9, 0.3),
      ...disc(-3.9, -1.9, 0.3)
    ],
    ports: [port(5, 0, 0)],
    attributes: stdAttrs({ tag: [-5.4, 0, 'left'], size: [-5.4, -1.8, 'left'] }).map((a) =>
      a.tag === 'TAG' ? { ...a, x: -1, y: 6, align: 'center' as const } : a.tag === 'SIZE' ? { ...a, x: -1, y: -6.2, align: 'center' as const } : a
    )
  }),
  def({
    name: 'FP-DEV-FDC-FREE',
    category: 'device',
    label: 'FIRE DEPARTMENT CONNECTION, FREE STANDING (SIAMESE)',
    reference: 'NFPA 170 / NFPA 14 §6.4 / NFPA 13 §16.12',
    geometry: [
      rect(0, -2.2, 1.6, 2.2),
      ln(5, 0, 1.6, 0),
      ln(0, 0, -1.2, 0),
      ln(-1.2, 0, -3, 1.6),
      ln(-1.2, 0, -3, -1.6),
      ci(-3.9, 1.9, 0.95),
      ci(-3.9, -1.9, 0.95),
      ...disc(-3.9, 1.9, 0.3),
      ...disc(-3.9, -1.9, 0.3)
    ],
    ports: [port(5, 0, 0)],
    attributes: stdAttrs({ tag: [-1, 4.4], size: [-1, -4.8] })
  }),
  def({
    name: 'FP-DEV-FHC',
    category: 'device',
    label: 'FIRE HOSE CABINET',
    reference: 'NFPA 170 / NFPA 14 §7.3.3',
    geometry: [rect(-3, -1.6, 3, 1.6), ln(-3, -1.6, 3, 1.6), ci(1.5, 0.4, 0.7), ci(1.5, 0.4, 0.2), tx(-1.3, 0.9, 0.9, 'FHC')],
    ports: [],
    attributes: stdAttrs({ tag: [0, -3.0] })
  }),
  def({
    name: 'FP-DEV-BELL',
    category: 'device',
    label: 'WATER MOTOR GONG / ELECTRIC BELL',
    reference: 'NFPA 170 / NFPA 13 §8.17.1, NFPA 72',
    geometry: [ci(0, 0, 2.2), ar(0, -0.3, 1.2, 0, 180), ln(-1.2, -0.3, 1.2, -0.3), ...disc(0, -1, 0.3)],
    ports: [],
    attributes: stdAttrs({ tag: [0, -3.6] })
  })
];

// ───────────────────────────── fittings and line symbols ─────────────────────────────
const FIT_REF = 'NFPA 170 / ASME B16 piping symbols';
const arrowIn = (up: boolean): DrawEntity[] => {
  const s = up ? 1 : -1;
  return [ln(0, -1.1 * s, 0, 0.7 * s), head(0, 1.4 * s, up ? 90 : 270, 1.0, 0.6)];
};
const riserAttrs = (): SymbolAttribute[] => stdAttrs({ tag: [3.0, 0, 'left'] });
const FITTINGS: SymbolDef[] = [
  def({
    name: 'FP-FIT-RED-CON',
    category: 'fitting',
    label: 'CONCENTRIC REDUCER',
    reference: FIT_REF,
    geometry: [pl([[-2, -2], [-2, 2], [2, 1.2], [2, -1.2]], true)],
    ports: inline(2),
    attributes: stdAttrs({ tag: [0, -3.2] })
  }),
  def({
    name: 'FP-FIT-RED-ECC',
    category: 'fitting',
    label: 'ECCENTRIC REDUCER (FLAT SIDE UP)',
    reference: FIT_REF + ' / NFPA 20 §4.14',
    geometry: [pl([[-2, -2], [-2, 2], [2, 2], [2, -0.56]], true)],
    ports: inline(2),
    attributes: stdAttrs({ tag: [0, -3.2] })
  }),
  def({
    name: 'FP-FIT-CAP',
    category: 'fitting',
    label: 'PIPE CAP / PLUG',
    reference: FIT_REF,
    geometry: [pl([[0, -1.5], [0.8, -1.5], [0.8, 1.5], [0, 1.5]]), ln(0, -1.5, 0, 1.5)],
    ports: [port(0, 0, 180)],
    attributes: stdAttrs({ tag: [1.8, 0, 'left'] })
  }),
  def({
    name: 'FP-FIT-UNION',
    category: 'fitting',
    label: 'UNION',
    reference: FIT_REF,
    geometry: [rect(-1, -1.4, 1, 1.4), ln(0, -1.4, 0, 1.4)],
    ports: inline(1),
    attributes: stdAttrs({ tag: [0, -2.6] })
  }),
  def({
    name: 'FP-FIT-FLANGE',
    category: 'fitting',
    label: 'FLANGED JOINT',
    reference: FIT_REF,
    geometry: [ln(-0.45, -2, -0.45, 2), ln(0.45, -2, 0.45, 2)],
    ports: inline(0.45),
    attributes: stdAttrs({ tag: [0, -3.2] })
  }),
  def({
    name: 'FP-RISER-UP',
    category: 'fitting',
    label: 'RISER / PIPE RISING (TURNS UP)',
    reference: FIT_REF + ' / NFPA 170',
    geometry: [ci(0, 0, 2.2), ...arrowIn(true)],
    ports: [port(0, 0, 270)],
    attributes: riserAttrs()
  }),
  def({
    name: 'FP-RISER-DN',
    category: 'fitting',
    label: 'DROP / PIPE DROPPING (TURNS DOWN)',
    reference: FIT_REF + ' / NFPA 170',
    geometry: [ci(0, 0, 2.2), ...arrowIn(false)],
    ports: [port(0, 0, 90)],
    attributes: riserAttrs()
  }),
  def({
    name: 'FP-RISER-THRU',
    category: 'fitting',
    label: 'RISER / PIPE PASSING THROUGH THE FLOOR',
    reference: FIT_REF + ' / NFPA 170',
    geometry: [ci(0, 0, 2.2), ci(0, 0, 1.3), ...disc(0, 0, 0.45)],
    ports: [port(0, 0, 270)],
    attributes: riserAttrs()
  }),
  def({
    name: 'FP-PIPE-BREAK',
    category: 'fitting',
    label: 'PIPE BREAK LINE',
    reference: FIT_REF,
    geometry: [pl([[-2.5, 0], [-1, 0], [-0.5, 2], [0.5, -2], [1, 0], [2.5, 0]])],
    ports: inline(2.5),
    attributes: stdAttrs({ tag: [0, -3.2] })
  })
];

// ───────────────────────────── equipment ─────────────────────────────
const PUMP_REF = 'NFPA 170 / NFPA 20';
const pumpBody = (r: number): DrawEntity[] => {
  const k = r / 14;
  return [ci(0, 0, r), ln(-r, -3 * k, 2 * k, 13.6 * k), ln(-r, 3 * k, 2 * k, -13.6 * k)];
};
const pumpAttrs = (): SymbolAttribute[] => stdAttrs({ tag: [0, 0] });
const EQUIPMENT: SymbolDef[] = [
  def({
    name: 'FP-EQ-PUMP-ES',
    category: 'equipment',
    label: 'FIRE PUMP, END SUCTION (SCHEMATIC)',
    reference: PUMP_REF + ' §4',
    geometry: pumpBody(14),
    ports: [port(-14, 0, 180)],
    outlets: [port(2, 13.6, 90)],
    attributes: pumpAttrs().map((a) => (a.tag === 'TAG' ? { ...a, height: 3 } : a))
  }),
  def({
    name: 'FP-EQ-PUMP-SC',
    category: 'equipment',
    label: 'FIRE PUMP, HORIZONTAL SPLIT CASE (SCHEMATIC)',
    reference: PUMP_REF + ' §4',
    geometry: [...pumpBody(14), ln(-14, 0, -7, 0), ln(7, 0, 14, 0), ln(-9, 5, -4, 5), ln(4, -5, 9, -5)],
    ports: [port(-14, 0, 180)],
    outlets: [port(14, 0, 0)],
    attributes: pumpAttrs().map((a) => (a.tag === 'TAG' ? { ...a, height: 3 } : a))
  }),
  def({
    name: 'FP-EQ-PUMP-VT',
    category: 'equipment',
    label: 'FIRE PUMP, VERTICAL TURBINE (SCHEMATIC)',
    reference: PUMP_REF + ' §6',
    geometry: [...pumpBody(14), ln(0, 7, 0, 14), pl([[-6, -11], [6, -11], [4, -7], [-4, -7]], true)],
    ports: [port(-14, 0, 180)],
    outlets: [port(2, 13.6, 90)],
    attributes: pumpAttrs().map((a) => (a.tag === 'TAG' ? { ...a, height: 3 } : a))
  }),
  def({
    name: 'FP-EQ-JOCKEY',
    category: 'equipment',
    label: 'JOCKEY (PRESSURE MAINTENANCE) PUMP (SCHEMATIC)',
    reference: PUMP_REF + ' §4.25',
    geometry: pumpBody(9),
    ports: [port(-9, 0, 180)],
    outlets: [port(1.3, 8.7, 90)],
    attributes: pumpAttrs().map((a) => (a.tag === 'TAG' ? { ...a, height: 3 } : a))
  }),
  def({
    name: 'FP-EQ-CTRL',
    category: 'equipment',
    label: 'FIRE PUMP / JOCKEY CONTROLLER',
    reference: PUMP_REF + ' §10 / NFPA 70 Art. 695',
    geometry: [rect(-4, -3, 4, 3), rect(-3.2, -2.2, 3.2, 2.2), ln(-4, -3, 4, 3)],
    ports: [],
    attributes: stdAttrs({ tag: [0, -4.6] })
  }),
  def({
    name: 'FP-EQ-AGENT-NOZ',
    category: 'equipment',
    label: 'CLEAN AGENT / CO2 DISCHARGE NOZZLE',
    reference: 'NFPA 170 / NFPA 2001 / NFPA 12',
    geometry: [ci(0, 0, 1.3), ln(-2.2, 0, 2.2, 0), ln(0, -2.2, 0, 2.2), ln(-1.55, -1.55, 1.55, 1.55), ln(-1.55, 1.55, 1.55, -1.55)],
    ports: [port(0, 0, 270)],
    attributes: stdAttrs({ tag: [2.6, 1.8, 'left'], extra: [att('TIER', 'Tier(s)', 2.6, -3.6, 1.4, false, 'left'), att('ELEV', 'Elevation above FFL, m', 2.6, -5.4, 1.4, false, 'left')] })
  }),
  def({
    name: 'FP-EQ-AGENT-CYL',
    category: 'equipment',
    label: 'CLEAN AGENT / CO2 AGENT CYLINDER',
    reference: 'NFPA 170 / NFPA 2001 / NFPA 12',
    geometry: [ci(0, 0, 2.6), ci(0, 0, 1.4), ln(0, 2.6, 0, 4.4), rect(-0.9, 4.4, 0.9, 5.2)],
    ports: [port(0, 5.2, 90)],
    attributes: stdAttrs({ tag: [0, -4.2], extra: [att('AGENT', 'Agent (FM-200 / CO2)', 0, -9.6, 1.4, false)] })
  }),
  def({
    name: 'FP-EQ-EXT',
    category: 'equipment',
    label: 'PORTABLE FIRE EXTINGUISHER',
    reference: 'NFPA 170 / NFPA 10',
    geometry: [pl([[-1.9, -1.5], [1.9, -1.5], [0, 1.7]], true), ci(0, 2.6, 0.55), ...disc(0, -0.4, 0.35)],
    ports: [],
    attributes: stdAttrs({ tag: [2.6, 0, 'left'], extra: [att('UNIT', 'Unit type', 2.6, -5.4, 1.4, false, 'left'), att('RATING', 'Rating (UL 711)', 2.6, -7.2, 1.4, false, 'left')] })
  })
];

// ───────────────────────────── annotation ─────────────────────────────
const ANNOTATION: SymbolDef[] = [
  def({
    name: 'FP-TAG',
    category: 'annotation',
    label: 'EQUIPMENT / VALVE TAG',
    reference: 'NFPA 170 / drawing convention',
    geometry: [ci(0, 0, 3)],
    ports: [],
    attributes: [
      att('TAG', 'Tag', 0, 0, 2.2, true, 'center'),
      att('SIZE', 'Size', 0, -4, 1.4, false, 'center'),
      att('MODEL', 'Model / listing', 0, -5.8, 1.4, false, 'center'),
      att('REMARKS', 'Remarks', 0, -7.6, 1.4, false, 'center')
    ]
  }),
  def({
    name: 'FP-LEVEL',
    category: 'annotation',
    label: 'LEVEL MARKER (NAME AND ELEVATION)',
    reference: 'drawing convention',
    geometry: [pl([[0, 0], [-1.5, 2.6], [1.5, 2.6]], true), ln(-5, 0, 18, 0)],
    ports: [],
    attributes: [
      att('TAG', 'Level name', -2.5, 1.5, 2.2, true, 'left'),
      att('SIZE', 'Size', 2.5, 1.5, 1.4, false, 'left'),
      att('MODEL', 'Model / listing', 2.5, -1.8, 1.4, false, 'left'),
      att('REMARKS', 'Elevation', 2.5, 1.5, 2.2, true, 'left')
    ]
  }),
  def({
    name: 'FP-SECTION',
    category: 'annotation',
    label: 'SECTION / DETAIL REFERENCE',
    reference: 'drawing convention',
    geometry: [ci(0, 0, 3.5), ln(-3.5, 0, 3.5, 0)],
    ports: [],
    attributes: [
      att('TAG', 'Section letter', 0, 1.7, 2.2, true, 'center'),
      att('SIZE', 'Size', 0, -4.6, 1.4, false, 'center'),
      att('MODEL', 'Model / listing', 0, -6.4, 1.4, false, 'center'),
      att('REMARKS', 'Sheet number', 0, -1.7, 1.6, true, 'center')
    ]
  }),
  def({
    name: 'FP-NORTH',
    category: 'annotation',
    label: 'NORTH ARROW',
    reference: 'drawing convention',
    geometry: [ci(0, 0, 6), pl([[0, 7], [-2.5, -5], [0, -3], [2.5, -5]], true), so([[0, 7], [0, -3], [2.5, -5]]), tx(0, 9.5, 3.5, 'N')],
    ports: [],
    attributes: stdAttrs({ tag: [0, -8], tagVisible: false })
  })
];

export const SYMBOLS: SymbolDef[] = [...HEADS, ...VALVES, ...DEVICES, ...FITTINGS, ...EQUIPMENT, ...ANNOTATION];

const BY_NAME = new Map(SYMBOLS.map((s) => [s.name, s]));

/** Block definition by name; throws on an unknown block. */
/** Adds the blocks of another discipline (HVAC) so that the shared drawing engine can draw them. */
export function registerSymbols(defs: readonly SymbolDef[]): void {
  for (const d of defs) BY_NAME.set(d.name, d);
}

export function symbolDef(name: string): SymbolDef {
  const d = BY_NAME.get(name);
  if (!d) throw new Error(`Unknown symbol block "${name}"`);
  return d;
}

// ───────────────────────────── expansion ─────────────────────────────

/** Where one attribute's text lands in the drawing (rotated with the insert, kept readable: never upside down). */
export function attribPlacement(
  e: Ins,
  a: SymbolAttribute
): { x: number; y: number; rotationDeg: number; height: number; align: 'left' | 'center' | 'right'; text: string } {
  const r = (e.rotationDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const [dx, dy] = e.textShift ?? [0, 0];
  const x = e.x + (a.x * c - a.y * s) * e.scale + dx;
  const y = e.y + (a.x * s + a.y * c) * e.scale + dy;
  let rot = ((e.rotationDeg % 360) + 360) % 360;
  let align: 'left' | 'center' | 'right' = a.align ?? 'left';
  if (rot > 90 + 1e-9 && rot <= 270 + 1e-9) {
    rot -= 180;
    if (align === 'left') align = 'right';
  }
  if (rot > 180) rot -= 360;
  return { x, y, rotationDeg: rot, height: a.height * e.scale, align, text: e.attrs[a.tag] ?? '' };
}

/**
 * Turn an insert into plain entities (rotation, uniform scale, translation) on the insert's layer. Visible attributes
 * with a non-empty value become text. What the app shows is what AutoCAD shows.
 */
export function expandInsert(e: Ins): DrawEntity[] {
  const d = symbolDef(e.block);
  const r = (e.rotationDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const k = e.scale;
  const T = (x: number, y: number): Pt => [e.x + (x * c - y * s) * k, e.y + (x * s + y * c) * k];
  const out: DrawEntity[] = [];
  for (const g of d.geometry) {
    switch (g.kind) {
      case 'line': {
        const a = T(g.x1, g.y1);
        const b = T(g.x2, g.y2);
        out.push({ kind: 'line', layer: e.layer, x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
        break;
      }
      case 'polyline':
        out.push({ kind: 'polyline', layer: e.layer, points: g.points.map(([x, y]) => T(x, y)), closed: g.closed });
        break;
      case 'solid':
        out.push({ kind: 'solid', layer: e.layer, points: g.points.map(([x, y]) => T(x, y)) });
        break;
      case 'circle': {
        const p = T(g.cx, g.cy);
        out.push({ kind: 'circle', layer: e.layer, cx: p[0], cy: p[1], r: g.r * k });
        break;
      }
      case 'arc': {
        const p = T(g.cx, g.cy);
        out.push({ kind: 'arc', layer: e.layer, cx: p[0], cy: p[1], r: g.r * k, startDeg: g.startDeg + e.rotationDeg, endDeg: g.endDeg + e.rotationDeg });
        break;
      }
      case 'text': {
        const p = T(g.x, g.y);
        out.push({ ...g, layer: e.layer, x: p[0], y: p[1], height: g.height * k, rotationDeg: g.rotationDeg + e.rotationDeg });
        break;
      }
      case 'insert':
        throw new Error(`Symbol "${d.name}" contains a nested insert`);
    }
  }
  for (const a of d.attributes) {
    if (!a.visible) continue;
    const p = attribPlacement(e, a);
    if (!p.text) continue;
    out.push({ kind: 'text', layer: e.layer, x: p.x, y: p.y, height: p.height, text: p.text, rotationDeg: p.rotationDeg, align: p.align, vAlign: 'middle' });
  }
  return out;
}
