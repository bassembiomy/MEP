/**
 * IFC4 (ISO-10303-21, ReferenceView_V1.2) writer of the fire protection design (sub-project 6).
 * Spec: docs/superpowers/specs/2026-12-05-fire-cad-bim-export-design.md
 *
 * Units are metres. Plan x, y = drawing units × the owner level's metresPerUnit (levels share the drawing origin);
 * z is relative to the storey (IfcBuildingStorey placement z = level elevation). Elements: floor piping (pipe
 * segments and sprinklers, repeated on covered levels), standpipe stacks and hose valves, FM-200 / CO2 nozzles,
 * cylinders and pipes, pump-room equipment and the fire water tank. Every rooted entity has a deterministic GlobalId
 * (hash of the project number and a stable element key), so a re-export updates a linked Revit model in place.
 * OwnerHistory is `$` (optional in IFC4).
 */
import { standpipeAnchor } from '../riser/riserPlanOverlay';
import { cylinderRow } from '../agent/agentOverlay';
import { freshOwnerAgents } from '../agent/agentDesign';
import { extinguisherMountTopMm, levelExtinguishers } from '../floor/extinguisherLayout';
import { FE_CATALOG } from '../standards/nfpa10';
import type { FireDesignResult, FirePumpSelection } from '../fpTypes';
import { resolveLevel } from '../project/fireProjectModel';
import { pumpRoomFrame, rectCorners } from '../project/pumpRoomPlacement';
import type { FireProject, Id, Level } from '../project/fireProjectTypes';
import { outsideDiameterMm } from '../standards/pipeData';

// ─────────────────────────────── STEP primitives ───────────────────────────────

const IFC_B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** STEP string literal: `'` → `''`, `\` → `\\`, non-ASCII / control characters → `\X2\hhhh…\X0\` (UTF-16). */
export function stepString(s: string): string {
  let out = '';
  let run = '';
  const flush = (): void => {
    if (run) {
      out += `\\X2\\${run}\\X0\\`;
      run = '';
    }
  };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7e) {
      flush();
      const ch = s[i];
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch;
    } else {
      run += c.toString(16).toUpperCase().padStart(4, '0');
    }
  }
  flush();
  return `'${out}'`;
}

/** STEP real: always with a decimal point, no exponent (`4.`, `0.15`, `-3.5`). */
export function stepReal(v: number, decimals = 6): string {
  if (!Number.isFinite(v)) return '0.';
  let s = v.toFixed(decimals).replace(/0+$/, '');
  if (!s.includes('.')) s += '.';
  return s === '-0.' ? '0.' : s;
}

const NULL = '$';
const str = stepString;
const enm = (n: string): string => `.${n}.`;
const list = (items: string[]): string => `(${items.join(',')})`;

/** 128-bit string hash (cyrb128). */
function hash128(s: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** 22-character IFC GlobalId (128 bits, base 64 alphabet of IFC; the first character carries 2 bits → 0..3). */
export function ifcGlobalId(key: string): string {
  const bits = hash128(key)
    .map((w) => w.toString(2).padStart(32, '0'))
    .join('');
  let out = IFC_B64[parseInt(bits.slice(0, 2), 2)];
  for (let i = 2; i < 128; i += 6) out += IFC_B64[parseInt(bits.slice(i, i + 6), 2)];
  return out;
}

class StepModel {
  private lines: string[] = [];
  add(type: string, attrs: string[]): string {
    const id = this.lines.length + 1;
    this.lines.push(`#${id}=${type}(${attrs.join(',')});`);
    return `#${id}`;
  }
  get body(): string[] {
    return this.lines;
  }
}

// ─────────────────────────────── geometry helpers ───────────────────────────────

type V3 = [number, number, number];

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** Axis (unit direction) and a perpendicular reference direction for an element extruded along its local Z. */
function frameFor(d: V3): { axis: V3; ref: V3 } {
  const a = norm(d);
  if (Math.hypot(a[0], a[1]) < 1e-9) return { axis: [0, 0, a[2] >= 0 ? 1 : -1], ref: [1, 0, 0] };
  // cross(Z, a) is horizontal and perpendicular to a
  return { axis: a, ref: norm([-a[1], a[0], 0]) };
}

type PropVal = string | number | { length: number };

interface Storey {
  level: Level;
  ref: string;
  placement: string;
  contained: string[];
}

/** Nominal pipe OD in metres; falls back to the nominal size for sizes outside the ASME table. */
function odM(nominalIn: number): number {
  try {
    return outsideDiameterMm(nominalIn) / 1000;
  } catch {
    return nominalIn * 0.0254;
  }
}

// ─────────────────────────────── writer ───────────────────────────────

export function writeIfc(p: FireProject, fireResult: FireDesignResult | null, opts?: { timestamp?: string }): string {
  const timestamp = opts?.timestamp ?? new Date().toISOString().slice(0, 19);
  const m = new StepModel();
  const projectKey = p.info.number || p.info.name || 'project';
  const usedKeys = new Set<string>();
  const gid = (key: string): string => {
    let k = `${projectKey}:${key}`;
    for (let n = 2; usedKeys.has(k); n++) k = `${projectKey}:${key}#${n}`;
    usedKeys.add(k);
    return str(ifcGlobalId(k));
  };

  // shared geometry instances
  const origin3 = m.add('IFCCARTESIANPOINT', [list([stepReal(0), stepReal(0), stepReal(0)])]);
  const origin2 = m.add('IFCCARTESIANPOINT', [list([stepReal(0), stepReal(0)])]);
  const dirZ = m.add('IFCDIRECTION', [list([stepReal(0), stepReal(0), stepReal(1)])]);
  const dirNorth = m.add('IFCDIRECTION', [list([stepReal(0), stepReal(1)])]);
  const worldAxis = m.add('IFCAXIS2PLACEMENT3D', [origin3, NULL, NULL]);
  const pos2d = m.add('IFCAXIS2PLACEMENT2D', [origin2, NULL]);
  const solidPos = worldAxis;

  // units and contexts
  const uLen = m.add('IFCSIUNIT', ['*', '.LENGTHUNIT.', NULL, '.METRE.']);
  const uArea = m.add('IFCSIUNIT', ['*', '.AREAUNIT.', NULL, '.SQUARE_METRE.']);
  const uVol = m.add('IFCSIUNIT', ['*', '.VOLUMEUNIT.', NULL, '.CUBIC_METRE.']);
  const uAng = m.add('IFCSIUNIT', ['*', '.PLANEANGLEUNIT.', NULL, '.RADIAN.']);
  const units = m.add('IFCUNITASSIGNMENT', [list([uLen, uArea, uVol, uAng])]);
  const ctx = m.add('IFCGEOMETRICREPRESENTATIONCONTEXT', [NULL, str('Model'), '3', '1.E-05', worldAxis, dirNorth]);
  const body = m.add('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', [str('Body'), str('Model'), '*', '*', '*', '*', ctx, NULL, '.MODEL_VIEW.', NULL]);

  // spatial structure
  const project = m.add('IFCPROJECT', [gid('project'), NULL, str(p.info.name || 'Fire protection'), str(`Project ${p.info.number}`), NULL, NULL, NULL, list([ctx]), units]);
  const sitePl = m.add('IFCLOCALPLACEMENT', [NULL, worldAxis]);
  const site = m.add('IFCSITE', [gid('site'), NULL, str('Site'), NULL, NULL, sitePl, NULL, NULL, enm('ELEMENT'), NULL, NULL, NULL, NULL, NULL]);
  const bldgPl = m.add('IFCLOCALPLACEMENT', [sitePl, worldAxis]);
  const building = m.add('IFCBUILDING', [gid('building'), NULL, str(p.info.name || 'Building'), NULL, NULL, bldgPl, NULL, NULL, enm('ELEMENT'), NULL, NULL, NULL]);

  const levels = [...p.levels].sort((a, b) => a.elevationM - b.elevationM);
  const storeys = new Map<Id, Storey>();
  for (const l of levels) {
    const axis = m.add('IFCAXIS2PLACEMENT3D', [m.add('IFCCARTESIANPOINT', [list([stepReal(0), stepReal(0), stepReal(l.elevationM)])]), NULL, NULL]);
    const placement = m.add('IFCLOCALPLACEMENT', [bldgPl, axis]);
    const ref = m.add('IFCBUILDINGSTOREY', [gid(`storey:${l.id}`), NULL, str(l.name), NULL, NULL, placement, NULL, str(l.name), enm('ELEMENT'), stepReal(l.elevationM)]);
    storeys.set(l.id, { level: l, ref, placement, contained: [] });
  }
  m.add('IFCRELAGGREGATES', [gid('rel:project-site'), NULL, NULL, NULL, project, list([site])]);
  m.add('IFCRELAGGREGATES', [gid('rel:site-building'), NULL, NULL, NULL, site, list([building])]);
  if (levels.length > 0) {
    m.add('IFCRELAGGREGATES', [gid('rel:building-storeys'), NULL, NULL, NULL, building, list(levels.map((l) => (storeys.get(l.id) as Storey).ref))]);
  }

  // ── element builders
  const profileCache = new Map<string, string>();
  const circle = (r: number): string => {
    const k = `c${r.toFixed(6)}`;
    let v = profileCache.get(k);
    if (!v) {
      v = m.add('IFCCIRCLEPROFILEDEF', [enm('AREA'), NULL, pos2d, stepReal(r)]);
      profileCache.set(k, v);
    }
    return v;
  };
  const rect = (x: number, y: number): string => {
    const k = `r${x.toFixed(6)}x${y.toFixed(6)}`;
    let v = profileCache.get(k);
    if (!v) {
      v = m.add('IFCRECTANGLEPROFILEDEF', [enm('AREA'), NULL, pos2d, stepReal(x), stepReal(y)]);
      profileCache.set(k, v);
    }
    return v;
  };

  const distribution: string[] = [];
  const pipeCommon = new Map<string, { pset: string; objects: string[] }>();

  const pset = (objRef: string, key: string, name: string, props: Record<string, PropVal | undefined>): void => {
    const refs: string[] = [];
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined) continue;
      const value =
        typeof v === 'string' ? `IFCLABEL(${str(v)})` : typeof v === 'number' ? `IFCREAL(${stepReal(v)})` : `IFCPOSITIVELENGTHMEASURE(${stepReal(v.length)})`;
      refs.push(m.add('IFCPROPERTYSINGLEVALUE', [str(k), NULL, value, NULL]));
    }
    const ps = m.add('IFCPROPERTYSET', [gid(`pset:${key}:${name}`), NULL, str(name), NULL, list(refs)]);
    m.add('IFCRELDEFINESBYPROPERTIES', [gid(`rel:${key}:${name}`), NULL, NULL, NULL, list([objRef]), ps]);
  };

  interface ElementSpec {
    key: string;
    type: 'IFCPIPESEGMENT' | 'IFCFIRESUPPRESSIONTERMINAL' | 'IFCTANK' | 'IFCPUMP' | 'IFCUNITARYCONTROLELEMENT';
    name: string;
    objectType?: string;
    tag: string;
    predefined: string;
    storey: Storey;
    /** Placement origin relative to the storey, m. */
    at: V3;
    /** Local Z direction (extrusion axis); default up. */
    axis?: V3;
    /** Local X direction when no axis is given (default +X); with an axis the reference direction is derived from it. */
    refDir?: V3;
    shape: { kind: 'cyl'; r: number; depth: number } | { kind: 'box'; x: number; y: number; depth: number };
    props: Record<string, PropVal | undefined>;
    nominalDiameterM?: number;
  }

  const addElement = (s: ElementSpec): string => {
    const fr = s.axis ? frameFor(s.axis) : { axis: [0, 0, 1] as V3, ref: s.refDir ?? ([1, 0, 0] as V3) };
    const refDir = fr.ref;
    const loc = m.add('IFCCARTESIANPOINT', [list([stepReal(s.at[0]), stepReal(s.at[1]), stepReal(s.at[2])])]);
    const isDefault = fr.axis[2] === 1 && fr.axis[0] === 0 && fr.axis[1] === 0;
    const axisDir = isDefault ? NULL : m.add('IFCDIRECTION', [list(fr.axis.map((c) => stepReal(c, 8)))]);
    const isXDefault = refDir[0] === 1 && refDir[1] === 0 && refDir[2] === 0;
    const refDirRef = isXDefault ? NULL : m.add('IFCDIRECTION', [list(refDir.map((c) => stepReal(c, 8)))]);
    const a2p = m.add('IFCAXIS2PLACEMENT3D', [loc, axisDir, refDirRef]);
    const placement = m.add('IFCLOCALPLACEMENT', [s.storey.placement, a2p]);
    const profile = s.shape.kind === 'cyl' ? circle(s.shape.r) : rect(s.shape.x, s.shape.y);
    const solid = m.add('IFCEXTRUDEDAREASOLID', [profile, solidPos, dirZ, stepReal(Math.max(s.shape.depth, 0.001))]);
    const rep = m.add('IFCSHAPEREPRESENTATION', [body, str('Body'), str('SweptSolid'), list([solid])]);
    const shape = m.add('IFCPRODUCTDEFINITIONSHAPE', [NULL, NULL, list([rep])]);
    const ref = m.add(s.type, [gid(`el:${s.key}`), NULL, str(s.name), NULL, s.objectType ? str(s.objectType) : NULL, placement, shape, str(s.tag), s.predefined]);
    s.storey.contained.push(ref);
    distribution.push(ref);
    pset(ref, s.key, 'MEP_FireProtection', { Tag: s.tag, ...s.props });
    if (s.nominalDiameterM !== undefined && s.type === 'IFCPIPESEGMENT') {
      const k = s.nominalDiameterM.toFixed(6);
      let g = pipeCommon.get(k);
      if (!g) {
        const prop = m.add('IFCPROPERTYSINGLEVALUE', [str('NominalDiameter'), NULL, `IFCPOSITIVELENGTHMEASURE(${stepReal(s.nominalDiameterM)})`, NULL]);
        g = { pset: m.add('IFCPROPERTYSET', [gid(`pset:pipecommon:${k}`), NULL, str('Pset_PipeSegmentTypeCommon'), NULL, list([prop])]), objects: [] };
        pipeCommon.set(k, g);
      }
      g.objects.push(ref);
    }
    return ref;
  };

  const addPipe = (
    key: string,
    name: string,
    tag: string,
    storey: Storey,
    a: V3,
    b: V3,
    nominalIn: number,
    props: Record<string, PropVal | undefined>
  ): void => {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    addElement({
      key,
      type: 'IFCPIPESEGMENT',
      name,
      tag,
      predefined: enm('RIGIDSEGMENT'),
      storey,
      at: a,
      axis: len < 1e-9 ? [0, 0, 1] : d,
      shape: { kind: 'cyl', r: odM(nominalIn) / 2, depth: len },
      nominalDiameterM: nominalIn * 0.0254,
      props: { NominalDiameterIn: nominalIn, ...props }
    });
  };

  const levelMpu = (l: Level): number => resolveLevel(p, l.id).drawing?.metresPerUnit ?? 0.001;
  const ownerOf = (l: Level): Level => (l.typicalOf !== null ? (p.levels.find((o) => o.id === l.typicalOf) ?? l) : l);

  // ── floor piping + agents, per level (covered levels repeat their owner's content)
  for (const level of levels) {
    const st = storeys.get(level.id) as Storey;
    const owner = ownerOf(level);
    const mpu = levelMpu(level);
    const fp = owner.generated.floorPiping && !owner.generated.stale ? owner.generated.floorPiping : null;
    if (fp) {
      for (const sys of fp.systems) {
        const sysName = owner.systems.find((s) => s.id === sys.systemId)?.name ?? sys.systemId;
        const nodes = new Map(sys.nodes.map((n) => [n.id, n]));
        for (const seg of sys.segments) {
          const a = nodes.get(seg.from);
          const b = nodes.get(seg.to);
          if (!a || !b) continue;
          addPipe(
            `seg:${level.id}:${sys.systemId}:${seg.id}`,
            `Pipe ${seg.nominalIn}" ${seg.role}`,
            seg.id,
            st,
            [a.x * mpu, a.y * mpu, a.elevM],
            [b.x * mpu, b.y * mpu, b.elevM],
            seg.nominalIn,
            { Schedule: seg.schedule, SystemName: sysName, Level: level.name, Role: seg.role }
          );
        }
        for (const n of sys.nodes) {
          if (n.kind !== 'head') continue;
          addElement({
            key: `head:${level.id}:${sys.systemId}:${n.id}`,
            type: 'IFCFIRESUPPRESSIONTERMINAL',
            name: `Sprinkler ${n.label}`,
            tag: n.label,
            predefined: enm('SPRINKLER'),
            storey: st,
            at: [n.x * mpu, n.y * mpu, n.elevM],
            shape: { kind: 'cyl', r: 0.03, depth: 0.06 },
            props: { SystemName: sysName, Level: level.name, KFactor: n.k, CoverageFt2: n.coverageFt2 }
          });
        }
      }
    }

    const designs = freshOwnerAgents(p, level.id);
    if (designs) {
      const rl = resolveLevel(p, level.id);
      for (const d of designs) {
        const sysName = `${d.agent === 'fm200' ? 'FM-200' : 'CO2'} ${d.roomName}`;
        const common = { SystemName: sysName, Level: level.name };
        const nozzleType = d.agent === 'fm200' ? 'CleanAgentNozzle' : 'CO2Nozzle';
        d.nozzles.forEach((n, i) => {
          addElement({
            key: `nozzle:${level.id}:${d.roomId}:${n.id}:${i}`,
            type: 'IFCFIRESUPPRESSIONTERMINAL',
            name: `${nozzleType} ${d.roomName}`,
            objectType: nozzleType,
            tag: `N-${i + 1}`,
            predefined: enm('USERDEFINED'),
            storey: st,
            at: [n.x * mpu, n.y * mpu, n.elevM],
            shape: { kind: 'cyl', r: 0.05, depth: 0.1 },
            props: { ...common, Tier: n.tier }
          });
        });
        const topZ = d.nozzles.length > 0 ? Math.max(...d.nozzles.map((n) => n.elevM)) : d.heightM;
        d.pipes.forEach((s, i) => {
          addPipe(`agentpipe:${level.id}:${d.roomId}:${i}`, `Agent pipe ${s.sizeIn}"`, `AP-${i + 1}`, st, [s.x1 * mpu, s.y1 * mpu, topZ], [s.x2 * mpu, s.y2 * mpu, topZ], s.sizeIn, {
            Schedule: 'sch40',
            ...common
          });
        });
        const room = rl.rooms.find((r) => r.id === d.roomId);
        const row = cylinderRow(room, d, mpu);
        const cylM = 0.4;
        for (let k = 0; k < d.cylinders.count; k++) {
          const along = (k + 0.5) * cylM;
          addElement({
            key: `cyl:${level.id}:${d.roomId}:${k}`,
            type: 'IFCTANK',
            name: `${d.agent === 'fm200' ? 'FM-200' : 'CO2'} cylinder ${k + 1}`,
            tag: `CYL-${k + 1}`,
            predefined: enm('PRESSUREVESSEL'),
            storey: st,
            at: [row.cx * mpu + row.ux * along + row.vx * (cylM / 2), row.cy * mpu + row.uy * along + row.vy * (cylM / 2), 0],
            refDir: [row.ux, row.uy, 0],
            shape: { kind: 'box', x: cylM, y: cylM, depth: 1.5 },
            props: { ...common, VolumeL: d.cylinders.sizeL, FillKg: d.cylinders.fillKgEach }
          });
        }
      }
    }
  }

  // ── portable extinguishers (sub-project 10): the level layout, covered levels repeat their owner's units
  for (const level of levels) {
    const st = storeys.get(level.id) as Storey;
    const mpu = levelMpu(level);
    const rooms = resolveLevel(p, level.id).rooms;
    for (const u of levelExtinguishers(p, level.id)) {
      const ut = FE_CATALOG.find((q) => q.id === u.unitId);
      const top = extinguisherMountTopMm(u.unitId) ?? 1200;
      const h = (ut?.heightMm ?? 500) / 1000;
      addElement({
        key: `fe:${level.id}:${u.id}`,
        type: 'IFCFIRESUPPRESSIONTERMINAL',
        name: `Portable fire extinguisher ${u.unitId}`,
        objectType: 'PortableFireExtinguisher',
        tag: u.tag,
        predefined: enm('USERDEFINED'),
        storey: st,
        // origin at the top of the unit (storey elevation + mounting top), the body extends downwards
        at: [u.x * mpu, u.y * mpu, top / 1000],
        axis: [0, 0, -1],
        shape: { kind: 'cyl', r: 0.08, depth: h },
        props: {
          Level: level.name,
          Room: rooms.find((r) => r.id === u.roomId)?.name,
          Unit: u.unitId,
          Rating: ut?.ratingText,
          MountingTopMm: top,
          Standard: 'NFPA 10-2022'
        }
      });
    }
  }

  // ── standpipes and hose valves
  const sr = p.generated.riser && !p.generated.stale ? p.generated.riser : null;
  if (sr) {
    const levelById = new Map(levels.map((l) => [l.id, l]));
    /** Riser position (m) of a stack at a level: same point as the plan overlay (standpipeAnchor). */
    const riserAt = (tag: string, l: Level): { x: number; y: number } | null => {
      const owner = ownerOf(l);
      const stair = owner.stairAreas.find((s) => s.tag === tag);
      if (!stair || stair.polygon.length < 6) return null;
      const q = standpipeAnchor(owner, stair);
      const mpu = levelMpu(l);
      return { x: q.x * mpu, y: q.y * mpu };
    };
    for (const stack of sr.standpipes) {
      const lv = stack.levelIds.map((id) => levelById.get(id)).filter((l): l is Level => !!l).sort((a, b) => a.elevationM - b.elevationM);
      const common = { SystemName: 'Standpipe', Schedule: 'sch40' };
      for (let i = 0; i + 1 < lv.length; i++) {
        const A = lv[i];
        const B = lv[i + 1];
        const at = riserAt(stack.tag, A) ?? riserAt(stack.tag, B);
        if (!at) continue;
        addPipe(`sp:${stack.tag}:${A.id}:${B.id}`, `Standpipe ${stack.tag} ${stack.sizeIn}"`, `SP-${stack.tag}`, storeys.get(A.id) as Storey, [at.x, at.y, 0], [at.x, at.y, B.elevationM - A.elevationM], stack.sizeIn, {
          ...common,
          Level: A.name
        });
      }
      for (const l of lv) {
        const at = riserAt(stack.tag, l);
        if (!at) continue;
        addElement({
          key: `hv:${stack.tag}:${l.id}`,
          type: 'IFCFIRESUPPRESSIONTERMINAL',
          name: `Hose valve ${stack.tag}`,
          objectType: 'HoseValve',
          tag: `HV-${stack.tag}`,
          predefined: enm('USERDEFINED'),
          storey: storeys.get(l.id) as Storey,
          at: [at.x + odM(stack.sizeIn) / 2 + 0.06, at.y, 1.2], // NFPA 14 §7.3.1.1: 0.9–1.5 m above the floor
          shape: { kind: 'cyl', r: 0.05, depth: 0.12 },
          props: { SystemName: 'Standpipe', Level: l.name, NominalDiameterIn: 2.5 }
        });
      }
    }
  }

  // ── pump room and tank
  if (fireResult) {
    const result = fireResult;
    const frame = pumpRoomFrame(p, result.room.pose);
    if (frame) {
      const st = storeys.get(frame.levelId);
      if (st) {
        const selections = new Map<string, FirePumpSelection>();
        for (const pmp of result.pumps.mainPumps) selections.set(pmp.tag, pmp);
        for (const b of result.boosters) for (const pmp of b.pumps) selections.set(pmp.tag, pmp);
        const jockeys = new Map(result.pumps.jockeys.map((j) => [j.tag, j]));
        for (const b of result.boosters) jockeys.set(b.jockey.tag, b.jockey);
        const PUMP_ENUM: Record<string, string> = {
          'end-suction': 'ENDSUCTION',
          'horizontal-split-case': 'SPLITCASE',
          'vertical-inline': 'VERTICALINLINE',
          'vertical-turbine': 'VERTICALTURBINE'
        };
        for (const e of result.room.equipment) {
          if (e.kind === 'drain-pit') continue;
          const c = frame.to(e.rect.x + e.rect.w / 2, e.rect.y + e.rect.h / 2);
          const at: V3 = [c.x * frame.mpu, c.y * frame.mpu, 0];
          const refDir: V3 = [frame.ex.x, frame.ex.y, 0];
          const footprint = { x: e.rect.w / 1000, y: e.rect.h / 1000 };
          const common = { SystemName: 'Fire pump room', Level: st.level.name };
          if (e.kind === 'fire-pump' || e.kind === 'jockey-pump') {
            const sel = selections.get(e.tag);
            const jk = jockeys.get(e.tag);
            addElement({
              key: `pump:${e.tag}`,
              type: 'IFCPUMP',
              name: e.label,
              objectType: e.kind === 'jockey-pump' ? 'JockeyPump' : undefined,
              tag: e.tag,
              predefined: enm(sel ? (PUMP_ENUM[sel.pumpType] ?? 'USERDEFINED') : 'USERDEFINED'),
              storey: st,
              at,
              refDir,
              shape: { kind: 'box', ...footprint, depth: 1.0 },
              props: {
                ...common,
                RatedFlowGpm: sel?.ratedFlowGpm ?? jk?.ratedFlowGpm,
                RatedNetPressurePsi: sel?.ratedNetPressurePsi ?? jk?.ratedNetPressurePsi,
                DriverKw: sel?.driverKw,
                DriverHp: sel?.driverHp ?? jk?.motorHp
              }
            });
          } else if (e.kind === 'controller' || e.kind === 'transfer-switch') {
            addElement({
              key: `ctrl:${e.tag}`,
              type: 'IFCUNITARYCONTROLELEMENT',
              name: e.label,
              tag: e.tag,
              predefined: enm('CONTROLPANEL'),
              storey: st,
              at,
              refDir,
              shape: { kind: 'box', ...footprint, depth: 1.8 },
              props: common
            });
          } else if (e.kind === 'fuel-tank') {
            addElement({
              key: `fuel:${e.tag}`,
              type: 'IFCTANK',
              name: e.label,
              objectType: 'FuelTank',
              tag: e.tag,
              predefined: enm('STORAGE'),
              storey: st,
              at,
              refDir,
              shape: { kind: 'box', ...footprint, depth: 1.0 },
              props: common
            });
          }
        }
      }
    }
    const t = p.tank;
    const tankStorey = t ? storeys.get(t.levelId) : undefined;
    if (t && tankStorey) {
      const mpu = levelMpu(tankStorey.level);
      const c = rectCorners(t.rect, mpu);
      const cx = ((c[0] + c[4]) / 2) * mpu;
      const cy = ((c[1] + c[5]) / 2) * mpu;
      addElement({
        key: 'tank',
        type: 'IFCTANK',
        name: `Fire water tank ${result.tank.material}`,
        tag: 'FWT-1',
        predefined: enm('STORAGE'),
        storey: tankStorey,
        at: [cx, cy, t.floorOffsetM],
        refDir: [Math.cos(t.rect.angleRad), Math.sin(t.rect.angleRad), 0],
        shape: { kind: 'box', x: t.rect.lengthM, y: t.rect.widthM, depth: result.tank.totalInternalHeightM },
        props: {
          SystemName: 'Fire water supply',
          Level: tankStorey.level.name,
          EffectiveVolumeM3: result.tank.providedEffectiveM3,
          Material: result.tank.material,
          Compartments: result.tank.compartments
        }
      });
    }
  }

  // ── grouped pset relations, system, containment
  for (const [k, g] of pipeCommon) {
    m.add('IFCRELDEFINESBYPROPERTIES', [gid(`rel:pipecommon:${k}`), NULL, NULL, NULL, list(g.objects), g.pset]);
  }
  if (distribution.length > 0) {
    const system = m.add('IFCDISTRIBUTIONSYSTEM', [gid('system:fire-protection'), NULL, str('Fire protection'), NULL, NULL, NULL, enm('FIREPROTECTION')]);
    m.add('IFCRELASSIGNSTOGROUP', [gid('rel:system-members'), NULL, NULL, NULL, list(distribution), NULL, system]);
  }
  for (const l of levels) {
    const st = storeys.get(l.id) as Storey;
    if (st.contained.length > 0) {
      m.add('IFCRELCONTAINEDINSPATIALSTRUCTURE', [gid(`rel:contained:${l.id}`), NULL, str(st.level.name), NULL, list(st.contained), st.ref]);
    }
  }

  const header = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    `FILE_NAME(${str(`${p.info.number || 'fire-protection'}.ifc`)},${str(timestamp)},(${str(p.info.designer || '')}),(${str('')}),${str('MEP fire protection design')},${str('MEP Fire CAD/BIM export')},${str('')});`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;'
  ];
  return [...header, ...m.body, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}
