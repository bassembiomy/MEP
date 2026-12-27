/** Puts the three disciplines together in one model on the levels of the coordinator. */
import { COVERAGE_TARGET, coverageOf } from '../coverage';
import type { DxfEntity } from '../../store/projectStore';
import type { FireDesignResult } from '../fireProtection/fpTypes';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { resolveLevel } from '../fireProtection/project/fireProjectModel';
import { mmPerPixel } from '../hvacDrawing/components';
import { type BimSettings, type BimSources, type DiscKey, fireUsed, placeBands } from './bimLevels';
import { type Band, type BimElement, type BimLevel, type BimModel, type LevelZones, type ModelNote, type Opening, type V2, boundsOf, dist3 } from './bimTypes';
import { boxOf, planElements, type Line } from './fromPlans';
import { designCondensate } from '../hvacCondensate';
import { designChilledWater } from '../chilledWater/chwDesign';
import { freePlace, chwDepth, chwLevelElements, chwPlantElements, smokeElements } from './fromPlant';
import { fToC } from '../units';
import { type ToWorld, ductsCross, hvacDepths, hvacElements, unitHeight, type LaterPipes } from './fromHvac';
import { PlacedParts } from './clash';
import { fireDepth, fireElements } from './fromFire';
import { drainDepth, plumbingElements, waterDepth } from './fromPlumbing';
import { layoutClashes } from '../hvacEdit/moveParts';
import { sprayNotes } from './spray';
import { continuityNotes } from './continuity';
import { crossAt } from './geom2';
import { clearRods } from './unitHangers';
import { withOffsets } from './pipeFamilies';

interface Place { at: ToWorld; size: { w: number; h: number } | null; entities: DxfEntity[] }

/** Common origin: the top left corner of the floor plan. Files that show the same plan fall on each other by themselves. */
export function placer(s: BimSources, shift: BimSettings['shift']): { hvac: (id: string) => Place; fire: (id: string) => Place; plumbing: (levelId: string) => Place } {
  const make = (k: number, up: 1 | -1, x0: number, yTop: number, d: DiscKey): ToWorld => (x, y) => [(x - x0) * k + shift[d].x, up * (y - yTop) * k + shift[d].y];
  const hk = mmPerPixel(s.hvac.project) / 1000;
  const hAny = s.hvac.levels.find((l) => l.dxfBoundingBox)?.dxfBoundingBox;
  const pAny = s.plumbing.project.levels.find((l) => l.underlay)?.underlay?.bbox;
  return {
    hvac: (id) => {
      const l = s.hvac.levels.find((q) => q.id === id)!;
      const b = l.dxfBoundingBox ?? hAny;
      return { at: make(hk, -1, b?.minX ?? 0, b?.minY ?? 0, 'hvac'), size: l.dxfBoundingBox ? { w: (b!.maxX - b!.minX) * hk, h: (b!.maxY - b!.minY) * hk } : null, entities: l.dxfEntities };
    },
    plumbing: (id) => {
      const u = s.plumbing.project.levels.find((q) => q.id === id)?.underlay;
      const b = u?.bbox ?? pAny;
      return { at: make(1, -1, b?.minX ?? 0, b?.minY ?? 0, 'plumbing'), size: u ? { w: u.bbox.maxX - u.bbox.minX, h: u.bbox.maxY - u.bbox.minY } : null, entities: u?.entities ?? [] };
    },
    fire: (id) => {
      const r = resolveLevel(s.fire, id);
      const d = r.drawing ?? s.fire.levels.find((l) => l.drawing)?.drawing ?? null;
      const k = d?.metresPerUnit ?? 0.001;
      const b = d ? boxOf(d.entities) : null;
      return { at: make(k, 1, b?.x0 ?? 0, b?.y1 ?? 0, 'fire'), size: r.drawing && b ? { w: (b.x1 - b.x0) * k, h: (b.y1 - b.y0) * k } : null, entities: r.drawing?.entities ?? [] };
    }
  };
}

let fireCache: { p: unknown; r: FireDesignResult | null } = { p: null, r: null };
function fireResult(s: BimSources): FireDesignResult | null {
  if (fireCache.p === s.fire) return fireCache.r;
  let r: FireDesignResult | null = null;
  if (s.fire.pumpRoom.rect) try { r = designFireProtectionSystem(treeToFireInput(s.fire)); } catch { r = null; }
  fireCache = { p: s.fire, r };
  return r;
}

export const buildBimModel = (s: BimSources, set: BimSettings, /** Without the search for free routes and places of the plant, to compare many arrangements. */ quick = false): BimModel => withOffsets(set.offsets, () => build(s, set, quick));

function build(s: BimSources, set: BimSettings, quick: boolean): BimModel {
  const place = placer(s, set.shift);
  const levels = [...set.levels].sort((a, b) => a.elev - b.elev);
  const notes: ModelNote[] = [];
  const elements: BimElement[] = [];
  const rooms: BimModel['rooms'] = [];
  const walls = new Map<string, Line[]>();
  const st = s.plumbing.design.storeys;
  const plUsed = s.plumbing.project.levels.some((l) => l.fixtures.length > 0);
  const hv = (l: BimLevel): BimSources['hvac']['levels'][number] | undefined => s.hvac.levels.find((q) => q.id === l.hvac);
  const fireLevel = (l: BimLevel): ReturnType<typeof resolveLevel> | null => (l.fire && s.fire.levels.some((q) => q.id === l.fire) ? resolveLevel(s.fire, l.fire) : null);

  const chw = designChilledWater(s.hvac.levels, s.hvac.project);
  // levels of the projects that should be one floor stay apart when their elevations differ
  levels.forEach((l, i) => {
    const up = levels[i + 1];
    const gap = up ? up.elev - l.elev : Infinity;
    if (gap < 2.1) notes.push({ status: 'WARN', text: `${up.name} (${up.elev.toFixed(2)} m) is only ${gap.toFixed(2)} m above ${l.name} (${l.elev.toFixed(2)} m), too low for a storey: join them in the building tree if they are one floor, or correct the elevation in the project it comes from` });
  });
  const zones: LevelZones[] = levels.map((l) => {
    const h = hv(l);
    const f = fireLevel(l);
    const depth: Partial<Record<Band, number>> = { ...(h ? hvacDepths(h) : {}) };
    const fd = f ? fireDepth(s.fire.levels.find((q) => q.id === f.ownerId) ?? null) : 0;
    const cw = h && chw ? chwDepth(chw, h.id) : 0;
    if (cw) depth.refrigerant = Math.max(depth.refrigerant ?? 0, cw);
    if (fd) depth.sprinkler = fd;
    if (plUsed && l.plumbing !== null && st[l.plumbing]) { const w = waterDepth(s.plumbing.project, s.plumbing.design, l.plumbing).depth; if (w) depth.water = w; }
    const flat = !!h && !!depth.supply && !!depth.return && !ductsCross(h, s.hvac.project, place.hvac(h.id).at);
    const z = placeBands(l, depth, flat, set.clearance, plUsed && l.plumbing !== null ? drainDepth(s.plumbing.design, l.plumbing + 1) : 0);
    const unit = Math.max(0, ...(h?.zones ?? []).filter((q) => q.ducts.length && !['packaged', 'ahu', 'cassette', 'high-wall'].includes(q.systemType ?? '')).map((q) => unitHeight(q).h));
    const need = Math.max(z.needed, unit ? unit + 0.08 : 0);
    if (z.bands.length || unit) {
      const what = l.ceiling === null ? '2.1 m head room' : 'the ceiling';
      if (need > z.available + 0.005) notes.push({ status: 'FAIL', text: `${l.name}: the services need ${Math.round(need * 1000)} mm below the beams and there are ${Math.round(z.available * 1000)} mm above ${what}. Raise the floor height by ${Math.round((need - z.available) * 1000)} mm, lower the ceiling, or use flatter ducts.` });
      else notes.push({ status: 'INFO', text: `${l.name}: the services need ${Math.round(need * 1000)} mm below the beams of ${Math.round(z.available * 1000)} mm above ${what}.` });
    }
    return { ...z, needed: need };
  });

  const cds = designCondensate(s.hvac.levels, s.hvac.project);
  const placed = s.fire.levels.some((l) => l.extinguisherLayout?.units.length);
  const wanted = s.fire.levels.some((l) => l.systems.some((q) => q.kind === 'extinguishers'));
  const unplacedExtinguishers = fireUsed(s) && wanted && !placed ? (fireResult(s)?.extinguishers?.totals ?? []).map(({ unitId, qty }) => ({ unitId, qty })) : [];
  if (unplacedExtinguishers.length) notes.push({ status: 'WARN', text: `${unplacedExtinguishers.reduce((a, q) => a + q.qty, 0)} extinguishers are calculated and not on the plans yet. Place them in the Fire tab, Extinguishers.` });
  const routes: BimModel['routes'] = {};
  const refrigerant: LaterPipes[][] = [];
  const chwAt = new Map<string, number>();
  const hvacFloors: { level: BimSources['hvac']['levels'][number]; floor: { elev: number; id: string; slabTop: number }; zones: LevelZones; soffit: number; at: ToWorld }[] = [];
  let cdsFoot: number | null = null;
  const drainPumps: Record<string, number> = {};
  levels.forEach((l, i) => {
    // walls and columns from the first plan that has them
    const h = hv(l);
    const f = fireLevel(l);
    const pl = l.plumbing !== null && st[l.plumbing] ? st[l.plumbing].levelId : null;
    const plans = [h ? place.hvac(h.id) : null, f ? place.fire(l.fire!) : null, pl ? place.plumbing(pl) : null];
    let got: Line[] = [];
    for (const p of plans) {
      if (!p || got.length) continue;
      const r = planElements(l, p.entities, p.at);
      if (r.walls.length || r.elements.length) { elements.push(...r.elements); got = r.walls; }
    }
    walls.set(l.id, got);
    const sizes = plans.map((p, k) => (p?.size ? { ...p.size, d: ['HVAC', 'Fire', 'Plumbing'][k] } : null)).filter((q) => q !== null);
    const odd = sizes.find((q) => Math.abs(q.w - sizes[0].w) > 0.02 * sizes[0].w || Math.abs(q.h - sizes[0].h) > 0.02 * sizes[0].h);
    if (odd) notes.push({ status: 'WARN', text: `${l.name}: the ${sizes[0].d} plan is ${sizes[0].w.toFixed(1)} x ${sizes[0].h.toFixed(1)} m and the ${odd.d} plan is ${odd.w.toFixed(1)} x ${odd.h.toFixed(1)} m. Check the drawing units, or move a discipline with the shift values until they match.` });
    if (h) {
      const at = place.hvac(h.id).at;
      h.zones.forEach((z) => rooms.push({ levelId: l.id, name: z.name, pts: Array.from({ length: z.points.length / 2 }, (_, k) => at(z.points[2 * k], z.points[2 * k + 1])) }));
      const top = i === levels.length - 1 || (levels[i + 1].ceiling === null && levels[i + 1].beam === 0 && !hv(levels[i + 1])?.zones.length);
      elements.push(...hvacElements(h, s.hvac.levels, s.hvac.project, at, zones[i], { elev: l.elev, id: l.id, top, slabTop: l.elev + l.height }, notes, cds ? { design: cds, below: cdsFoot, quick, done: (z, pumps) => { cdsFoot = z; drainPumps[h.id] = pumps; } } : undefined, refrigerant[i] = []));
      const floor = { elev: l.elev, id: l.id, slabTop: l.elev + l.height };
      if (h.zones.length) hvacFloors.push({ level: h, floor, zones: zones[i], soffit: zones[i].soffit, at });
      for (const z of h.zones) {
        const cover = coverageOf(z, s.hvac.project);
        if (cover && cover.ratio < COVERAGE_TARGET) notes.push({ status: 'WARN', text: `${z.name}: the air reaches ${Math.round(cover.ratio * 100)} % of the floor. Use Cover the whole room in the HVAC tab.` });
      }
      for (const z of h.zones) for (const t of new Set(layoutClashes(z, s.hvac.project).map((c) => c.text))) notes.push({ status: 'WARN', text: `${z.name}: ${t[0].toLowerCase()}${t.slice(1)}. Move the part, choose another system or enlarge the space in the HVAC tab.` });
      if (Math.abs(h.elevation - l.elev) > 0.01) notes.push({ status: 'WARN', text: `${l.name} is at ${l.elev.toFixed(2)} m here and at ${h.elevation.toFixed(2)} m in the HVAC project.` });
    }
    if (f) {
      if (!h?.zones.length) { const at = place.fire(l.fire!).at; f.rooms.forEach((r) => rooms.push({ levelId: l.id, name: r.name, pts: Array.from({ length: r.polygon.length / 2 }, (_, k) => at(r.polygon[2 * k], r.polygon[2 * k + 1])) })); }
      if (Math.abs(f.level.elevationM - l.elev) > 0.01) notes.push({ status: 'WARN', text: `${l.name} is at ${l.elev.toFixed(2)} m here and at ${f.level.elevationM.toFixed(2)} m in the fire project. The hydraulic calculation uses the fire project.` });
      const cei = f.rooms.map((r) => r.ceilingHeightM);
      if (l.ceiling !== null && cei.length && Math.abs(Math.min(...cei) - l.ceiling) > 0.25) notes.push({ status: 'WARN', text: `${l.name}: ceiling ${l.ceiling} m here, ${Math.min(...cei)} m in the fire project.` });
      if (f.rooms.length && !s.fire.levels.find((q) => q.id === f.ownerId)?.generated.floorPiping) notes.push({ status: 'WARN', text: `${l.name}: the sprinkler piping is not designed yet. Finish the floor in the Fire tab.` });
    }
    if (pl && plUsed && Math.abs(st[l.plumbing!].z - l.elev) > 0.01) notes.push({ status: 'WARN', text: `${l.name} is at ${l.elev.toFixed(2)} m here and at ${st[l.plumbing!].z.toFixed(2)} m in the plumbing project.` });
  });
  // the drain valves of the sprinklers turn away from the water pipes, so these are made first
  const wet: BimElement[] = [];
  if (plUsed) {
    const list = levels.flatMap((level, i) => (level.plumbing !== null && st[level.plumbing] ? [{ level, zones: zones[i], at: place.plumbing(st[level.plumbing].levelId).at, below: i ? { level: levels[i - 1], zones: zones[i - 1] } : null, index: level.plumbing }] : []));
    wet.push(...plumbingElements(s.plumbing.project, s.plumbing.design, list, notes));
    if (list.length < st.length) notes.push({ status: 'WARN', text: `${st.length - list.length} plumbing storeys have no level in the building model. Take the levels from the projects again.` });
  }
  if (fireUsed(s)) elements.push(...fireElements(s.fire, fireResult(s), levels.flatMap((level, i) => (level.fire && fireLevel(level) ? [{ level, zones: zones[i], ...((): { at: ToWorld; mpu: number } => { const q = place.fire(level.fire); return { at: q.at, mpu: 1 }; })() }] : [])), [...elements, ...wet]));
  elements.push(...wet);
  // the plant, its pipes and the fans go in last: they take the free places
  if (hvacFloors.length) {
    const [low, top] = [hvacFloors[0], hvacFloors[hvacFloors.length - 1]];
    const garage = levels.findIndex((l) => /garage|parking|basement|جراج/i.test(l.name));
    const pts = rooms.filter((r) => r.levelId === top.floor.id).flatMap((r) => r.pts);
    const plan = { x0: Math.min(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), x1: Math.max(...pts.map((q) => q[0])), y1: Math.max(...pts.map((q) => q[1])) };
    const say = (what: string, [x, y]: V2): void => { if (x || y) notes.push({ status: 'INFO', text: `${what} moved ${Math.hypot(x, y).toFixed(1)} m from the automatic place to stay clear of other services. Drag the mark on the HVAC plan to choose the place.` }); };
    if (chw) for (const f of hvacFloors) {
      const near = elements.filter((e) => { const b = boundsOf(e.parts); return b[5] > f.floor.elev && b[2] < f.floor.slabTop; });
      const pipes = chwLevelElements(f.level, chw, near, f.floor, f.zones, f.at, quick, Object.keys(set.offsets).length ? set.routes?.[f.level.id] : undefined);
      if (pipes) { elements.push(...pipes.parts); chwAt.set(f.level.id, pipes.route.z); routes[f.level.id] = pipes.route; }
    }
    levels.forEach((l, i) => {
      if (!refrigerant[i]?.length) return;
      const near = elements.filter((e) => { const b = boundsOf(e.parts); return e.cat !== 'support' && b[5] > l.elev && b[2] < l.elev + l.height; });
      const placed = new PlacedParts(near, 0.025);
      for (const make of refrigerant[i]) { const parts = make(placed, near, quick); elements.push(...parts); near.push(...parts); placed.add(parts); }
    });
    if (chw && chwAt.size) {
      const q = freePlace((x, y) => chwPlantElements(chw, s.hvac.project, s.hvac.levels, chwAt, top.at, top.floor, low.floor, [x, y]), elements, chw.settings.place === 'roof' ? plan : null, quick || !!s.hvac.project.chilledWater?.plant);
      elements.push(...q.parts);
      say('The chiller plant was', q.moved);
      const beyond = chw.settings.place !== 'roof' ? 0 : q.parts.filter((e) => e.system === 'HVAC-EQUIPMENT').reduce((a, e) => { const b = boundsOf(e.parts); return Math.max(a, plan.x0 - b[0], plan.y0 - b[1], b[3] - plan.x1, b[4] - plan.y1); }, 0);
      if (beyond > 0.1) notes.push({ status: 'WARN', text: `The roof is too small for the chiller plant: it stands ${beyond.toFixed(1)} m over the edge. Put the plant on the ground in the chilled water panel, or choose DX units for this building.` });
    }
    for (const fan of smokeElements(s.hvac.project, hvacFloors, top.at, s.hvac.project.units === 'metric' ? s.hvac.project.outdoorDb : fToC(s.hvac.project.outdoorDb), garage >= 0 ? { floor: { elev: levels[garage].elev, id: levels[garage].id, slabTop: levels[garage].elev + levels[garage].height }, soffit: zones[garage].soffit } : undefined)) {
      const q = freePlace(fan.make, elements, fan.garage ? plan : null, quick || fan.fixed);
      elements.push(...q.parts);
      say(`${fan.name} ${fan.garage ? 'were' : 'was'}`, q.moved);
    }
  }
  clearRods(elements);
  const site = s.plumbing.project.site;
  if (elements.some((e) => e.disc === 'PLUMBING' && e.cat === 'tank') && !site.groundTank && !site.plant?.ground?.outline && !site.plant?.ground?.tank) notes.push({ status: 'WARN', text: 'The water tank and its pumps stand in an automatic place that knows nothing of the rooms. Mark the tank room on the Plumbing plan before the clash test is final.' });
  if (!elements.some((e) => e.disc !== 'BUILDING')) notes.push({ status: 'WARN', text: 'Nothing is designed yet. Design at least one system in the HVAC, Fire or Plumbing tab.' });
  let list = set.supports ? elements : elements.filter((e) => e.cat !== 'support');
  // details drawn beside the plan are not part of the building: walls far from every room and service go
  for (const l of levels) {
    const pts: V2[] = rooms.filter((r) => r.levelId === l.id).flatMap((r) => r.pts);
    for (const e of list) if (e.levelId === l.id && e.disc !== 'BUILDING' && e.system !== 'FIRE-PUMP' && !e.nets.includes('P-site')) { const b = boundsOf(e.parts); pts.push([b[0], b[1]], [b[3], b[4]]); }
    if (!pts.length) continue;
    const box = [Math.min(...pts.map((q) => q[0])) - 8, Math.min(...pts.map((q) => q[1])) - 8, Math.max(...pts.map((q) => q[0])) + 8, Math.max(...pts.map((q) => q[1])) + 8];
    const near = (b: readonly number[]): boolean => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1];
    walls.set(l.id, (walls.get(l.id) ?? []).filter(([p, q]) => near([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])])));
    list = list.filter((e) => { if (e.levelId !== l.id || (e.cat !== 'wall' && e.cat !== 'column')) return true; const b = boundsOf(e.parts); return near([b[0], b[1], b[3], b[4]]); });
  }

  // slabs under every level, over the area that is used
  levels.forEach((l) => {
    const own = list.filter((e) => e.levelId === l.id && !['chamber', 'outdoor-unit'].includes(e.cat) && !e.nets.includes('P-site') && e.system !== 'FIRE-PUMP' && e.system !== 'REFRIGERANT' && !e.id.startsWith('F-main') && !e.id.startsWith('H-chp-') && !e.id.startsWith('H-smk-'));
    const pts: V2[] = [...rooms.filter((r) => r.levelId === l.id).flatMap((r) => r.pts), ...(walls.get(l.id) ?? []).flat()];
    if (pts.length) for (const e of own) if (['fixture', 'drain', 'equipment', 'unit'].includes(e.cat)) { const b = boundsOf(e.parts); if (Math.abs(b[2] - l.elev) < 0.15) pts.push([b[0], b[1]], [b[3], b[4]]); }
    if (!pts.length) for (const e of own) { const b = boundsOf(e.parts); pts.push([b[0], b[1]], [b[3], b[4]]); }
    // a roof covers the storey under it, also where nothing stands on it
    const open = (l.plumbing !== null && st[l.plumbing]?.use === 'roof') || (l.ceiling === null && l.beam === 0);
    const below = open ? list.find((e) => e.id === `B-${levels[levels.indexOf(l) - 1]?.id}-slab`) : undefined;
    if (below) { const b = boundsOf(below.parts); pts.push([b[0], b[1]], [b[3], b[4]]); }
    if (!pts.length) return;
    const [x0, x1, y0, y1] = [Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[1]))];
    const i = levels.indexOf(l);
    const t = i ? levels[i - 1].slab : 0.15;
    list.push({ id: `B-${l.id}-slab`, disc: 'BUILDING', system: 'SLAB', cat: 'slab', family: 'Floor slab', type: `${Math.round(t * 1000)} mm`, levelId: l.id, parts: [{ k: 'prism', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0: l.elev - t, z1: l.elev }], nets: ['B'], ref: 'Level table; outline from the plans' });
    // the slab over the highest storey carries its hangers and the units on the roof
    if (i === levels.length - 1 && !open && own.some((e) => e.cat !== 'fixture' && e.cat !== 'tank' && boundsOf(e.parts)[5] > l.elev + l.height - l.slab - 0.05)) list.push({ id: `B-${l.id}-roof`, disc: 'BUILDING', system: 'SLAB', cat: 'slab', family: 'Roof slab', type: `${Math.round(l.slab * 1000)} mm`, levelId: l.id, parts: [{ k: 'prism', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0: l.elev + l.height - l.slab, z1: l.elev + l.height }], nets: ['B'], ref: 'Level table; outline from the rooms and walls' });
  });
  // outdoor units and plant beside the slab get their own base: a pad on the ground, a platform on the wall higher up
  const lowest = levels.find((l) => l.elev >= -0.01);
  for (const e of list.filter((q) => q.cat === 'outdoor-unit' || (q.id.startsWith('H-chp-') && ['tank', 'pump', 'unit', 'equipment'].includes(q.cat)))) {
    const b = boundsOf(e.parts);
    if (list.some((q) => { if (q.cat !== 'slab') return false; const s = boundsOf(q.parts); return Math.abs(s[5] - b[2]) < 0.12 && b[0] < s[3] && b[3] > s[0] && b[1] < s[4] && b[4] > s[1]; })) continue;
    const ground = lowest && Math.abs(b[2] - lowest.elev) < 0.3;
    list.push({ id: `${e.id}-base`, disc: e.disc, system: e.system, cat: 'slab', family: ground ? 'Concrete pad' : 'Steel platform on wall brackets', type: '100 mm', levelId: e.levelId, parts: [{ k: 'prism', pts: [[b[0] - 0.1, b[1] - 0.1], [b[3] + 0.1, b[1] - 0.1], [b[3] + 0.1, b[4] + 0.1], [b[0] - 0.1, b[4] + 0.1]], z0: b[2] - 0.1, z1: b[2] }], nets: ['B', ...e.nets], ref: 'IMC 304.10; structural engineer to confirm', props: {} });
  }
  // the pump room and the tank stand on their own slab when they are outside the building
  const pump = list.filter((e) => e.system === 'FIRE-PUMP');
  const pl = levels.find((l) => l.id === pump[0]?.levelId);
  const under = pl && list.find((e) => e.id === `B-${pl.id}-slab`);
  if (pl) {
    const [b, h] = [boundsOf(pump.filter((e) => e.cat === 'pump' || e.cat === 'equipment' || e.cat === 'tank').flatMap((e) => e.parts), 0.3), under ? boundsOf(under.parts) : null];
    if (!h || b[0] < h[0] || b[1] < h[1] || b[3] > h[3] || b[4] > h[4]) list.push({ id: 'B-pump-room-slab', disc: 'BUILDING', system: 'SLAB', cat: 'slab', family: 'Floor slab', type: '200 mm', levelId: pl.id, parts: [{ k: 'prism', pts: [[b[0], b[1]], [b[3], b[1]], [b[3], b[4]], [b[0], b[4]]], z0: pl.elev - 0.2, z1: pl.elev }], nets: ['B'], ref: 'Pump room layout; confirm with the structural drawings' });
  }
  if (!quick) notes.push(...continuityNotes({ elements: list, levels, rooms }, set.supports), ...sprayNotes({ elements: list, levels, rooms }));
  // ids are the keys of reviews, offsets and IFC objects
  const ids = new Set<string>();
  for (const e of list) { let id = e.id; for (let k = 2; ids.has(id); k++) id = `${e.id}#${k}`; e.id = id; ids.add(id); }
  return { name: s.hvac.project.name || s.fire.info.name || s.plumbing.project.name || 'Project', levels, zones, elements: list, openings: openingsOf(list, walls, levels), rooms, notes, drainPumps, routes, unplacedExtinguishers };
}

/** Builder's work: holes where pipes and ducts pass walls and slabs, 50 mm larger all round. */
function openingsOf(elements: readonly BimElement[], walls: ReadonlyMap<string, Line[]>, levels: readonly BimLevel[]): Opening[] {
  const out: Opening[] = [];
  const add = (o: Omit<Opening, 'tag'>): void => {
    if (out.some((q) => q.kind === o.kind && q.elementId === o.elementId && Math.hypot(q.x - o.x, q.y - o.y) < 0.6 && Math.abs(q.z - o.z) < 0.4)) return;
    out.push({ tag: '', ...o });
  };
  const slabs = elements.filter((e) => e.cat === 'slab').map((e) => ({ e, p: e.parts[0] as Extract<BimElement['parts'][number], { k: 'prism' }>, b: boundsOf(e.parts) }));
  for (const e of elements) {
    if (!['duct', 'pipe', 'flex-duct'].includes(e.cat)) continue;
    const ins = e.ins ?? 0;
    const near = walls.get(e.levelId) ?? [];
    for (const p of e.parts) {
      let a: [number, number, number];
      let b: typeof a;
      let w: number;
      let h: number;
      if (p.k === 'rod') { [a, b] = [p.a, p.b]; w = h = 2 * (p.r + ins); }
      else {
        if (p.pts.length !== 4) continue;
        const m = (i: number, j: number): V2 => [(p.pts[i][0] + p.pts[j][0]) / 2, (p.pts[i][1] + p.pts[j][1]) / 2];
        const z = (p.z0 + p.z1) / 2;
        [a, b] = [[...m(0, 3), z], [...m(1, 2), z]];
        w = Math.hypot(p.pts[3][0] - p.pts[0][0], p.pts[3][1] - p.pts[0][1]) + 2 * ins;
        h = p.z1 - p.z0 + 2 * ins;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.1) continue;
      }
      const info = { elementId: e.id, system: e.system, size: e.type };
      const flat = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (flat > 0.02) {
        const [x0, x1, y0, y1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
        for (const [q, r] of near) {
          if (Math.max(q[0], r[0]) < x0 || Math.min(q[0], r[0]) > x1 || Math.max(q[1], r[1]) < y0 || Math.min(q[1], r[1]) > y1) continue;
          const t = crossAt([a[0], a[1]], [b[0], b[1]], q, r);
          if (t === null) continue;
          const l = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1;
          const sin = Math.abs((b[0] - a[0]) * (r[1] - q[1]) - (b[1] - a[1]) * (r[0] - q[0])) / (flat * l);
          if (sin < 0.3) continue;
          add({ kind: 'wall', levelId: e.levelId, x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t, w: w + 0.1, h: h + 0.1, ...info });
        }
      }
      if (p.k === 'rod' && Math.abs(b[2] - a[2]) > 0.7 * dist3(a, b)) for (const s of slabs) {
        if (Math.min(a[2], b[2]) > s.p.z0 || Math.max(a[2], b[2]) < s.p.z1 || a[0] < s.b[0] || a[0] > s.b[3] || a[1] < s.b[1] || a[1] > s.b[4]) continue;
        add({ kind: 'slab', levelId: s.e.levelId, x: a[0], y: a[1], z: s.p.z1, w: w + 0.1, h: w + 0.1, ...info });
      }
      if (p.k === 'prism' && e.family.startsWith('Vertical')) for (const s of slabs) if (p.z0 <= s.p.z0 && p.z1 >= s.p.z1) add({ kind: 'slab', levelId: s.e.levelId, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: s.p.z1, w: w + 0.1, h: flat + 0.1, ...info });
    }
  }
  const order = new Map(levels.map((l, i) => [l.id, i]));
  out.sort((p, q) => order.get(p.levelId)! - order.get(q.levelId)! || p.system.localeCompare(q.system) || p.x - q.x);
  out.forEach((o, i) => (o.tag = `BW-${String(i + 1).padStart(3, '0')}`));
  return out;
}
