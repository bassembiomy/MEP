/**
 * Building model of the three disciplines. Metres: x to the right and y up on the plan, z up from the project zero.
 * Every element comes from a parametric family with real sizes and names the document its sizes come from.
 */
export type V2 = [number, number];
export type V3 = [number, number, number];

/** Solids. `prism`: vertical extrusion; `zb` / `zt` give a bottom or top level per corner (transitions). `rod`: pipe or cone. */
export type Part =
  | { k: 'prism'; pts: V2[]; z0: number; z1: number; zb?: number[]; zt?: number[] }
  | { k: 'rod'; a: V3; b: V3; r: number; r2?: number };

export type Discipline = 'HVAC' | 'FIRE' | 'PLUMBING' | 'BUILDING';
export type SystemId =
  | 'SUPPLY' | 'RETURN' | 'REFRIGERANT' | 'CONDENSATE' | 'HVAC-EQUIPMENT'
  | 'SPRINKLER' | 'STANDPIPE' | 'AGENT' | 'FIRE-PUMP'
  | 'COLD-WATER' | 'HOT-WATER' | 'DRAINAGE' | 'GARAGE-DRAIN' | 'STORM' | 'SANITARY'
  | 'WALL' | 'COLUMN' | 'SLAB';

export type Category =
  | 'duct' | 'duct-fitting' | 'flex-duct' | 'damper' | 'air-terminal' | 'unit' | 'outdoor-unit'
  | 'pipe' | 'pipe-fitting' | 'valve' | 'sprinkler' | 'nozzle' | 'extinguisher' | 'pump' | 'tank' | 'equipment'
  | 'fixture' | 'drain' | 'chamber' | 'support' | 'wall' | 'column' | 'slab';

export interface BimElement {
  id: string;
  disc: Discipline;
  system: SystemId;
  cat: Category;
  /** Family and type as in a BIM library, e.g. "Rectangular duct elbow, radius 1.5 W" and "600x250". */
  family: string;
  type: string;
  levelId: string;
  parts: Part[];
  /** Insulation around the solid, m. */
  ins?: number;
  /** Standard or data the sizes come from. */
  ref: string;
  /** Networks the element belongs to; elements of one network touch by design. */
  nets: string[];
  props?: Record<string, string | number>;
}

export interface BimLevel {
  id: string;
  name: string;
  /** Finished floor level, m from the project zero. */
  elev: number;
  /** Floor to floor, m. */
  height: number;
  /** Thickness of the slab above, m. */
  slab: number;
  /** Depth of the beams below that slab, m. */
  beam: number;
  /** Suspended ceiling above the floor, m; null = open to the slab. */
  ceiling: number | null;
  /** Matching levels of the discipline projects; plumbing by storey number. */
  hvac: string | null;
  fire: string | null;
  plumbing: number | null;
  /** Services below the beams, top one first. */
  order: Band[];
  /** Centre level above the floor typed by the user, m. */
  fixed: Partial<Record<Band, number>>;
  /** Small pipes share one layer and step around each other at crossings; saves height. */
  shared?: boolean;
}
export type Band = 'supply' | 'return' | 'sprinkler' | 'water' | 'refrigerant';
export const BANDS: Band[] = ['supply', 'return', 'sprinkler', 'water', 'refrigerant'];
export const BAND_NAMES: Record<Band, string> = { supply: 'Supply duct', return: 'Return duct', sprinkler: 'Sprinkler pipe', water: 'Water pipe', refrigerant: 'Refrigerant pipe' };

export interface BandPlace {
  band: Band;
  /** Largest depth with insulation, m. */
  depth: number;
  /** Centre above the project zero, m. */
  z: number;
}
export interface LevelZones {
  levelId: string;
  bands: BandPlace[];
  soffit: number;
  beamBottom: number;
  ceiling: number | null;
  /** Height the services take below the beams and the height that is there, m. */
  needed: number;
  available: number;
}

export interface Opening { tag: string; levelId: string; kind: 'wall' | 'slab'; x: number; y: number; z: number; w: number; h: number; elementId: string; system: SystemId; size: string }
export interface ModelNote { status: 'INFO' | 'WARN' | 'FAIL'; text: string; ref?: string }

export interface BimModel {
  name: string;
  levels: BimLevel[];
  zones: LevelZones[];
  elements: BimElement[];
  openings: Opening[];
  rooms: { levelId: string; name: string; pts: V2[] }[];
  notes: ModelNote[];
  /** Condensate drain pumps on each HVAC level. */
  drainPumps: Record<string, number>;
  /** Extinguishers of the calculation while no level shows them on its plan: they are not elements yet. */
  unplacedExtinguishers: { unitId: string; qty: number }[];
}

export interface SystemStyle { name: string; color: string; layer: string; aci: number }
export const SYSTEMS: Record<SystemId, SystemStyle & { disc: Discipline }> = {
  SUPPLY: { name: 'Supply air', color: '#3b82f6', layer: 'M-DUCT-SUPL', aci: 5, disc: 'HVAC' },
  RETURN: { name: 'Return air', color: '#d946ef', layer: 'M-DUCT-RETN', aci: 6, disc: 'HVAC' },
  REFRIGERANT: { name: 'Refrigerant', color: '#f59e0b', layer: 'M-REFG-PIPE', aci: 30, disc: 'HVAC' },
  CONDENSATE: { name: 'Condensate drain', color: '#22c55e', layer: 'M-CNDS-PIPE', aci: 92, disc: 'HVAC' },
  'HVAC-EQUIPMENT': { name: 'HVAC units', color: '#93c5fd', layer: 'M-HVAC-EQPM', aci: 151, disc: 'HVAC' },
  SPRINKLER: { name: 'Sprinklers', color: '#ef4444', layer: 'F-SPKL-PIPE', aci: 1, disc: 'FIRE' },
  STANDPIPE: { name: 'Standpipes and fire main', color: '#b91c1c', layer: 'F-STAN-PIPE', aci: 12, disc: 'FIRE' },
  AGENT: { name: 'Clean agent / CO2', color: '#fb7185', layer: 'F-AGNT-PIPE', aci: 11, disc: 'FIRE' },
  'FIRE-PUMP': { name: 'Fire pump room and tank', color: '#dc2626', layer: 'F-PUMP-EQPM', aci: 14, disc: 'FIRE' },
  'COLD-WATER': { name: 'Cold water', color: '#06b6d4', layer: 'P-DOMW-CPIP', aci: 4, disc: 'PLUMBING' },
  'HOT-WATER': { name: 'Hot water', color: '#f97316', layer: 'P-DOMW-HPIP', aci: 20, disc: 'PLUMBING' },
  DRAINAGE: { name: 'Drainage and vent', color: '#84cc16', layer: 'P-SANR-PIPE', aci: 3, disc: 'PLUMBING' },
  'GARAGE-DRAIN': { name: 'Garage drainage', color: '#65a30d', layer: 'P-GARR-PIPE', aci: 82, disc: 'PLUMBING' },
  STORM: { name: 'Storm water', color: '#14b8a6', layer: 'P-STRM-PIPE', aci: 132, disc: 'PLUMBING' },
  SANITARY: { name: 'Fixtures and tanks', color: '#e2e8f0', layer: 'P-SANR-FIXT', aci: 9, disc: 'PLUMBING' },
  WALL: { name: 'Walls', color: '#a8a29e', layer: 'A-WALL', aci: 8, disc: 'BUILDING' },
  COLUMN: { name: 'Columns', color: '#78716c', layer: 'S-COLS', aci: 253, disc: 'BUILDING' },
  SLAB: { name: 'Slabs', color: '#57534e', layer: 'S-SLAB', aci: 252, disc: 'BUILDING' }
};
export const SYSTEM_IDS = Object.keys(SYSTEMS) as SystemId[];

export const rectPts = (x: number, y: number, w: number, d: number, turnDeg = 0): V2[] => {
  const a = (turnDeg * Math.PI) / 180;
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as V2[]).map(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]);
};
export const box = (x: number, y: number, w: number, d: number, z0: number, z1: number, turnDeg = 0): Part => ({ k: 'prism', pts: rectPts(x, y, w, d, turnDeg), z0, z1 });
export const rod = (a: V3, b: V3, r: number, r2?: number): Part => ({ k: 'rod', a, b, r, ...(r2 === undefined ? {} : { r2 }) });
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dist3 = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Axis aligned box x0,y0,z0,x1,y1,z1 of solids. */
export function boundsOf(parts: readonly Part[], grow = 0): [number, number, number, number, number, number] {
  const b: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number, z: number, r = 0): void => {
    b[0] = Math.min(b[0], x - r); b[1] = Math.min(b[1], y - r); b[2] = Math.min(b[2], z - r);
    b[3] = Math.max(b[3], x + r); b[4] = Math.max(b[4], y + r); b[5] = Math.max(b[5], z + r);
  };
  for (const p of parts) {
    if (p.k === 'prism') for (const [x, y] of p.pts) { add(x, y, p.z0); add(x, y, p.z1); }
    else {
      // the round face reaches out only at right angles to the axis
      const l = dist3(p.a, p.b) || 1;
      for (const [q, r] of [[p.a, p.r], [p.b, p.r2 ?? p.r]] as const) {
        const e = [0, 1, 2].map((i) => r * Math.sqrt(Math.max(0, 1 - ((p.b[i] - p.a[i]) / l) ** 2)));
        add(q[0] - e[0], q[1] - e[1], q[2] - e[2]);
        add(q[0] + e[0], q[1] + e[1], q[2] + e[2]);
      }
    }
  }
  return [b[0] - grow, b[1] - grow, b[2] - grow, b[3] + grow, b[4] + grow, b[5] + grow];
}
