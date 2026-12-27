/** HVAC families: duct pieces with their fittings, flexible ducts, dampers, air devices, units, refrigerant pipes. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import type { HvacLevel } from '../hvacProject/hvacProjectFile';
import type { DuctPiece } from '../ducts/ductGeometry';
import { CONDENSER, ductWidthMm, freeReturnFace, refrigerantRoute, terminalWidthMm, unitShape, unitTurn, wallTurn, zoneDuctGeometry } from '../hvacDrawing/components';
import { catalogOf } from '../hvacDrawing/hvacData';
import { isReturn, outdoorTags, outdoorUnitsOf, terminalMarks, terminalsOf, unitTags, unitsOf } from '../hvacDrawing/tags';
import { type Band, type BimElement, type LevelZones, type ModelNote, type Part, type V2, type V3, box, lerp, rectPts, rod } from './bimTypes';
import { PlacedParts } from './clash';
import { convexPieces, overlap2, pointIn, polyDist } from './geom2';
import { CONDENSATE_FALL, type CondensateDesign, condensateSize } from '../hvacCondensate';
import { type PipeEdge, buildPipes } from './pipeFamilies';
import { type EndPieces, RouteMap, endPieces, treePipes, unitTargets } from './routeTree';

export type ToWorld = (x: number, y: number) => V2;
const DUCT_INS = 0.025;
const PIPE_INS = 0.019;
const GAS_OD = 0.0159;
const LIQ_OD = 0.0095;
const SMACNA = 'SMACNA HVAC Duct Construction Standards, Metal and Flexible';
const HEIGHT = { cassette: 0.3, 'high-wall': 0.3, packaged: 1.2, ahu: 1.4 } as Record<string, number>;

export function unitHeight(z: Zone): { h: number; sure: boolean } {
  const d = catalogOf(z)?.dimensionsIn;
  const std = z.systemType !== 'high-wall' && d ? d.height * 0.0254 : 0;
  return std ? { h: std, sure: true } : { h: HEIGHT[z.systemType ?? ''] ?? 0.3, sure: false };
}
export function hvacDepths(l: HvacLevel): Partial<Record<Band, number>> {
  const out: Partial<Record<Band, number>> = {};
  for (const z of l.zones) {
    for (const d of z.ducts) {
      const band = d.type === 'return' ? 'return' : 'supply';
      const h = (d.shape === 'round' ? ductWidthMm(d) : d.heightIn * 25) / 1000 + 2 * DUCT_INS;
      out[band] = Math.max(out[band] ?? 0, h);
    }
    if (outdoorUnitsOf(z).length && unitsOf(z).length) out.refrigerant = 0.06;
  }
  return out;
}

const world = (at: ToWorld) => (x: number, y: number): V2 => { const [a, b] = at(x, y); return [a * 1000, b * 1000]; };
const m2 = (p: readonly V2[]): V2[] => p.map(([x, y]) => [x / 1000, y / 1000]);

/** True when a return duct passes over or under a supply duct of the level. */
export function ductsCross(l: HvacLevel, project: ProjectMetadata, at: ToWorld): boolean {
  const all = l.zones.flatMap((z) => zoneDuctGeometry(z, project, world(at)).pieces.filter((p) => p.kind !== 'flex' && p.kind !== 'connector' && p.outline.length > 2).map((p) => ({ s: p.service, c: convexPieces(m2(p.outline)) })));
  const [a, b] = ['supply', 'return'].map((s) => all.filter((p) => p.s === s).flatMap((p) => p.c));
  const near = b.map((q) => ({ q, x0: Math.min(...q.map((v) => v[0])), x1: Math.max(...q.map((v) => v[0])), y0: Math.min(...q.map((v) => v[1])), y1: Math.max(...q.map((v) => v[1])) }));
  return a.some((p) => {
    const [x0, x1, y0, y1] = [Math.min(...p.map((v) => v[0])), Math.max(...p.map((v) => v[0])), Math.min(...p.map((v) => v[1])), Math.max(...p.map((v) => v[1]))];
    return near.some((n) => n.x0 < x1 && n.x1 > x0 && n.y0 < y1 && n.y1 > y0 && overlap2(p, n.q) > 0.005);
  });
}

const FAMILY: Partial<Record<DuctPiece['kind'], string>> = {
  straight: 'Rectangular duct, galvanized steel', elbow: 'Rectangular radius elbow', 'vaned-elbow': 'Rectangular square elbow with turning vanes', reducer: 'Rectangular transition, flat on top',
  'take-off': 'Rectangular 45 deg entry take-off', connector: 'Flexible connector', spigot: 'Round spigot with damper'
};
const size = (p: DuctPiece): string => (p.round ? `Ø${Math.round(p.widthMm)}` : `${Math.round(p.widthMm)}x${Math.round(p.heightMm)}`);

export type LaterPipes = (placed: PlacedParts, others: readonly BimElement[], quick: boolean) => BimElement[];
export function hvacElements(l: HvacLevel, levels: readonly HvacLevel[], project: ProjectMetadata, at: ToWorld, zones: LevelZones, floor: { elev: number; id: string; top: boolean; slabTop: number }, notes: ModelNote[], condensate?: { design: CondensateDesign; /** Top of the riser of the level below. */ below: number | null; /** Without the search for free ways. */ quick: boolean; done: (z: number, pumps: number) => void }, /** Takes the refrigerant lines, to be made when all other parts are there. */ later?: LaterPipes[]): BimElement[] {
  const out: BimElement[] = [];
  // refrigerant pipes that are in place
  const lines = new PlacedParts([], 0.025);
  const reserved: BimElement[] = [];
  /** Line sets that are made already. */
  const made = new Set<string>();
  const all = levels.flatMap((q) => q.zones);
  const tags = unitTags(all);
  const cuTags = outdoorTags(all);
  const marks = terminalMarks(all);
  const ceiling = zones.ceiling ?? floor.elev + 2.6;
  const band = (b: Band): { z: number; depth: number } => zones.bands.find((q) => q.band === b) ?? { z: zones.beamBottom - 0.2, depth: 0.2 };

  for (const z of l.zones) {
    const net = `H-${z.id}`;
    const base = { disc: 'HVAC' as const, levelId: floor.id };
    const room = { Room: z.name };
    const shape = unitShape(z);
    const { h, sure } = unitHeight(z);
    const big = z.systemType === 'packaged' || z.systemType === 'ahu';
    const geo = zoneDuctGeometry(z, project, world(at));
    const terminals = terminalsOf(z).map((t) => ({ t, p: at(t.x, t.y), half: terminalWidthMm(t.size) / 2000, ret: isReturn(t) }));
    /** Nearest duct of a service: the point just inside it, the height of its axis and its depth. */
    const collar = (svc: 'supply' | 'return', p: V2, reach = 1.5): { at: V2; z: number; h: number } | null => {
      let best: { at: V2; z: number; h: number; d: number } | null = null;
      const b = band(svc);
      for (const q of geo.pieces) {
        if (q.service !== svc || q.kind === 'flex' || q.kind === 'spigot' || q.outline.length < 3) continue;
        const h = q.heightMm / 1000;
        const { at: e, d } = pointIn(p, m2(q.outline), 0.06);
        if (!best || d < best.d) best = { d, z: b.z + b.depth / 2 - DUCT_INS - h / 2, h, at: e };
      }
      return best && best.d <= reach ? best : null;
    };
    // units first: ducts have to meet them
    const units = unitsOf(z);
    const S = band('supply');
    const hung = !big && z.systemType !== 'high-wall' && z.systemType !== 'cassette';
    const roofUnit = z.systemType === 'packaged' && floor.top;
    const zu = z.systemType === 'high-wall' ? floor.elev + Math.min(2.3, ceiling - floor.elev - 0.35) + h / 2
      : z.systemType === 'cassette' ? ceiling + h / 2
        : roofUnit ? floor.slabTop + 0.3 + h / 2
          : big ? floor.elev + 0.1 + h / 2 : Math.min(S.z, zones.beamBottom - 0.03 - h / 2);
    units.forEach((u, i) => {
      const [x, y] = at(u.x, u.y);
      const turn = unitTurn(z, u);
      const tag = tags.get(z.id)?.[i] ?? `U-${i + 1}`;
      const w = shape.w / 1000;
      const d = w * shape.ratio;
      const parts: Part[] = [box(x, y, w, d, zu - h / 2, zu + h / 2, turn)];
      if (z.systemType === 'cassette') parts.push(box(x, y, w + 0.1, d + 0.1, ceiling - 0.03, ceiling, turn));
      if (big) parts.push(box(x, y, w + 0.2, d + 0.2, zu - h / 2 - (roofUnit ? 0.3 : 0.1), zu - h / 2, turn));
      if (hung || z.systemType === 'cassette') for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const a = (turn * Math.PI) / 180;
        const [ux, uy] = [(sx * (w + 0.05)) / 2, (sy * d) / 2.6];
        const q: V2 = [x + ux * Math.cos(a) - uy * Math.sin(a), y + ux * Math.sin(a) + uy * Math.cos(a)];
        parts.push(rod([q[0], q[1], zu], [q[0], q[1], zones.soffit], 0.005));
      }
      const names: Record<string, string> = { cassette: 'Four way cassette unit', 'high-wall': 'High wall unit', packaged: roofUnit ? 'Packaged rooftop unit on curb' : 'Packaged unit', ahu: 'Air handling unit on plinth' };
      out.push({
        ...base, id: `${net}-u${i}`, system: 'HVAC-EQUIPMENT', cat: 'unit', family: names[z.systemType ?? ''] ?? 'Concealed ducted unit', type: z.catalogModel || 'Model not selected', parts, nets: [net, `${net}-cd`, `${net}-r${i % Math.max(1, outdoorUnitsOf(z).length)}`],
        ref: sure ? 'Manufacturer catalogue dimensions' : 'Typical dimensions, confirm with the approved submittal', props: { Tag: tag, ...room, 'Height mm': Math.round(h * 1000), 'Hanging access': hung ? 'IMC 306.1: keep the space below free' : '' }
      });
      // grilles in the casing of the unit, where no duct fits
      for (const svc of ['return', 'supply'] as const) {
        const ret = svc === 'return';
        if (ret ? !z.freeReturn?.includes(i) : !z.freeSupply) continue;
        const face = freeReturnFace(z, u, !ret);
        const total = z.freeSupply ?? z.diffusers.filter((q) => !isReturn(q)).reduce((a, q) => a + q.cfm, 0);
        const cfm = Math.round((total * (ret ? 0.9 : 1)) / units.length);
        const name = ret ? 'Return air grille' : 'Supply air grille';
        const system = ret ? 'RETURN' as const : 'SUPPLY' as const;
        const grille = { ...base, id: `${net}-u${i}-${ret ? 'grille' : 'supply-grille'}`, system, cat: 'air-terminal' as const, nets: [net], props: { Tag: tag, 'Flow cfm': cfm, ...room } };
        if (roofUnit) {
          // the unit stands on the roof over the room: its grilles are right under it
          const side = Math.min(0.6, w / 2 - 0.15, d - 0.1, Math.max(0.25, Math.sqrt((cfm / 700) * 0.0929)));
          const a = (turn * Math.PI) / 180;
          const off = ((ret ? 1 : -1) * w) / 4;
          const at2: V2 = [x + off * Math.cos(a), y + off * Math.sin(a)];
          const type = `${Math.round(side * 1000)}x${Math.round(side * 1000)}`;
          out.push({ ...grille, family: `${name} under the rooftop unit`, type, ref: 'SMACNA HVAC Duct Construction Standards', parts: [box(...at2, side + 0.05, side + 0.05, ceiling - 0.012, ceiling, turn), box(...at2, side, side, ceiling, ceiling + 0.1, turn)] },
            { ...base, id: `${net}-u${i}-${svc}-duct`, system, cat: 'duct', family: `Vertical ${svc} duct to the unit`, type, parts: [box(...at2, side, side, ceiling + 0.1, zu - h / 2, turn)], nets: [net], ref: 'SMACNA HVAC Duct Construction Standards' });
        } else out.push({ ...grille, family: `${name} in the casing of the unit`, type: `${Math.round(w * 700)}x${Math.round(h * (ret ? 600 : 250))}`, ref: 'Free return or free blow of a floor standing unit; confirm the grille with the maker', parts: [{ k: 'prism', pts: face.map(([p, q]): V2 => [x + p / 1000, y + q / 1000]), z0: ret ? zu - h * 0.35 : zu + h * 0.2, z1: ret ? zu + h * 0.25 : zu + h * 0.45 }] });
      }
      if (big) {
        // ducts drop to the unit, supply and return beside each other
        const a = (turn * Math.PI) / 180;
        /** From the foot of the vertical duct to the duct on the floor, where that one starts beside it. */
        const foot = (svc: 'supply' | 'return', p: V2, dw: number): Part[] => {
          const first = collar(svc, p, 4);
          // a unit with ducts on more sides reaches each of them
          const body = parts[0].k === 'prism' ? parts[0].pts : [];
          const starts = geo.pieces.filter((q) => q.service === svc && q.kind === 'connector' && q.outline.length > 2).flatMap((q) => {
            const o = m2(q.outline);
            const c: V2 = [o.reduce((s, v) => s + v[0], 0) / o.length, o.reduce((s, v) => s + v[1], 0) / o.length];
            const H = q.heightMm / 1000;
            return polyDist(c, body) < 0.35 && (!first || Math.hypot(c[0] - first.at[0], c[1] - first.at[1]) > 0.3) ? [{ at: c, z: band(svc).z + band(svc).depth / 2 - DUCT_INS - H / 2, h: H }] : [];
          });
          return [...(first ? [first] : []), ...starts].flatMap((to) => arm(to, p, dw));
        };
        const arm = (to: { at: V2; z: number; h: number }, p: V2, dw: number): Part[] => {
          if (Math.hypot(to.at[0] - p[0], to.at[1] - p[1]) < 0.05) return [];
          const [ux, uy] = [to.at[0] - p[0], to.at[1] - p[1]];
          return [box((p[0] + to.at[0]) / 2, (p[1] + to.at[1]) / 2, Math.hypot(ux, uy), Math.min(dw, 0.5), to.z - to.h / 2, to.z + to.h / 2, (Math.atan2(uy, ux) * 180) / Math.PI)];
        };
        for (const [side, svc] of [[-1, 'supply'], [1, 'return']] as const) {
          const main = z.ducts.filter((q) => (q.type === 'return') === (svc === 'return')).sort((p, q) => q.cfm - p.cfm)[0];
          if (!main) continue;
          const b = band(svc);
          const [dw, dh] = [ductWidthMm(main) / 1000, main.shape === 'round' ? ductWidthMm(main) / 1000 : (main.heightIn * 25) / 1000];
          const off = side * Math.min(w / 4, dw / 2 + 0.1);
          const [zl, zh] = zu > b.z ? [b.z - dh / 2, zu - h / 2] : [zu + h / 2, b.z + dh / 2];
          if (zh - zl > 0.05) out.push({ ...base, id: `${net}-u${i}-${svc}`, system: svc === 'supply' ? 'SUPPLY' : 'RETURN', cat: 'duct', family: `Vertical ${svc} duct to the unit`, type: `${Math.round(dw * 1000)}x${Math.round(dh * 1000)}`, parts: [box(x + off * Math.cos(a), y + off * Math.sin(a), dw, dh, zl, zh, turn), ...foot(svc, [x + off * Math.cos(a), y + off * Math.sin(a)], dw)], ins: DUCT_INS, nets: [net], ref: SMACNA, props: { Tag: tag, ...room } });
        }
      }
    });
    if (z.systemType === 'packaged' && !floor.top && units.length) notes.push({ status: 'WARN', text: `${z.name}: a packaged unit stands on this floor because the level above is not a roof. Give it a plant space or choose a split or air handling unit.` });

    const flexed = new Set<string>();
    geo.pieces.forEach((p, i) => {
      if (p.outline.length < 4) return;
      const b = band(p.service);
      const top = b.z + b.depth / 2 - DUCT_INS;
      const H = p.heightMm / 1000;
      const cz = top - H / 2;
      const o = m2(p.outline);
      const n = o.length;
      const mid = (a: V2, c: V2): V2 => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      const sys = p.service === 'supply' ? 'SUPPLY' as const : 'RETURN' as const;
      const el = { ...base, id: `${net}-${p.ductId}-${i}`, system: sys, nets: [net], ref: SMACNA };
      if (p.kind === 'flex') {
        const start = mid(o[0], o[n - 1]);
        const end = mid(o[n / 2 - 1], o[n / 2]);
        const t = terminals.filter((q) => q.ret === (p.service === 'return')).sort((a, c) => Math.hypot(a.p[0] - end[0], a.p[1] - end[1]) - Math.hypot(c.p[0] - end[0], c.p[1] - end[1]))[0];
        const neck: V3 = t ? [t.p[0], t.p[1], ceiling + 0.2] : [end[0], end[1], ceiling + 0.2];
        if (t) flexed.add(t.t.id);
        const r = (p.diameterMm ?? 200) / 2000;
        const [s, c, e]: V3[] = [[start[0], start[1], cz], [neck[0], neck[1], cz], neck];
        const curve = Array.from({ length: 9 }, (_, q) => lerp(lerp(s, c, q / 8), lerp(c, e, q / 8), q / 8));
        out.push({ ...el, cat: 'flex-duct', family: 'Insulated flexible duct', type: `Ø${p.diameterMm}`, parts: curve.slice(1).map((v, q) => rod(curve[q], v, r)), ref: 'UL 181, SMACNA: 1.5 m maximum, fully extended', props: { 'Length m': Math.round(p.lengthMm) / 1000, ...room } });
        return;
      }
      if (p.kind === 'spigot') {
        const r = (p.diameterMm ?? p.widthMm) / 2000;
        const [s, e] = [mid(o[0], o[3]), mid(o[1], o[2])];
        out.push({ ...el, cat: 'duct-fitting', family: FAMILY.spigot!, type: `Ø${p.diameterMm}`, parts: [rod([s[0], s[1], cz], [e[0], e[1], cz], r)] });
        return;
      }
      let parts: Part[];
      if (p.round) {
        const line: V2[] = p.kind === 'elbow' ? Array.from({ length: n / 2 }, (_, q) => mid(o[q], o[n - 1 - q])) : [mid(o[0], o[3]), mid(o[1], o[2])];
        const r = p.widthMm / 2000;
        const r2 = p.toWidthMm ? p.toWidthMm / 2000 : r;
        parts = line.slice(1).map((v, q) => rod([line[q][0], line[q][1], top - r], [v[0], v[1], top - (q === line.length - 2 ? r2 : r)], r, r2));
      } else if (p.kind === 'reducer' && p.toHeightMm && p.toHeightMm !== p.heightMm) {
        const z2 = top - p.toHeightMm / 1000;
        parts = [{ k: 'prism', pts: o, z0: Math.min(top - H, z2), z1: top, zb: [top - H, z2, z2, top - H] }];
      } else parts = [{ k: 'prism', pts: o, z0: top - H, z1: top }];
      let family = p.round ? { straight: 'Spiral round duct', elbow: 'Round segmented elbow', reducer: 'Round concentric reducer', 'take-off': 'Round conical take-off' }[p.kind as 'straight'] ?? FAMILY[p.kind]! : FAMILY[p.kind]!;
      if (p.kind === 'connector' && hung && Math.abs(cz - zu) > 0.04) {
        // the duct runs at another height than the unit: a plenum box joins them
        parts = [{ k: 'prism', pts: o, z0: Math.min(top - H, zu - h / 2 + 0.03), z1: Math.max(top, zu + h / 2 - 0.03) }];
        family = `${p.service === 'supply' ? 'Supply' : 'Return'} plenum box with flexible connector`;
      }
      if (p.kind === 'straight' && !p.round && p.lengthMm > 1250) {
        // joints of the sheet metal lengths
        const joints = Math.ceil(p.lengthMm / 1200) - 1;
        const [a0, a1, b1, b0] = [o[0], o[1], o[2], o[3]];
        const L = p.lengthMm / 1000;
        const g = (q: V2, w: V2, s: number): V2 => [q[0] + ((w[0] - q[0]) * s) / L, q[1] + ((w[1] - q[1]) * s) / L];
        const W = p.widthMm / 1000;
        const f = (q: V2, w: V2): V2 => [q[0] + ((q[0] - w[0]) * 0.02) / W, q[1] + ((q[1] - w[1]) * 0.02) / W];
        for (let j = 1; j <= joints; j++) {
          const s = j * 1.2;
          const [u1, u2, v2, v1] = [g(a0, a1, s - 0.006), g(a0, a1, s + 0.006), g(b0, b1, s + 0.006), g(b0, b1, s - 0.006)];
          parts.push({ k: 'prism', pts: [f(u1, v1), f(u2, v2), f(v2, u2), f(v1, u1)], z0: top - H - 0.02, z1: top + 0.02 });
        }
      }
      const straight = p.kind === 'straight';
      out.push({
        ...el, cat: straight ? 'duct' : 'duct-fitting', family, type: p.toWidthMm ? `${size(p)} to ${p.round ? `Ø${Math.round(p.toWidthMm)}` : `${Math.round(p.toWidthMm)}x${Math.round(p.toHeightMm ?? p.heightMm)}`}` : size(p), parts, ins: DUCT_INS,
        props: { ...room, 'Length m': Math.round(p.lengthMm) / 1000, 'Bottom above floor m': Math.round((top - H - floor.elev) * 1000) / 1000, ...(p.angleDeg ? { 'Angle deg': Math.round(p.angleDeg) } : {}) }
      });
      if (straight) {
        // trapeze hangers
        const L = p.lengthMm / 1000;
        const count = Math.floor(L / 2.4) + (L > 1 ? 1 : 0);
        const W = p.widthMm / 1000;
        for (let j = 0; j < count; j++) {
          const s = (j + 0.5) / count;
          const c = [mid(o[0], o[3]), mid(o[1], o[2])].reduce((a, q, w) => (w ? [a[0] + (q[0] - a[0]) * s, a[1] + (q[1] - a[1]) * s] as V2 : q), [0, 0] as V2);
          const side: V2 = [(o[3][0] - o[0][0]) / W, (o[3][1] - o[0][1]) / W];
          const e = W / 2 + DUCT_INS + 0.03;
          const zb = top - H - DUCT_INS - 0.02;
          const [q1, q2]: V2[] = [[c[0] - side[0] * e, c[1] - side[1] * e], [c[0] + side[0] * e, c[1] + side[1] * e]];
          out.push({ ...el, id: `${el.id}-h${j}`, cat: 'support', family: 'Trapeze hanger, strut with threaded rods', type: `${size(p)}, M10`, parts: [rod([q1[0], q1[1], zb], [q2[0], q2[1], zb], 0.02), rod([q1[0], q1[1], zb], [q1[0], q1[1], zones.soffit], 0.005), rod([q2[0], q2[1], zb], [q2[0], q2[1], zones.soffit], 0.005)], ref: 'SMACNA duct hangers: 3.0 m maximum, 2.4 m used', props: { 'Spacing m': Math.round((L / count) * 100) / 100 } });
        }
      }
    });
    // a duct that starts beside a hung unit at another height gets a plenum box
    if (hung) units.forEach((u, i) => {
      const [x, y] = at(u.x, u.y);
      const w = shape.w / 1000;
      const body = rectPts(x, y, w, w * shape.ratio, unitTurn(z, u));
      for (const svc of ['supply', 'return'] as const) {
        const mine = geo.pieces.filter((q) => q.service === svc && q.kind !== 'flex' && q.outline.length > 2);
        const gap = (q: (typeof mine)[number]): number => Math.min(...m2(q.outline).map((v) => polyDist(v, body)));
        if (!mine.length || mine.some((q) => q.kind === 'connector' && gap(q) < 0.05)) continue;
        const q = mine.reduce((m, e) => (gap(e) < gap(m) ? e : m));
        if (gap(q) > 0.6) continue;
        const b = band(svc);
        const top = b.z + b.depth / 2 - DUCT_INS;
        const o = m2(q.outline);
        const c: V2 = [o.reduce((s, v) => s + v[0], 0) / o.length, o.reduce((s, v) => s + v[1], 0) / o.length];
        const from = pointIn(c, body, 0.02).at;
        const to = pointIn(from, o, 0.1).at;
        const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (l < 0.01) continue;
        out.push({ ...base, id: `${net}-u${i}-${svc}-box`, system: svc === 'supply' ? 'SUPPLY' : 'RETURN', cat: 'duct-fitting', family: `${svc === 'supply' ? 'Supply' : 'Return'} plenum box with flexible connector`, type: size(q), parts: [box((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, l, Math.min(q.widthMm / 1000, 0.6), Math.min(top - q.heightMm / 1000, zu - h / 2 + 0.03), Math.max(top, zu + h / 2 - 0.03), (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI)], ins: DUCT_INS, nets: [net], ref: SMACNA, props: room });
      }
    });
    geo.dampers.forEach((q, i) => {
      const b = band(z.ducts.find((d) => d.id === q.ductId)?.type === 'return' ? 'return' : 'supply');
      const top = b.z + b.depth / 2 - DUCT_INS;
      const [W, H] = [q.widthMm / 1000, q.heightMm / 1000];
      const turn = (Math.atan2(q.dir[1], q.dir[0]) * 180) / Math.PI;
      const side: V2 = [-q.dir[1], q.dir[0]];
      const [x, y] = [q.x / 1000, q.y / 1000];
      out.push({ ...base, id: `${net}-vd${i}`, system: b === band('return') ? 'RETURN' : 'SUPPLY', cat: 'damper', family: 'Volume damper with locking quadrant', type: `${Math.round(q.widthMm)}x${Math.round(q.heightMm)}`, parts: [box(x, y, 0.15, W + 0.05, top - H - 0.025, top + 0.025, turn), rod([x + side[0] * (W / 2), y + side[1] * (W / 2), top - H / 2], [x + side[0] * (W / 2 + 0.08), y + side[1] * (W / 2 + 0.08), top - H / 2], 0.015)], nets: [net], ref: `${SMACNA}, volume dampers`, props: room });
    });
    for (const { t, p, half, ret } of terminals) {
      const svc = ret ? 'return' : 'supply';
      const b = band(svc);
      const over = geo.pieces.some((q) => q.service === svc && q.kind !== 'flex' && q.outline.length > 2 && polyDist(p, m2(q.outline)) < 0.13);
      const W = half * 2;
      const n = Math.min(W * 0.8, 0.5);
      const parts: Part[] = [box(p[0], p[1], W + 0.05, W + 0.05, ceiling - 0.012, ceiling), box(p[0], p[1], n, n, ceiling, ceiling + 0.2)];
      const main = z.ducts.filter((d) => (d.type === 'return') === ret).reduce((a, d) => Math.min(a, d.heightIn * 0.025), 1);
      const bottom = b.z + b.depth / 2 - DUCT_INS - main;
      if (!flexed.has(t.id) && over && bottom > ceiling + 0.2) parts.push(box(p[0], p[1], n * 0.9, n * 0.9, ceiling + 0.2, bottom + 0.02));
      const link = flexed.has(t.id) ? null : collar(svc, p);
      if (link) {
        // a short collar from the plenum box to the side or the bottom of the duct
        const r = Math.min(n / 2 - 0.01, link.h / 2 - 0.01, 0.125);
        const zc = link.z;
        if (zc - r > ceiling + 0.2) parts.push(box(p[0], p[1], n * 0.9, n * 0.9, ceiling + 0.2, zc + r));
        else if (zc + r < ceiling) parts.push(box(p[0], p[1], n * 0.9, n * 0.9, zc - r, ceiling));
        parts.push(rod([p[0], p[1], zc], [link.at[0], link.at[1], zc], r));
      }
      out.push({ ...base, id: `${net}-t-${t.id}`, system: ret ? 'RETURN' : 'SUPPLY', cat: 'air-terminal', family: ret ? 'Return air grille with plenum box' : 'Ceiling diffuser with plenum box', type: t.size.replace(/"/g, ' in'), parts, nets: [net], ref: 'ASHRAE Fundamentals, space air diffusion; plenum box confirm with the maker', props: { Mark: marks.get(t.id) ?? '', 'Flow cfm': Math.round(t.cfm), Connection: flexed.has(t.id) ? 'Flexible duct' : over ? 'Direct on duct' : 'Open to the ceiling void', ...room } });
    }
    // outdoor units and their line sets
    const outdoor = z.systemType === 'packaged' ? [] : outdoorUnitsOf(z);
    const R = band('refrigerant');
    outdoor.forEach((o, i) => {
      const [x, y] = at(o.x, o.y);
      const near = l.zones.reduce((a, q) => (polyDist(at(o.x, o.y), pairs(q.points).map(([u, v]) => at(u, v))) < polyDist(at(o.x, o.y), pairs(a.points).map(([u, v]) => at(u, v))) ? q : a), z);
      const turn = wallTurn(near, o);
      const w = CONDENSER.w / 1000;
      const z0 = floor.elev + 0.1;
      const tag = cuTags.get(z.id)?.[i] ?? `CU-${i + 1}`;
      out.push({ ...base, id: `${net}-cu${i}`, system: 'HVAC-EQUIPMENT', cat: 'outdoor-unit', family: 'Condensing unit on stand', type: z.catalogModel || 'Model not selected', parts: [box(x, y, w, w * CONDENSER.ratio, z0, z0 + 0.9, turn), box(x, y, w * 0.8, w * CONDENSER.ratio, floor.elev, z0, turn)], nets: [`${net}-r${i}`, net], ref: 'Typical dimensions, confirm with the approved submittal', props: { Tag: tag, ...room } });
      const served = units.filter((_, j) => j % outdoor.length === i);
      if (!served.length) return;
      const route = refrigerantRoute(z, o, served, project);
      // lines a few centimetres beside each other come from the rounding of the plan: they are one line
      const xs: number[] = [];
      const ys: number[] = [];
      const same = (list: number[], v: number): number => { const q = list.find((k) => Math.abs(k - v) < 0.08); if (q !== undefined) return q; list.push(v); return v; };
      const on = (u: number, v: number): V2 => { const [px, py] = at(u, v); return [same(xs, px), same(ys, py)]; };
      /** The line set with its pipes `up` above their layer. */
      const lineSet = (up: number, own?: { ways: V2[][]; ends: EndPieces[] }): BimElement[] => {
      const Rz = R.z + up;
      const made: BimElement[] = [];
      const edges: PipeEdge[] = [];
      (own?.ways ?? route.segments.map((s) => pairs(s).map(([u, v]) => on(u, v)))).forEach((pts, j) => {
        for (let q = 1; q < pts.length; q++) if (Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]) > 0.005) edges.push({ id: `s${j}-${q}`, a: [pts[q - 1][0], pts[q - 1][1], Rz], b: [pts[q][0], pts[q][1], Rz], od: GAS_OD, nominalIn: 0.5, label: '' });
      });
      const ends: V3[] = [[...on(o.x, o.y), z0 + 0.7], ...served.map((u): V3 => {
        const e = route.segments.flatMap((s) => pairs(s)).reduce((a, q) => (Math.hypot(q[0] - u.x, q[1] - u.y) < Math.hypot(a[0] - u.x, a[1] - u.y) ? q : a));
        const c = on(e[0], e[1]);
        return [c[0], c[1], zu];
      })].slice(0, own ? 1 : undefined) as V3[];
      // the end that belongs to a way of its own
      own?.ends.forEach((end, j) => { for (const [n, q] of [end.up, end.into].entries()) if (q) edges.push({ id: `${n ? 'c' : 'v'}${j + 1}`, a: q[1], b: q[0], od: GAS_OD, nominalIn: 0.5, label: '' }); });
      ends.forEach((e, j) => Math.abs(e[2] - Rz) > 0.03 && edges.push({ id: `v${j}`, a: [e[0], e[1], Rz], b: e, od: GAS_OD, nominalIn: 0.5, label: '' }));
      for (const [name, od, dz, dx] of [['Gas', GAS_OD, 0, 0], ['Liquid', LIQ_OD, 0, 0.05]] as const) {
        const list = edges.map((e) => ({ ...e, a: [e.a[0] + dx, e.a[1] + dx, e.a[2] + dz] as V3, b: [e.b[0] + dx, e.b[1] + dx, e.b[2] + dz] as V3, od, label: `Ø${(od * 1000).toFixed(1)}`, props: { Line: name, ...room } }));
        made.push(...buildPipes(list, { prefix: `${net}-ref${i}-${name[0]}-`, disc: 'HVAC', system: 'REFRIGERANT', levelId: floor.id, material: 'copper', nets: [`${net}-r${i}`], ins: PIPE_INS, ...(name === 'Gas' ? { soffit: zones.soffit } : {}) }).map((e) => ({ ...e, ref: e.cat === 'support' ? e.ref : 'Tube ASTM B280; typical size, confirm with the maker\'s data' })));
      }
      return made;
      };
      // line sets that meet pass each other at another height
      const ups = [0, 0.065, -0.065, 0.13];
      if (!later) {
        const free = ups.map((up) => lineSet(up)).find((set) => !lines.count(set, false)) ?? lineSet(0);
        out.push(...free);
        lines.add(free);
        return;
      }
      // the smallest pipes go in last, round everything that is there; the drops at the units are kept free for them
      for (const e of lineSet(0)) { const q = e.parts[0]; if (e.cat === 'pipe' && q.k === 'rod' && Math.hypot(q.a[0] - q.b[0], q.a[1] - q.b[1]) < 0.01) reserved.push({ ...e, id: `${e.id}-kept` }); }
      later.push((placed, there, quick) => {
        made.add(`${net}-ref${i}-`);
        // the risers of the outdoor units whose lines come after this one
        const kept = reserved.filter((e) => /-v0(\D|$)/.test(e.id) && ![...made].some((q) => e.id.startsWith(q)));
        const risers = new PlacedParts(kept, 0.025);
        const others = [...there, ...kept];
        const half = 0.025;
        const wide = half * Math.SQRT2 + GAS_OD / 2 + PIPE_INS + 0.03;
        const [low, high] = [(zones.ceiling ?? zones.beamBottom - 0.6) + 0.04 + GAS_OD / 2 + PIPE_INS, zones.beamBottom - 0.04 - GAS_OD / 2 - PIPE_INS];
        const levels = [...ups, ...Array.from({ length: Math.max(0, Math.floor((high - low) / 0.05) + 1) }, (_, n) => low + n * 0.05 - R.z).sort((a, b) => Math.abs(a) - Math.abs(b))];
        let best = { set: lineSet(0), n: Infinity };
        const test = (set: BimElement[]): boolean => { const n = placed.count(set, false, best.n) + risers.count(set, false, best.n); if (n < best.n) best = { set, n }; return !n; };
        if (levels.slice(0, quick ? 4 : undefined).some((up) => test(lineSet(up))) || quick) return best.set;
        // no free height for the straight way
        const from = on(o.x, o.y);
        const mid = (p: V2): V2 => [p[0] + half, p[1] + half];
        const ports = served.map((u) => { const e = route.segments.flatMap((s) => pairs(s)).reduce((a, q) => (Math.hypot(q[0] - u.x, q[1] - u.y) < Math.hypot(a[0] - u.x, a[1] - u.y) ? q : a)); return on(e[0], e[1]); });
        const units = others.filter((e) => e.cat === 'unit' && e.nets.includes(`${net}-r${i}`)).flatMap((e) => (e.parts[0].k === 'prism' ? [e.parts[0]] : []));
        if (!units.length) return best.set;
        const bodies = ports.map((q) => units.reduce((a, b) => (pointIn(q, b.pts, 0).d < pointIn(q, a.pts, 0).d ? b : a)));
        const range = (k: 0 | 1): [number, number] => { const v = [from, ...ports].map((q) => q[k]); return [Math.min(...v) - 2, Math.max(...v) + 2]; };
        const [[x0, x1], [y0, y1]] = [range(0), range(1)];
        const map = new RouteMap(others, mid(from), { x0, y0, x1, y1 }, wide);
        const targets = ports.map((q, u) => unitTargets(bodies[u].pts, mid(q), wide));
        const back = ([a, b]: [V3, V3]): [V3, V3] => [[a[0] - half, a[1] - half, a[2]], [b[0] - half, b[1] - half, b[2]]];
        const bare = (q: [V3, V3], n: number): BimElement => ({ ...base, id: `t${n}`, system: 'REFRIGERANT', cat: 'pipe', family: '', type: '', nets: [`${net}-r${i}`], ref: '', parts: [rod(q[0], q[1], half + GAS_OD / 2 + PIPE_INS)] });
        for (const up of levels) {
          const ends: EndPieces[] = [];
          const tree = map.tree(R.z + up, 0, targets, (u, p) => {
            const body = bodies[u];
            const end = endPieces(p, body, Math.min(body.z1 - 0.05, Math.max(body.z0 + 0.05, zu))).find((e) => !placed.count([e.up, e.into].flatMap((q, n) => (q ? [bare(q, n)] : [])), false, 1));
            if (end) ends[u] = { up: end.up && back(end.up), into: end.into && back(end.into) };
            return !!end;
          });
          if (tree && test(lineSet(up, { ways: treePipes(tree).map((q): V2[] => [[q.a[0] - half, q.a[1] - half], [q.b[0] - half, q.b[1] - half]]), ends }))) break;
        }
        return best.set;
      });
    });
  }

  if (condensate) out.push(...condensateElements(l, condensate, [...out, ...reserved], all, floor, zones, at, notes));
  return out;
}
const TRAP = 0.05;
/** Steps of the lines of a drain to the side, m, by the place of the line on the plan. */
interface DrainWay { dx: Record<string, number>; dy: Record<string, number>; /** The drops leave through the bottom of the units, not beside them. */ under?: boolean }
const DRAIN_SIDE = [0.15, -0.15, 0.35, -0.35, 0.6, -0.6, 0.9, -0.9];
/** Sloped drains above the ceiling with a drop and a trap at each unit, and the riser with its air gap. */
function condensateElements(l: HvacLevel, c: { design: CondensateDesign; /** Top of the riser of the level below. */ below: number | null; /** Without the search for free ways. */ quick: boolean; done: (z: number, pumps: number) => void }, others: readonly BimElement[], all: readonly Zone[], floor: { elev: number; id: string }, zones: LevelZones, at: ToWorld, notes: ModelNote[]): BimElement[] {
  const d = c.design;
  const mine = d.levels.find((q) => q.levelId === l.id);
  if (!mine?.drops.length) return [];
  const ceiling = zones.ceiling ?? floor.elev + 2.6;
  const unitOf = (id: string): Zone => all.find((z) => z.id === id)!;
  const S = zones.bands.find((q) => q.band === 'supply')?.z ?? zones.beamBottom - 0.2;
  /** Drain spigot of the unit. */
  const portZ = (id: string): number => {
    const z = unitOf(id);
    const { h } = unitHeight(z);
    return z.systemType === 'high-wall' ? floor.elev + Math.min(2.3, ceiling - floor.elev - 0.35) + 0.05 : z.systemType === 'cassette' ? ceiling + h - 0.05 : Math.min(S, zones.beamBottom - 0.03 - h / 2) - h / 2 + 0.05;
  };
  const od = d.mm / 1000;
  const gravity = mine.drops.filter((q) => q.lift === 'gravity');
  // the end at the riser is the lowest point of the level
  const low = ceiling + 0.03 + od / 2;
  const want = gravity.length ? Math.min(...gravity.map((q) => portZ(q.zoneId) - TRAP - q.run * CONDENSATE_FALL)) : low + 0.05;
  const longest = Math.max(...mine.drops.map((q) => q.run)) * CONDENSATE_FALL;
  const high = Math.max(low, zones.beamBottom - 0.03 - od - longest);
  // the lowest height with a free way: with fall from the units first, else lifted by drain pumps
  const heights = [...new Set([Math.max(want, low), ...Array.from({ length: Math.floor((high - low) / 0.04) + 1 }, (_, i) => low + i * 0.04), high])];
  const placed = new PlacedParts(others, 0.025);
  let best = { root: heights[0], n: Infinity, parts: [] as BimElement[] };
  for (const root of heights) {
    const parts = pipesAt(root);
    const n = placed.count(parts, true);
    if (n < best.n) best = { root, n, parts };
    if (!n) break;
  }
  // no free height: each line of the drain steps to the side of what is in its way
  if (best.n) {
    const key = (v: number): string => String(Math.round(v));
    const points = [d.riser, ...mine.pipes.flatMap((p) => [p.a, p.b])];
    const way: DrainWay = { dx: {}, dy: {} };
    const [xs, ys] = [[...new Set(points.map((p) => key(p.x)))], [...new Set(points.map((p) => key(p.y)))]];
    let now = { root: best.root, way, n: placed.count(pipesAt(best.root, way, true), false) };
    const test = (root: number, w: DrainWay): void => { const n = placed.count(pipesAt(root, w, true), false, now.n); if (n < now.n) now = { root, way: w, n }; };
    for (const root of [now.root, ...heights]) if (now.n) test(root, { ...way, under: true });
    for (let pass = 0; pass < 2 && now.n; pass++) {
      const had: number = now.n;
      for (const [axis, lines] of [['dx', xs], ['dy', ys]] as const) for (const k of lines) for (const v of DRAIN_SIDE) if (now.n) test(now.root, { ...now.way, [axis]: { ...now.way[axis], [k]: v } });
      for (const root of heights) if (now.n) test(root, now.way);
      if (now.n === had) break;
    }
    const parts = pipesAt(now.root, now.way);
    const n = placed.count(parts, true, best.n);
    if (n < best.n) best = { root: now.root, n, parts };
  }
  // still not free: every pipe finds its own way round what is there
  if (best.n && !c.quick) {
    const size = (tons: number): { od: number; nominalIn: number; label: string } => { const q = condensateSize(tons); return { od: q.mm / 1000, nominalIn: q.sizeIn, label: `Ø${q.mm}` }; };
    const port = at(d.riser.x, d.riser.y);
    const bodies = mine.drops.map((q) => { const p = at(q.at.x, q.at.y); return others.filter((u) => u.cat === 'unit' && u.nets.includes(`H-${q.zoneId}-cd`)).flatMap((u) => (u.parts[0].k === 'prism' ? [u.parts[0]] : [])).sort((m, n) => pointIn(p, m.pts, 0).d - pointIn(p, n.pts, 0).d)[0]; });
    if (bodies.every(Boolean)) {
      const spots = [port, ...bodies.flatMap((b) => b.pts)];
      const around = (k: 0 | 1, f: (...v: number[]) => number): number => f(...spots.map((q) => q[k]));
      const map = new RouteMap(others, port, { x0: around(0, Math.min) - 1.5, y0: around(1, Math.min) - 1.5, x1: around(0, Math.max) + 1.5, y1: around(1, Math.max) + 1.5 }, od / 2 + 0.032);
      const targets = mine.drops.map((q, i) => unitTargets(bodies[i].pts, at(q.at.x, q.at.y), od / 2 + 0.035));
      const small = mine.drops.map((q) => size(q.tons));
      for (const root of heights) {
        const ends = new Map<number, EndPieces>();
        const tree = map.tree(root, CONDENSATE_FALL, targets, (i, p) => {
          const own = [`H-${mine.drops[i].zoneId}-cd`, `H-${mine.drops[i].zoneId}`];
          const way = endPieces(p, bodies[i], portZ(mine.drops[i].zoneId)).find((e) => !placed.count([e.up, e.into].flatMap((q, k): BimElement[] => (q ? [{ id: `t${k}`, disc: 'HVAC', system: 'CONDENSATE', cat: 'pipe', family: '', type: '', levelId: floor.id, parts: [rod(q[0], q[1], small[i].od / 2)], nets: own, ref: '' }] : [])), false, 1));
          if (way) ends.set(i, way);
          return !!way;
        });
        if (!tree) continue;
        const list: PipeEdge[] = treePipes(tree).map((q, i) => { const tons = q.units.reduce((a, u) => a + mine.drops[u].tons, 0); return { id: `${i}`, a: q.b, b: q.a, ...size(tons), props: { Slope: '1 %', 'Load tons': Math.round(tons * 10) / 10 } }; });
        const owner = new Map<string, number>();
        for (const [i, e] of ends) for (const [name, q] of [['u', e.up], ['c', e.into]] as const) if (q) { list.push({ id: `${name}${i}`, a: q[0], b: q[1], ...small[i] }); owner.set(`${name}${i}`, i); }
        const parts = finish(list, root, (id) => { const i = owner.get(id); return i === undefined ? [] : [`H-${mine.drops[i].zoneId}-cd`, `H-${mine.drops[i].zoneId}`]; });
        const n = placed.count(parts, true, best.n);
        if (n < best.n) { best = { root, n, parts }; }
        if (!n) break;
      }
    }
  }
  const lifted = gravity.filter((q) => best.root + q.run * CONDENSATE_FALL > portZ(q.zoneId) + 0.03);
  // units that sit just above the ceiling have no height for a trap, wherever the riser is
  const flat = lifted.some((q) => portZ(q.zoneId) - TRAP < low);
  if (lifted.length) notes.push({ status: 'INFO', text: `${l.name}: ${lifted.length} ducted unit${lifted.length > 1 ? 's need' : ' needs'} a condensate drain pump, because ${flat ? 'there is no height for the trap and the drain between the unit and the ceiling. A higher floor or a lower ceiling can avoid it; another riser place cannot.' : 'the fall of 1 percent to the riser does not fit below the unit or meets other services. A riser nearer to the units or more height can avoid it.'}` });
  c.done(best.root, lifted.length + mine.drops.filter((q) => q.lift === 'drain pump').length);
  return best.parts;
  /** Nearest place inside the unit of a drop. */
  function inUnit(q: { at: { x: number; y: number }; zoneId: string }): { at: V2; d: number } | undefined {
    const p = at(q.at.x, q.at.y);
    return others.filter((u) => u.cat === 'unit' && u.nets.includes(`H-${q.zoneId}-cd`)).flatMap((u) => (u.parts[0].k === 'prism' ? [pointIn(p, u.parts[0].pts, 0.03)] : [])).sort((m, n) => m.d - n.d)[0];
  }
  function pipesAt(root: number, way: DrainWay = { dx: {}, dy: {} }, bare = false): BimElement[] {
  const off = (p: { x: number; y: number }): V2 => [way.dx[String(Math.round(p.x))] ?? 0, way.dy[String(Math.round(p.y))] ?? 0];
  const W = (p: { x: number; y: number }, z: number): V3 => { const [x, y] = at(p.x, p.y); const [u, v] = off(p); return [x + u, y + v, z]; };
  const V = (p: { x: number; y: number }, z: number): V3 => { const [x, y] = at(p.x, p.y); return [x, y, z]; };
  const edges: PipeEdge[] = mine!.pipes.map((q, i) => ({ id: `${i}`, a: W(q.a, root + q.toA * CONDENSATE_FALL), b: W(q.b, root + q.toB * CONDENSATE_FALL), od: q.mm / 1000, nominalIn: q.sizeIn, label: `Ø${q.mm}`, props: { Slope: '1 %', 'Load tons': Math.round(q.tons * 10) / 10 } }));
  mine!.drops.forEach((q, i) => {
    const spot = W(q.at, 0);
    const meets = edges.slice(0, mine!.pipes.length).flatMap((p) => [p.a, p.b]).find((v) => Math.hypot(v[0] - spot[0], v[1] - spot[1]) < 0.005);
    let z = meets?.[2] ?? root + q.run * CONDENSATE_FALL;
    // from the drain beside its line back to the unit, with the same fall
    const [u, v] = off(q.at);
    const size = { od: condensateSize(q.tons).mm / 1000, nominalIn: 0.75, label: `Ø${condensateSize(q.tons).mm}` };
    if (u) { const [m, n]: V3[] = [spot, [spot[0] - u, spot[1], 0]]; edges.push({ id: `s${i}_0`, a: [n[0], n[1], z + Math.abs(u) * CONDENSATE_FALL], b: [m[0], m[1], z], ...size }); z += Math.abs(u) * CONDENSATE_FALL; }
    if (v) { const n: V3 = [spot[0] - u, spot[1], z]; edges.push({ id: `s${i}_1`, a: [n[0], n[1] - v, z + Math.abs(v) * CONDENSATE_FALL], b: n, ...size }); z += Math.abs(v) * CONDENSATE_FALL; }
    const foot = way.under ? inUnit(q) : null;
    if (Math.abs(portZ(q.zoneId) - z) > 0.03) edges.push({ id: `u${i}`, a: foot ? [...foot.at, portZ(q.zoneId)] : V(q.at, portZ(q.zoneId)), b: foot ? [...foot.at, z] : V(q.at, z), od: condensateSize(q.tons).mm / 1000, nominalIn: 0.75, label: `Ø${condensateSize(q.tons).mm}`, props: { Lift: q.lift === 'gravity' && z > portZ(q.zoneId) + 0.03 ? 'drain pump' : q.lift } });
  });
  // from the drain point beside the unit into its drain pan
  mine!.drops.forEach((q, i) => {
    const spot = V(q.at, 0);
    const hit = inUnit(q);
    const own = edges.find((k) => k.id === `u${i}`);
    const z = own ? (way.under ? own.b[2] : own.a[2]) : edges.flatMap((k) => [k.a, k.b]).find((v) => Math.hypot(v[0] - spot[0], v[1] - spot[1]) < 0.005)?.[2];
    if (hit && z !== undefined && hit.d > 0.005 && hit.d < 0.8) edges.push({ id: `c${i}`, a: [...hit.at, z], b: V(q.at, z), od: condensateSize(q.tons).mm / 1000, nominalIn: 0.75, label: `Ø${condensateSize(q.tons).mm}` });
  });
  const e = { od, nominalIn: d.sizeIn, label: `Ø${d.mm}`, props: { Tag: 'CDR-1' } };
  const [ru, rv] = off(d.riser);
  let top = root;
  const [rx, ry] = at(d.riser.x, d.riser.y);
  if (ru) { edges.push({ id: 'r_0', a: [rx + ru, ry + rv, top], b: [rx, ry + rv, top - Math.abs(ru) * CONDENSATE_FALL], ...e }); top -= Math.abs(ru) * CONDENSATE_FALL; }
  if (rv) { edges.push({ id: 'r_1', a: [rx, ry + rv, top], b: [rx, ry, top - Math.abs(rv) * CONDENSATE_FALL], ...e }); top -= Math.abs(rv) * CONDENSATE_FALL; }
  return finish(edges, top, touchOf, bare);
  /** Only the pipe that ends at a unit may touch that unit. */
  function touchOf(i: string): string[] {
    const e = edges.find((q) => q.id === i);
    return e ? mine!.drops.filter((q, k) => { const [x, y] = at(q.at.x, q.at.y); return i === `u${k}` || [e.a, e.b].some((v) => Math.hypot(v[0] - x, v[1] - y) < 0.02); }).flatMap((q) => [`H-${q.zoneId}-cd`, ...(i.startsWith('c') ? [`H-${q.zoneId}`] : [])]) : [];
  }
  }
  /** Adds the riser and its drain to the pipes of the level. */
  function finish(pipes: readonly PipeEdge[], top: number, touchOf: (id: string) => string[], bare = false): BimElement[] {
  const [x, y] = at(d.riser.x, d.riser.y);
  const list: PipeEdge[] = [...pipes, { id: 'riser', a: [x, y, top], b: [x, y, c.below ?? floor.elev + 0.1], od, nominalIn: d.sizeIn, label: `Ø${d.mm}`, props: { Tag: 'CDR-1' } }];
  const touch = (id: string): string[] => touchOf(id.slice(`H-cds-${l.id}-`.length).split(/[-~]/)[0]);
  const drain: BimElement[] = c.below === null ? [{ id: 'H-cds-fd', disc: 'HVAC', system: 'CONDENSATE', cat: 'drain', family: 'Floor drain with funnel, air gap', type: 'Ø110', levelId: floor.id, parts: [rod([x, y, floor.elev - 0.01], [x, y, floor.elev + 0.02], 0.09, 0.11)], nets: ['H-cds'], ref: 'IMC 307.2.1, IPC 802', props: { Tag: 'CDR-1' } }] : [];
  // the search tests the pipes alone; fittings and hangers come with the chosen way
  if (bare) return [...list.map((e): BimElement => { const id = `H-cds-${l.id}-${e.id}`; return { id, disc: 'HVAC', system: 'CONDENSATE', cat: 'pipe', family: '', type: '', levelId: floor.id, parts: [rod(e.a, e.b, e.od / 2)], nets: ['H-cds', ...touch(id)], ref: '' }; }), ...drain];
  return [...buildPipes(list, { prefix: `H-cds-${l.id}-`, disc: 'HVAC', system: 'CONDENSATE', levelId: floor.id, material: 'upvc', nets: ['H-cds'], soffit: zones.soffit }).map((q) => ({ ...q, nets: [...q.nets, ...touch(q.id)], ref: q.cat === 'support' ? q.ref : 'IMC 307.2 and Table 307.2.2; insulate against sweating' })), ...drain];
  }
}
const pairs = (p: readonly number[]): V2[] => Array.from({ length: Math.floor(p.length / 2) }, (_, i) => [p[2 * i], p[2 * i + 1]]);
