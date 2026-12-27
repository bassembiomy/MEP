/**
 * Format-neutral 2D drawing model. One model → two serializers:
 *   - dxfWriter.ts  : AutoCAD ASCII DXF, millimetre model space
 *   - svgRenderer.ts: SVG preview used in the application (what you see = what is exported)
 *
 * Coordinates: model space millimetres, +x right, +y up (CAD convention).
 * Text strings may contain AutoCAD control codes %%c (Ø), %%d (°), %%p (±).
 */

export type Linetype = 'CONTINUOUS' | 'DASHED' | 'HIDDEN' | 'CENTER' | 'PHANTOM';

export interface LayerDef {
  name: string;
  /** AutoCAD Color Index 1..255 (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 white/black, 8 grey). */
  color: number;
  linetype: Linetype;
  /** Plotted lineweight in mm (0.13, 0.18, 0.25, 0.35, 0.50, 0.70) — used by the SVG preview. */
  lineweightMm: number;
  description: string;
}

export type TextAlign = 'left' | 'center' | 'right';
export type TextVAlign = 'baseline' | 'bottom' | 'middle' | 'top';

export type DrawEntity =
  | { kind: 'line'; layer: string; x1: number; y1: number; x2: number; y2: number; linetype?: Linetype }
  | { kind: 'polyline'; layer: string; points: [number, number][]; closed: boolean; linetype?: Linetype }
  | { kind: 'circle'; layer: string; cx: number; cy: number; r: number; linetype?: Linetype }
  /** Arc drawn counter-clockwise from startDeg to endDeg (DXF convention). */
  | { kind: 'arc'; layer: string; cx: number; cy: number; r: number; startDeg: number; endDeg: number }
  | {
      kind: 'text';
      layer: string;
      x: number;
      y: number;
      height: number;
      text: string;
      rotationDeg: number;
      align: TextAlign;
      vAlign: TextVAlign;
    }
  /** Filled triangle / quadrilateral (arrowheads, filled symbols). 3 or 4 points, in drawing order. */
  | { kind: 'solid'; layer: string; points: [number, number][] }
  /**
   * Block insert (AutoCAD INSERT with ATTRIBs). The block is a SymbolDef from symbolLibrary.ts: unit geometry where
   * 1 unit = 1 paper mm, x along the pipe, origin on the pipe centreline. `scale` is uniform; `attrs` maps attribute tags
   * (TAG, SIZE, MODEL, REMARKS, ...) to their values; rotation is counter-clockwise in degrees.
   */
  | { kind: 'insert'; layer: string; block: string; x: number; y: number; rotationDeg: number; scale: number; attrs: Record<string, string>; /** Moves the attribute texts, model mm. */ textShift?: [number, number] }
  /**
   * Aligned dimension of p1-p2 (AutoCAD DIMENSION). `offset` is the signed distance of the dimension line, model mm, positive
   * to the left of p1->p2; `scale` is the sheet scale. `text` replaces the measured length (details not drawn to sheet scale).
   */
  | { kind: 'dimension'; layer: string; x1: number; y1: number; x2: number; y2: number; offset: number; scale: number; text?: string; /** Paper mm along the line. */ textShift?: number; textBelow?: boolean }
  /** 45 degree line hatch of a closed polygon (AutoCAD HATCH, ANSI31). `spacing` = distance between lines, model mm. */
  | { kind: 'hatch'; layer: string; points: [number, number][]; spacing: number };

/** Connection point of a symbol, in block units. `dirDeg` points from the symbol outwards, towards the connecting pipe. */
export interface SymbolPort {
  x: number;
  y: number;
  dirDeg: number;
}

export interface SymbolAttribute {
  tag: string;
  prompt: string;
  /** Anchor in block units. */
  x: number;
  y: number;
  /** Text height in block units (paper mm at scale 1). */
  height: number;
  visible: boolean;
  /** Horizontal justification about the anchor (middle vertically). Default 'left'. */
  align?: 'left' | 'center';
}

export type SymbolCategory = 'head' | 'valve' | 'device' | 'fitting' | 'equipment' | 'annotation';

/** Library symbol = AutoCAD block definition. */
export interface SymbolDef {
  /** AutoCAD block name, e.g. 'FP-VLV-OSY-TS'. */
  name: string;
  category: SymbolCategory;
  /** Legend text, e.g. 'OS&Y GATE VALVE WITH TAMPER SWITCH'. */
  label: string;
  /** Standard reference, e.g. 'NFPA 170 / NFPA 13 §16.9'. */
  reference: string;
  /** Unit block; entities are on layer '0' and take the layer of the insert. No nested inserts. */
  geometry: DrawEntity[];
  /** Pipe connection points. In-line items: [-L/2, 0] and [L/2, 0]. Side items (angle valves, stubs): the inlet. */
  ports: SymbolPort[];
  /** Secondary connections that are not on the pipe axis (drain / hose / discharge outlets). */
  outlets?: SymbolPort[];
  attributes: SymbolAttribute[];
}

export interface SheetInfo {
  number: string; // FP-101
  title: string;
  /** Drawing scale denominator (50 → 1:50). Paper sizes below are in paper mm. */
  scale: number;
  paper: 'A1' | 'A2' | 'A3';
  paperWidthMm: number;
  paperHeightMm: number;
  /** Lower-left corner of the sheet frame in model space (mm). */
  originX: number;
  originY: number;
}

export interface Drawing {
  title: string;
  layers: LayerDef[];
  entities: DrawEntity[];
  sheets: SheetInfo[];
  /** Definitions of every block used by an `insert` entity (filled by DrawingBuilder.build). */
  blocks?: SymbolDef[];
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
