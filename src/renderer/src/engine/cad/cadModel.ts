/**
 * Intermediate CAD model shared by the DXF text reader and the DWG (libredwg) mapper.
 * Both readers build a `CadDoc`; `explodeCad` (cadExplode.ts) turns it into flat LINE / LWPOLYLINE / CIRCLE / TEXT.
 * All angles here are RADIANS. Coordinates are 2D (z is ignored for plan drawings).
 */
export interface Pt {
  x: number
  y: number
}

/** A polyline vertex; `bulge` belongs to the segment that STARTS at this vertex (tan of a quarter of the sweep). */
export interface BulgePt extends Pt {
  bulge: number
}

export interface CadLayer {
  /** ACI colour number (negative in DXF means the layer is off; stored already as a positive value here). */
  color: number
  off: boolean
  frozen: boolean
}

/** Properties every drawing entity carries. */
export interface CadBase {
  layer: string
  /** ACI colour: 256 / undefined = BYLAYER, 0 = BYBLOCK. */
  color?: number
  /** Explicit true colour as '#rrggbb' (DXF group 420), wins over `color`. */
  rgb?: string
  /** Extrusion direction has z < 0: the entity's OCS is mirrored in X (x -> -x). */
  flip?: boolean
}

export type HatchEdge =
  | { kind: 'line'; a: Pt; b: Pt }
  | { kind: 'arc'; c: Pt; r: number; a0: number; a1: number; ccw: boolean }
  | { kind: 'ellipse'; c: Pt; major: Pt; ratio: number; t0: number; t1: number; ccw: boolean }
  | { kind: 'spline'; degree: number; knots: number[]; ctrl: Pt[]; weights: number[] }

export type HatchPath =
  | { kind: 'poly'; pts: BulgePt[]; closed: boolean }
  | { kind: 'edges'; edges: HatchEdge[] }

export type CadEntity = CadBase &
  (
    | { kind: 'LINE'; a: Pt; b: Pt }
    | { kind: 'CIRCLE'; c: Pt; r: number }
    | { kind: 'ARC'; c: Pt; r: number; a0: number; a1: number }
    | { kind: 'POLY'; pts: BulgePt[]; closed: boolean }
    | { kind: 'ELLIPSE'; c: Pt; major: Pt; ratio: number; t0: number; t1: number }
    | { kind: 'SPLINE'; degree: number; knots: number[]; ctrl: Pt[]; weights: number[]; fit: Pt[]; closed: boolean }
    | { kind: 'HATCH'; paths: HatchPath[] }
    | { kind: 'SOLID'; pts: Pt[] }
    | { kind: 'TEXT'; p: Pt; text: string }
    | { kind: 'DIMENSION'; block: string }
    | {
        kind: 'INSERT'
        name: string
        p: Pt
        sx: number
        sy: number
        rot: number
        cols: number
        rows: number
        colSp: number
        rowSp: number
        /** ATTRIB values attached to this INSERT, already positioned in WCS of the insert's own space. */
        attribs: Array<CadBase & { kind: 'TEXT'; p: Pt; text: string }>
      }
  )

export interface CadBlock {
  name: string
  base: Pt
  entities: CadEntity[]
}

export interface CadDoc {
  insUnits: number | null
  layers: Map<string, CadLayer>
  /** Keyed by upper-case block name. */
  blocks: Map<string, CadBlock>
  /** Model-space entities (paper space already removed). */
  entities: CadEntity[]
}
