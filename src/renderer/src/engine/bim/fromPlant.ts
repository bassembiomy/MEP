/** Chilled water pipes, the chiller plant, and the fans of garages and stairs in the building model. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { type ChwDesign, type ChwPipe, STEEL, pipeFor } from '../chilledWater/chwDesign';
import { plantLayout } from '../chilledWater/plantLayout';
import { mmPerPixel } from '../hvacDrawing/components';
import type { HvacLevel } from '../hvacProject/hvacProjectFile';
import { designGarage, designStair, fanPlaces } from '../smoke/smokeControl';
import { type BimElement, type V2, type V3, box, rod } from './bimTypes';
import { PlacedParts } from './clash';
import { unitHeight } from './fromHvac';
import type { LevelZones } from './bimTypes';
import { type PipeEdge, buildPipes } from './pipeFamilies';

type ToWorld = (x: number, y: number) => V2;
interface Floor { elev: number; id: string; slabTop: number }
const steel = (dn: number): (typeof STEEL)[number] => STEEL.find((p) => p.dn === dn)!;
const REF = 'Darcy-Weisbach sizing, ASME B36.10M schedule 40';
/** Supply and return, centre to centre. */
export const chwGap = (d: ChwDesign): number => Math.max(...[d.main, ...d.risers.map((r) => r.pipe)].map((p) => steel(p.dn).od)) / 1000 + (2 * d.insulationMm) / 1000 + 0.04;
/** Height the two pipes of a level take, m. */
export function chwDepth(d: ChwDesign, levelId: string): number {
  const pipes = d.levels.find((l) => l.levelId === levelId)?.pipes ?? [];
  return pipes.length ? 2 * (Math.max(...pipes.map((p) => steel(p.dn).od)) / 1000 + (2 * d.insulationMm) / 1000 + 0.03) : 0;
}

const edge = (id: string, a: V3, b: V3, dn: number, props: PipeEdge['props'] = {}): PipeEdge => ({ id, a, b, od: steel(dn).od / 1000, nominalIn: steel(dn).inch, label: `DN ${dn}`, props });
const pipeProps = (p: ChwPipe): PipeEdge['props'] => ({ 'Flow L/s': Number(p.flow.toFixed(2)), 'Friction Pa/m': Math.round(p.paPerM) });

/** Pipes of one level above the ceiling, at the height with the fewest clashes. Returns that height for the riser. */
export function chwLevelElements(l: HvacLevel, d: ChwDesign, others: readonly BimElement[], floor: Floor, zones: LevelZones, at: ToWorld): { parts: BimElement[]; z: number } | null {
  const mine = d.levels.find((q) => q.levelId === l.id);
  if (!mine?.units.length) return null;
  const gap = chwDepth(d, l.id) / 2;
  const s = chwGap(d) / 2;
  const ceiling = zones.ceiling ?? floor.elev + 2.6;
  const S = zones.bands.find((q) => q.band === 'supply')?.z ?? zones.beamBottom - 0.2;
  const portZ = (z: Zone): number => { const { h } = unitHeight(z); return z.systemType === 'ahu' ? floor.elev + 0.1 + h / 2 : Math.min(S, zones.beamBottom - 0.03 - h / 2); };
  const build = (z: number): BimElement[] => (['Supply', 'Return'] as const).flatMap((line, n) => {
    const o = n ? -s : s;
    const h = z + n * gap;
    const V = (q: { x: number; y: number }, zz: number): V3 => { const [x, y] = at(q.x, q.y); return [x + o, y + o, zz]; };
    const edges = mine.pipes.map((p, i) => edge(`${i}`, V(p.a, h), V(p.b, h), p.dn, { Line: line, ...pipeProps(p) }));
    const ends = new Map<string, string>();
    mine.units.forEach((u, i) => {
      const zone = l.zones.find((q) => q.id === u.zoneId)!;
      ends.set(`u${i}`, `H-${u.zoneId}-cd`);
      const to = portZ(zone) + (n ? 0.06 : -0.06);
      if (Math.abs(to - h) > 0.03) edges.push(edge(`u${i}`, V(u.at, h), V(u.at, to), pipeFor(u.flow / 1000).dn, { Line: line, Room: u.name, 'Flow L/s': Number(u.flow.toFixed(2)) }));
    });
    const prefix = `H-chw-${l.id}-${line[0]}-`;
    return buildPipes(edges, { prefix, disc: 'HVAC', system: 'CHILLED-WATER', levelId: floor.id, material: 'steel', nets: ['H-chw'], ins: d.insulationMm / 1000, soffit: zones.soffit }).map((e) => {
      // the pipes of a unit may touch it
      const id = e.id.slice(prefix.length).split(/[-~]/)[0];
      const p = edges.find((q) => q.id === id);
      const net = p ? mine.units.filter((u) => { const [x, y] = at(u.at.x, u.at.y); return [p.a, p.b].some((v) => Math.hypot(v[0] - o - x, v[1] - o - y) < 0.02); }).map((u) => `H-${u.zoneId}-cd`) : [];
      return { ...e, nets: [...e.nets, ...net], ref: REF };
    });
  });
  const r = gap / 2;
  const low = ceiling + r + 0.02;
  const high = Math.max(low, zones.beamBottom - 0.03 - gap - r);
  const band = zones.bands.find((q) => q.band === 'refrigerant')?.z;
  const steps = Math.min(9, Math.floor((high - low) / 0.05));
  const heights = [...(band === undefined ? [] : [Math.min(high, Math.max(low, band - r))]), high, ...Array.from({ length: steps + 1 }, (_, i) => low + ((high - low) * i) / Math.max(1, steps))];
  const placed = new PlacedParts(others, 0.025);
  let best = { z: heights[0], n: Infinity, parts: [] as BimElement[] };
  for (const z of heights) {
    const parts = build(z);
    const n = placed.count(parts, false);
    if (n < best.n) best = { z, n, parts };
    if (!n) break;
  }
  return best;
}

/** Riser, mains and plant. `heights`: supply pipe height of each level. */
export function chwPlantElements(d: ChwDesign, project: ProjectMetadata, levels: readonly HvacLevel[], heights: ReadonlyMap<string, number>, at: ToWorld, roof: Floor, ground: Floor): BimElement[] {
  const k = mmPerPixel(project) / 1000;
  const onRoof = d.settings.place === 'roof';
  const base = onRoof ? roof.slabTop : ground.elev;
  const levelId = onRoof ? roof.id : ground.id;
  const s = chwGap(d) / 2;
  const gap = 2 * s;
  const lay = plantLayout(d);
  const ins = d.insulationMm / 1000;
  const P = (x: number, y: number): V2 => at(d.plant.x + x / k, d.plant.y + y / k);
  const z0 = base + 0.45;
  const out: BimElement[] = [];
  const common = { disc: 'HVAC' as const, levelId, nets: ['H-chw'], ref: 'Typical dimensions, confirm with the approved submittal' };
  for (const b of [...lay.chillers, ...lay.pumps]) {
    const [x, y] = P(b.x, b.y);
    const ch = b.tag.startsWith('CH-');
    out.push({ ...common, id: `H-chp-${b.tag}`, system: 'HVAC-EQUIPMENT', cat: ch ? 'outdoor-unit' : 'pump', family: ch ? 'Air cooled chiller on plinth' : 'Chilled water pump on inertia base', type: ch ? `${d.chillerKw} kW` : `${d.pumps.flow.toFixed(1)} L/s, ${d.pumps.headM.toFixed(0)} m`, parts: [box(x, y, b.w, b.d, base + 0.15, base + b.h), box(x, y, b.w + 0.2, b.d + 0.2, base + 0.02, base + 0.15)], props: { Tag: b.tag, ...(ch ? {} : { 'Motor kW': d.pumps.motorKw }) } });
  }
  const [tx, ty] = P(lay.tank.x, lay.tank.y);
  out.push({ ...common, id: 'H-chp-ET-1', system: 'HVAC-EQUIPMENT', cat: 'tank', family: 'Diaphragm expansion tank', type: `${d.expansion.tankL} L`, parts: [rod([tx, ty, base + 0.05], [tx, ty, base + 0.4], 0.25)], props: { Tag: 'ET-1' } });
  const eachDn = pipeFor(d.pumps.flow / 1000).dn;
  const riserAt = at(d.riser.x, d.riser.y);
  const [ex] = P(lay.entry, 0);
  const plantY = P(0, 0)[1];
  (['supply', 'return', 'pump'] as const).forEach((service) => {
    const o = service === 'return' ? -s : service === 'supply' ? s : 0;
    const z = service === 'supply' ? z0 : z0 + gap;
    const edges = lay.runs.filter((r) => r.service === service).map((r, i) => {
      const V = ([x, y]: [number, number]): V3 => { const [a, b] = P(x, y); return [a + (service === 'pump' ? 0 : o), b + (service === 'pump' ? 0 : o), z]; };
      return edge(`p${i}`, V(r.a), V(r.b), r.dn === 'main' ? d.main.dn : eachDn, { Line: service === 'pump' ? 'Pump discharge' : service });
    });
    if (service !== 'pump') {
      // riser, then along the wall and across to the plant
      const [rx, ry] = [riserAt[0] + o, riserAt[1] + o];
      if (Math.abs(ry - plantY - o) > 0.05) edges.push(edge('m1', [rx, ry, z], [rx, plantY + o, z], d.main.dn, { Line: service, ...pipeProps(d.main) }));
      if (Math.abs(rx - ex - o) > 0.05) edges.push(edge('m2', [rx, plantY + o, z], [ex + o, plantY + o, z], d.main.dn, { Line: service, ...pipeProps(d.main) }));
      let from = z;
      d.risers.forEach((r, i) => {
        const l = levels[r.to];
        const h = heights.get(l?.id ?? '');
        if (h === undefined) return;
        const to = h + (service === 'return' ? chwDepth(d, l.id) / 2 : 0);
        edges.push(edge(`r${i}`, [rx, ry, from], [rx, ry, to], r.pipe.dn, { Line: service, Tag: 'CHW riser', ...pipeProps(r.pipe) }));
        from = to;
      });
    }
    out.push(...buildPipes(edges, { prefix: `H-chp-${service}-`, disc: 'HVAC', system: 'CHILLED-WATER', levelId, material: 'steel', nets: ['H-chw'], ins }).map((e) => ({ ...e, ref: REF })));
  });
  return out;
}

/** Garage fans under the beams and stair fans on the roof with their supply shaft. */
export function smokeElements(project: ProjectMetadata, levels: readonly { level: HvacLevel; floor: Floor; soffit: number }[], at: ToWorld, summerC: number, /** Level with a garage name, for garages without a level of their own. */ garage?: { floor: Floor; soffit: number }): BimElement[] {
  const smoke = project.smoke;
  if (!smoke || !levels.length) return [];
  const k = mmPerPixel(project) / 1000;
  const places = fanPlaces(project, levels.map((q) => q.level));
  const out: BimElement[] = [];
  const base = { disc: 'HVAC' as const, ref: 'Typical dimensions, confirm with the approved submittal' };
  smoke.garages.forEach((g, i) => {
    const r = designGarage(g);
    const on = levels.find((q) => q.level.id === g.levelId) ?? garage ?? levels[0];
    const p = places.garages[i];
    const n = Math.max(1, Math.round(g.exhaustFans));
    const fans: [string, number, number, string][] = [['EF', r.fanM3s, r.fanKw, 'smoke exhaust'], ...(r.supplyM3s ? [['SF', r.supplyM3s / n, r.supplyFanKw, 'supply'] as [string, number, number, string]] : [])];
    fans.forEach(([tag, q, kw, use], row) => {
      const dia = Math.max(0.35, Math.sqrt(q / 10 / (Math.PI / 4)));
      for (let j = 0; j < n; j++) {
        const [x, y] = at(p.x + (row * (dia * 1.2 + 1.5)) / k, p.y + (j * (dia + 0.6)) / k);
        const z = on.soffit - 0.45 - dia / 2;
        out.push({ ...base, id: `H-smk-${g.id}-${tag}${j}`, system: 'HVAC-EQUIPMENT', cat: 'equipment', family: `Axial fan, garage ${use}`, type: `${q.toFixed(2)} m³/s, ${g.fanPa} Pa`, levelId: on.floor.id, parts: [rod([x - dia * 0.6, y, z], [x + dia * 0.6, y, z], dia / 2)], nets: [`H-smk-${g.id}`], props: { Tag: `${tag}-G${i + 1}`, 'Motor kW': kw } });
      }
    });
  });
  const top = levels[levels.length - 1];
  smoke.stairs.forEach((q, i) => {
    const r = designStair(q, summerC);
    const [x, y] = at(places.stairs[i].x, places.stairs[i].y);
    const a = Math.max(0.3, Math.ceil(Math.sqrt(r.fanM3s / 8) * 20) / 20); // 8 m/s in the shaft
    const roof = top.floor.slabTop;
    out.push({ ...base, id: `H-smk-${q.id}-fan`, system: 'HVAC-EQUIPMENT', cat: 'outdoor-unit', family: 'Stair pressurization fan', type: `${r.fanM3s.toFixed(2)} m³/s, ${q.fanPa} Pa`, levelId: top.floor.id, parts: [box(x, y, a * 1.8, a * 1.6, roof + 0.3, roof + 0.3 + a * 1.5)], nets: [`H-smk-${q.id}`], props: { Tag: `SPF-${i + 1}`, 'Motor kW': r.fanKw } });
    out.push({ ...base, id: `H-smk-${q.id}-shaft`, system: 'SUPPLY', cat: 'duct', family: 'Vertical supply duct of the stair', type: `${Math.round(a * 1000)}x${Math.round(a * 1000)}`, levelId: top.floor.id, parts: [box(x, y, a, a, levels[0].floor.elev + 0.5, roof + 0.3)], nets: [`H-smk-${q.id}`], ref: 'About 8 m/s in the shaft, program value', props: { Tag: `SPF-${i + 1}` } });
  });
  return out;
}
