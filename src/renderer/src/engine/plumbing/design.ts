/** Complete plumbing design of a project: results, checks and the calculation report rows. */
import { CODES, FIXTURES, LITRES, branchDrainIn, buildingDrainIn, clause, codeBasis, minSlope, tableSet, wsfuOf } from './codes';
import { blockedShafts, freeShaft } from './clearStacks';
import { SUMP_SLOPE, designDrainage, drainForFlow, interceptorPoint, plantPoint, rainLeaders, stormDrain, sumpPoint, trapPoint } from './drainage';
import { countsOf, drainRoots, floorPipes, heaterOf, stackPoint, storeysOf } from './floors';
import { BAR_PER_M, PIPE_NAMES, drainLabel } from './pipes';
import type { CalcSection, Chamber, CheckItem, DrainageDesign, FixtureType, FloorPipe, MainPipe, PlantLayout, PlumbingDesign, PlumbingProject, Point, PumpSet, RainLeader, Storey, Tank, WaterDesign } from './plTypes';
import { TANK_FAMILIES, placePlant, plantLevel, roundPlant } from './plantRoom';
import { routeTree } from './routing';
import { designWater } from './water';

export function designPlumbing(p: PlumbingProject): PlumbingDesign {
  const storeys = storeysOf(p);
  const pipes: Record<string, FloorPipe[]> = Object.fromEntries(p.levels.map((l) => [l.id, floorPipes(p, l)]));
  let water = designWater(p, storeys, pipes);
  const place = (): PlumbingDesign['plant'] => ({
    ground: p.shafts.length && water.totalUnits > 0 ? placePlant(p, water, storeys, 'ground', plantPoint(p, 'groundTank')) : null,
    roof: p.shafts.length ? placePlant(p, water, storeys, 'roof', plantPoint(p, 'roofTank')) : null
  });
  let plant = place();
  // the room decides the tank size, and the water depth changes the pump heads
  const other = (a: Tank | null | undefined, b: Tank | null): boolean => !!a && !!b && (a.length !== b.length || a.width !== b.width || a.depth !== b.depth);
  for (let i = 0; i < 2 && (other(plant.ground?.tank, water.ground) || other(plant.roof?.tank, water.roof)); i++) {
    water = designWater(p, storeys, pipes, { ground: plant.ground?.tank ?? null, roof: plant.roof?.tank ?? null });
    plant = place();
  }
  if (plant.ground) water.ground = plant.ground.tank;
  if (plant.roof) water.roof = plant.roof.tank;
  const drainage = designDrainage(p, storeys, pipes);
  const leaders = drainage.storm ? rainLeaders(p, drainage.storm.leaders) : [];
  return { storeys, water, drainage, plant, leaders, floorPipes: pipes, mains: mainsOf(p, water, drainage, plant, leaders, storeys, pipes), checks: checksOf(p, storeys, pipes, water, drainage, plant), calc: calcOf(p, storeys, water, drainage) };
}

/** Header pipes: tank room to shafts, roof tank to shafts, stacks and sump to the chambers. */
/** Point 0.12 m outside the tank side that faces q. */
function tankSide(l: PlantLayout, q: Point, shift = 0): Point {
  const a = (l.body.rot * Math.PI) / 180;
  const [dx, dy] = [q.x - l.body.x, q.y - l.body.y];
  const [u, v] = [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)];
  const [hw, hd] = [l.body.w / 2, l.body.d / 2];
  const clamp = (t: number, h: number): number => Math.min(Math.max(t, -h + 0.4), Math.max(h - 0.4, -h + 0.4)) + (t > 0 ? -shift : shift);
  const [x, y] = Math.abs(u) - hw > Math.abs(v) - hd ? [Math.sign(u || 1) * (hw + 0.12), clamp(v, hd)] : [clamp(u, hw), Math.sign(v || 1) * (hd + 0.12)];
  return { x: Math.round((l.body.x + x * Math.cos(a) - y * Math.sin(a)) * 1000) / 1000, y: Math.round((l.body.y + x * Math.sin(a) + y * Math.cos(a)) * 1000) / 1000 };
}

function mainsOf(p: PlumbingProject, w: WaterDesign, d: DrainageDesign, plant: PlumbingDesign['plant'], leaders: readonly RainLeader[], storeys: readonly Storey[], pipes: Record<string, FloorPipe[]>): MainPipe[] {
  if (p.shafts.length === 0) return [];
  const out: MainPipe[] = [];
  const low = plantLevel(p, 'ground').id;
  const top = p.levels[p.levels.length - 1].id;
  const ground = (p.levels.find((l) => !l.below) ?? p.levels[0]).id;
  const anchor = new Map<string, number>();
  const count = new Map<string, number>();
  const run = (levelId: string, from: Point, tags: Set<string>, label: string, service: MainPipe['service'] = 'cold'): void => {
    // parallel headers, 0.4 m apart, each with its own entry into the shaft
    const k = count.get(levelId) ?? 0;
    count.set(levelId, k + 1);
    const list = p.shafts.filter((q) => tags.has(q.tag));
    const targets = list.map((q) => ({ id: q.id, x: q.x + [-0.25, 0.2, 0.36, -0.38][k % 4], y: from.y > q.y ? q.y + 0.5 + 0.4 * k : q.y - 0.5 - 0.4 * k }));
    if (!list.length) return;
    const up = list[0].y < from.y ? -1 : 1;
    if (!anchor.has(levelId)) anchor.set(levelId, from.y);
    const lane = { x: from.x, y: anchor.get(levelId)! + up * (0.4 + 0.4 * k) };
    targets.forEach((t, i) => out.push({ levelId, service, a: { x: t.x, y: t.y }, b: { x: t.x, y: list[i].y + (from.y > list[i].y ? 0.3 : -0.3) }, label }));
    put(levelId, service, from, targets, label, routeTree(from, Math.abs(lane.y - from.y) > 0.05 ? [lane] : [], targets));
  };
  /** On the roof the pipes run on low supports, so they go round the tank and the sets. */
  const put = (levelId: string, service: MainPipe['service'], from: Point, targets: readonly Point[], label: string, straight: readonly { a: Point; b: Point }[], sizeIn?: number): void => {
    const l = levelId === top ? plant.roof : null;
    const round = l && roundPlant(l, straight, from, targets, out.filter((m) => m.levelId === levelId), l.blocks.find((b) => Math.hypot(b.out.x - from.x, b.out.y - from.y) < 0.2));
    for (const e of round || straight) out.push({ levelId, service, a: e.a, b: e.b, label, ...(sizeIn ? { sizeIn } : {}) });
  };
  const block = (tag: string | undefined): Point | undefined => [plant.ground, plant.roof].flatMap((l) => l?.blocks ?? []).find((b) => b.tag === tag)?.out;
  const tags = (z: WaterDesign['zones'][number]): Set<string> => new Set(z.risers.map((r) => r.shaftTag));
  if (w.transfer) run(low, block(w.transfer.tag) ?? plantPoint(p, 'groundTank'), new Set([p.shafts[0].tag]), `TP ${w.transferMain!.label}`);
  if (w.transfer && plant.roof) {
    // the riser of the transfer pumps ends in the roof tank
    const s = p.shafts[0];
    const to = tankSide(plant.roof, s, 0.5);
    const from = { x: s.x - 0.25, y: s.y + (to.y > s.y ? 0.36 : -0.36) };
    put(top, 'cold', from, [to], `FILL ${w.transferMain!.label}`, routeTree(from, [], [{ id: 't', ...to }]), w.transferMain!.sizeIn);
  }
  for (const z of w.zones) {
    const levelId = z.kind === 'booster' ? low : top;
    const l = z.kind === 'booster' ? plant.ground : plant.roof;
    const from = block(z.pumps?.tag) ?? l?.outlet ?? plantPoint(p, z.kind === 'booster' ? 'groundTank' : 'roofTank');
    run(levelId, from, tags(z), `${z.tag} ${z.main.label}`);
    const heater = l?.blocks.find((b) => b.tag === z.heater?.tag);
    const hot = z.risers.filter((r) => r.service === 'hot' && r.segments.length);
    if (!z.heater || !heater || !hot.length) continue;
    const big = hot.flatMap((r) => r.segments).reduce((a, q) => (q.idMm > a.idMm ? q : a));
    put(levelId, 'cold', from, [heater.suction], `${heater.tag} FEED ${big.label}`, routeTree(from, [], [{ id: 'h', ...heater.suction }]), big.sizeIn);
    const own = new Set(hot.map((r) => r.shaftTag));
    run(levelId, heater.out, own, `${heater.tag} ${big.label}`, 'hot');
    run(levelId, { x: heater.out.x + 0.15, y: heater.out.y }, own, `${z.heater.pump.tag} ${z.heater.returnLabel}`, 'return');
  }
  const near = (q: Point): Chamber => d.chambers.reduce((b, c) => (Math.hypot(c.x - q.x, c.y - q.y) < Math.hypot(b.x - q.x, b.y - q.y) ? c : b));
  // beside the drain between the chambers, then into the chamber
  const enter = (service: 'drain' | 'pumped', from: Point, to: Chamber, label: string): void => {
    const y = Math.abs(from.x - to.x) < 0.05 ? to.y : to.y + Math.sign(from.y - to.y || -1) * 1;
    const x = y === to.y ? from.x : to.x;
    for (const [a, b] of [[from, { x: from.x, y }], [{ x: from.x, y }, { x, y }], [{ x, y }, { x, y: to.y }]]) if (a.x !== b.x || a.y !== b.y) out.push({ levelId: ground, service, a, b, label, to: to.tag });
  };
  if (d.garage && d.interceptor) {
    const t = trapPoint(p);
    const q = interceptorPoint(p, d.interceptor.length);
    const sizeIn = drainForFlow(d.garage.flow, 1, 4);
    const go = (levelId: string, a: Point, b: Point): void => { if (Math.hypot(a.x - b.x, a.y - b.y) > 0.01) out.push({ levelId, service: 'garage', a, b, label: drainLabel(sizeIn), sizeIn }); };
    const lowest = p.levels[0].id;
    const end = d.sumps.some((s) => s.kind === 'garage') ? plantPoint(p, 'sump') : d.chambers.length ? near(q) : q;
    go(lowest, t, { x: q.x, y: q.y });
    go(lowest, { x: q.x, y: q.y }, { x: end.x, y: q.y });
    go(lowest, { x: end.x, y: q.y }, { x: end.x, y: end.y });
  }
  // the drains of the floors below ground run to the sewage pit
  const pit = d.sumps.findIndex((s) => s.kind === 'sewage');
  if (pit >= 0) {
    const at = sumpPoint(p, d.sumps, pit);
    const low = new Map(storeys.filter((s) => s.below).flatMap((s) => drainRoots(pipes[s.levelId] ?? []).map((q) => [`${q.at.x},${q.at.y}`, q] as const)));
    const units = (id: string): number => storeys.filter((s) => s.below).flatMap((s) => drainRoots(pipes[s.levelId] ?? [])).filter((q) => `${q.at.x},${q.at.y}` === id).reduce((a, q) => a + q.pipes.filter((e) => e.a.x === q.at.x && e.a.y === q.at.y).reduce((b, e) => b + e.units, 0), 0);
    const least = Math.max(3, ...[...low.values()].flatMap((q) => q.pipes.map((e) => e.sizeIn ?? 0)));
    for (const e of routeTree(at, [], [...low].map(([id, q]) => ({ id, ...q.at })))) {
      const sizeIn = buildingDrainIn(e.ids.reduce((a, id) => a + units(id), 0), Math.max(SUMP_SLOPE, minSlope(least, tableSet(p.code, p.settings))), least, tableSet(p.code, p.settings)) ?? 15;
      out.push({ levelId: p.levels[0].id, service: 'drain', a: e.b, b: e.a, label: drainLabel(sizeIn), sizeIn, to: d.sumps[pit].tag });
    }
  }
  if (d.storm) for (const e of stormDrain(p, leaders, d.storm.flow)) out.push({ levelId: ground, service: 'storm', a: e.a, b: e.b, label: drainLabel(e.sizeIn), sizeIn: e.sizeIn });
  if (d.chambers.length) {
    d.stacks.forEach((st) => {
      const shaft = p.shafts.find((q) => q.tag === st.shaftTag)!;
      const from = stackPoint(shaft, st.kind === 'waste');
      const to = near(shaft);
      enter('drain', from, to, drainLabel(st.baseIn));
    });
    d.sumps.forEach((q, i) => {
      const a = sumpPoint(p, d.sumps, i);
      enter('pumped', a, near(a), `${q.tag} ${drainLabel(q.dischargeIn)}`);
    });
  }
  return out;
}

export const range = (d: Pick<PlumbingDesign, 'storeys'>, list: readonly number[]): string => {
  if (list.length === 0) return '-';
  const a = d.storeys[Math.min(...list)].label;
  const b = d.storeys[Math.max(...list)].label;
  return a === b ? a : `${a} to ${b}`;
};
export const pumpText = (q: PumpSet): string => `${q.duty} duty + ${q.standby} standby, ${q.flowEach.toFixed(2)} L/s at ${q.headM.toFixed(0)} m, ${q.motorKw} kW each`;
export const roofTankFloor = (p: PlumbingProject, storeys: Storey[]): number => {
  const r = storeys[storeys.length - 1];
  return r ? (r.use === 'roof' ? r.z : r.z + r.ftf) + p.settings.roofTankStand : 0;
};

function checksOf(p: PlumbingProject, storeys: Storey[], pipes: Record<string, FloorPipe[]>, w: WaterDesign, d: DrainageDesign, plant: PlumbingDesign['plant']): CheckItem[] {
  const s = p.settings;
  const set = tableSet(p.code, s);
  const out: CheckItem[] = [];
  const add = (status: CheckItem['status'], title: string, detail: string, ref = ''): void => void out.push({ status, title, detail, ref });
  const ref = (k: Parameters<typeof clause>[2]): string => clause(p.code, s, k);
  if (CODES[p.code].note) add('WARN', 'Code tables', CODES[p.code].note, codeBasis(p.code, s));
  if (w.people === 0 && w.totalUnits > 0) add('FAIL', 'Population', 'Enter the number of people on each level. The tanks are sized from it.');
  for (const { shaft, fixture, level } of blockedShafts(p)) {
    const to = freeShaft(p, shaft);
    out.push({ status: 'WARN', title: `Shaft ${shaft.tag}`, detail: `Its pipes run through the ${FIXTURES[fixture.type].label.toLowerCase()} on ${level}. ${to ? `The nearest free place is ${Math.hypot(to.x - shaft.x, to.y - shaft.y).toFixed(1)} m away.` : 'There is no free place within 2 m: move the shaft or the fixture on the plan.'}`, ref: '', ...(to ? { fix: 'shafts' as const } : {}) });
  }
  if (s.hot === 'local') for (const l of p.levels) {
    const used = new Set(l.fixtures.map((f) => (f.type === 'heater' || wsfuOf(f.type, l.publicUse, set)[1] <= 0 ? undefined : heaterOf(l, f, l.publicUse, set)?.id)));
    const idle = l.fixtures.filter((f) => f.type === 'heater' && !used.has(f.id)).length;
    if (idle) add('WARN', `Water heaters on ${l.name}`, `${idle} serve${idle === 1 ? 's' : ''} no fixture, so no pipes are drawn to ${idle === 1 ? 'it' : 'them'}: every fixture has a nearer heater, or there is none that needs hot water. Remove or move ${idle === 1 ? 'it' : 'them'}.`);
  }
  const all = w.zones.flatMap((z) => z.pressures.map((q) => ({ ...q, zone: z })));
  const prv = all.filter((q) => q.prv);
  if (all.length) {
    const max = all.reduce((a, q) => (q.staticBar > a.staticBar ? q : a));
    if (prv.length) add('WARN', 'Pressure reducing valves', `Needed at ${range({ storeys }, prv.map((q) => q.storey))}: the static pressure is ${max.staticBar.toFixed(1)} bar. One storey cannot be split into two zones.`, ref('pressure'));
    else add('PASS', 'No pressure reducing valves', `${w.zones.length} pressure zone(s). Highest static pressure ${max.staticBar.toFixed(1)} bar at ${storeys[max.storey].label}, limit ${s.maxStaticBar} bar.`, ref('pressure'));
    const low = all.filter((q) => q.residualBar < q.needBar - 1e-6);
    const worst = all.reduce((a, q) => (q.residualBar - q.needBar < a.residualBar - a.needBar ? q : a));
    if (low.length) add('FAIL', 'Flow pressure', `Too low at ${range({ storeys }, low.map((q) => q.storey))}: ${worst.residualBar.toFixed(2)} bar, ${worst.needBar.toFixed(2)} bar needed. Place the shaft nearer to the fixtures or add a guide point.`, ref('flowPressure'));
    else add('PASS', 'Flow pressure', `Lowest margin at ${storeys[worst.storey].label}: ${worst.residualBar.toFixed(2)} bar, ${worst.needBar.toFixed(2)} bar needed.`, ref('flowPressure'));
  }
  if (s.maxStaticBar > 5.52) add('FAIL', 'Static pressure limit', `The limit is set to ${s.maxStaticBar} bar. The code limit is 5.5 bar (80 psi).`, ref('pressure'));
  const water = [...Object.values(pipes).flat().filter((q) => q.service === 'cold' || q.service === 'hot').map((q) => ({ v: q.velocity, max: q.service === 'hot' ? s.hotVelocity : s.coldVelocity })), ...w.zones.flatMap((z) => z.risers.flatMap((r) => r.segments.map((q) => ({ v: q.velocity, max: r.service === 'hot' ? s.hotVelocity : s.coldVelocity }))))];
  if (water.length) {
    const fast = water.filter((q) => q.v > q.max + 1e-6);
    if (fast.length) add('FAIL', 'Water velocity', `${fast.length} pipe(s) above the design velocity, up to ${Math.max(...fast.map((q) => q.v)).toFixed(1)} m/s. Choose a pipe material with larger sizes or add a shaft.`);
    else add('PASS', 'Water velocity', `Highest ${Math.max(...water.map((q) => q.v)).toFixed(1)} m/s.`);
  }
  const high = w.zones.filter((z) => z.pumps && z.pumps.headM * BAR_PER_M > (s.pipe === 'steel' ? 16 : 10));
  if (high.length) add('WARN', 'Pipe pressure class', `The riser of ${high.map((z) => z.tag).join(', ')} works above 10 bar at its foot. Use steel or a higher pressure class for the express part.`);
  // capacities of the tables
  const tooMuch = Object.values(pipes).flat().filter((q) => q.service === 'drain' && branchDrainIn(q.units, 1.5, set) === null);
  if (tooMuch.length) add('FAIL', 'Floor drainage', 'A floor drain carries more fixture units than the largest pipe of the table. Add a shaft.', ref('stack'));
  if (d.stacks.length) add('PASS', 'Drainage stacks', `${d.stacks.length} stack(s), ${drainLabel(Math.max(...d.stacks.map((q) => q.sizeIn)))} largest, vented through the roof.`, ref('stack'));
  const tall = d.stacks.filter((q) => q.loads.length > 10);
  if (tall.length) add('PASS', 'Relief vents', `Connect the vent stack to the soil stack at every tenth storey, counted from the top (${tall.map((q) => q.tag).join(', ')}).`, ref('relief'));
  // drains without fall room below the slab: branch longer than 12 m needs more than 0.24 m
  const long = Math.max(0, ...p.levels.flatMap((l) => pipes[l.id].filter((q) => q.service === 'drain').map((q) => Math.hypot(q.b.x - (p.shafts.find((t) => t.id === q.shaftId)?.x ?? q.b.x), q.b.y - (p.shafts.find((t) => t.id === q.shaftId)?.y ?? q.b.y)))));
  if (long > 10) add('WARN', 'Long floor drain', `A fixture is ${long.toFixed(0)} m from its shaft. The drain falls about ${((long * minSlope(4, set)) / 100).toFixed(2)} m. Add a shaft or check the ceiling height.`, ref('slope'));
  if (d.chambers.length) {
    const last = d.chambers[d.chambers.length - 1];
    const gap = last.next.invertEnd - s.sewerInvert;
    if (gap < 0) add('FAIL', 'Connection to the sewer', `The last pipe arrives ${(-gap).toFixed(2)} m below the sewer invert. Bring the sewer connection nearer, lower the fall, or pump.`, ref('drain'));
    else add('PASS', 'Connection to the sewer', `Arrives ${gap.toFixed(2)} m above the sewer invert of ${s.sewerInvert.toFixed(2)} m${gap > 0.6 ? '. Use a drop connection.' : '.'}`, ref('drain'));
    const slow = d.chambers.filter((c) => c.next.velocity < 0.6);
    if (slow.length) add('FAIL', 'Self cleansing velocity', `${slow.map((c) => c.tag).join(', ')}: below 0.6 m/s. Increase the fall.`, ref('slope'));
    const far = d.chambers.filter((c) => c.next.length > 30);
    if (far.length) add('WARN', 'Distance between chambers', `More than 30 m after ${far.map((c) => c.tag).join(', ')}. Add a chamber.`, ref('cleanout'));
    const deep = d.chambers.filter((c) => c.depth > 2.5);
    if (deep.length) add('WARN', 'Deep chambers', `${deep.map((c) => c.tag).join(', ')} deeper than 2.5 m. Check the structure and the access.`);
  }
  if (d.garage) add('PASS', 'Garage drainage', `${d.garage.drains} drain(s) through a sand trap and an oil interceptor of ${d.interceptor!.volumeM3.toFixed(1)} m3.`, ref('oil'));
  for (const q of d.sumps) add(q.dischargeVelocity < 0.6 ? 'WARN' : 'PASS', `${q.kind === 'garage' ? 'Garage sump' : 'Sewage sump'} ${q.tag}`, `${pumpText(q.pumps)}. Discharge ${drainLabel(q.dischargeIn)} at ${q.dischargeVelocity.toFixed(1)} m/s.`, ref('sump'));
  for (const l of [plant.ground, plant.roof]) {
    if (!l) continue;
    const t = l.tank;
    const name = l.kind === 'ground' ? 'Tank and pump room' : 'Roof tank';
    for (const q of l.problems) add(q.startsWith('The ') && q.includes('does not fit') || q.startsWith('No free place') ? 'FAIL' : 'WARN', name, q);
    if (!l.problems.length && l.drawn) add('PASS', name, `${TANK_FAMILIES[t.material].name}, ${t.round ? `${t.round} round tanks` : `${t.length} x ${t.width} m`}, ${t.depth.toFixed(2)} m water depth, and ${l.blocks.map((b) => b.tag).join(', ') || 'no pumps'} fit in the drawn room with working space.`);
  }
  // placed gear
  const placed = p.levels.filter((l) => l.fixtures.length);
  if (placed.length && p.shafts.length === 0) add('FAIL', 'Shafts', 'Place at least one shaft on the plan. Pipes start there.');
  if (s.hot === 'local') {
    const no = placed.filter((l) => l.fixtures.some((f) => FIXTURES[f.type].ipc[0][1] > 0) && !l.fixtures.some((f) => f.type === 'heater'));
    if (no.length) add('WARN', 'Water heaters', `No heater is placed on ${no.map((l) => l.name).join(', ')}. Hot water pipes start at a heater: add one with the button under the plan, or choose central hot water.`);
  }
  const usesHot = s.hot !== 'none' && w.totalUnits > 0;
  if (usesHot) add('PASS', 'Hot water temperature', 'Fit thermostatic mixing valves at showers and public lavatories, 49 C and 43 C at most.', ref('hot'));
  return out;
}

const f = (v: number, n = 1): string => v.toFixed(n);

function calcOf(p: PlumbingProject, storeys: Storey[], w: WaterDesign, d: DrainageDesign): CalcSection[] {
  const s = p.settings;
  const ref = (k: Parameters<typeof clause>[2]): string => clause(p.code, s, k);
  const out: CalcSection[] = [];
  const sec = (title: string, rows: ([string, string, string] | null)[]): void => {
    const list = rows.filter((r): r is [string, string, string] => r !== null);
    if (list.length) out.push({ title, rows: list.map(([item, basis, value]) => ({ item, basis, value })) });
  };
  const counts = new Map<FixtureType, number>();
  for (const st of storeys) for (const [t, n] of Object.entries(countsOf(p.levels.find((l) => l.id === st.levelId)!)) as [FixtureType, number][]) counts.set(t, (counts.get(t) ?? 0) + n);
  sec('Design basis', [
    ['Code', 'Project data', codeBasis(p.code, s)],
    ['Storeys', 'Project data', `${storeys.filter((q) => !q.below).length} above ground, ${storeys.filter((q) => q.below).length} below`],
    ['Population', 'Sum of the levels', `${w.people} persons`],
    ['Water use', s.litresPerPerson === LITRES[p.occupancy] ? 'Program default, not a code value' : 'Entered by the designer', `${s.litresPerPerson} L per person a day`],
    ['Water pipe', 'Hazen-Williams', PIPE_NAMES[s.pipe]]
  ]);
  sec('Fixtures', [...counts].filter(([, n]) => n > 0).map(([t, n]) => [FIXTURES[t].label, 'Whole building', String(Math.round(n))]));
  const roofL = w.roof ? s.roofShare * w.dailyL : 0;
  sec('Storage tanks', [
    ['Daily use', `${w.people} persons x ${s.litresPerPerson} L${storeys.some((q) => q.use === 'garage') ? ' + 2 L/m2 garage washing' : ''}`, `${f(w.dailyL / 1000)} m3`],
    [`Ground tank ${w.ground.tag}`, `${s.storageDays} day(s)${w.roof ? ' less the roof tank' : ''}${s.fireReserveM3 ? ` + ${s.fireReserveM3} m3 fire reserve` : ''}`, `${f(w.ground.volumeM3)} m3: ${f(w.ground.length, 2)} x ${f(w.ground.width, 2)} x ${f(w.ground.depth, 2)} m water, ${w.ground.compartments} compartment(s)`],
    w.roof ? [`Roof tank ${w.roof.tag}`, `${f(100 * s.roofShare, 0)} % of ${f(w.dailyL / 1000)} m3 = ${f(roofL / 1000)} m3`, `${f(w.roof.volumeM3)} m3: ${f(w.roof.length, 2)} x ${f(w.roof.width, 2)} x ${f(w.roof.depth, 2)} m water, ${w.roof.compartments} compartment(s)`] : null,
    ['Overflow / drain, ground tank', ref('tank'), `${drainLabel(w.ground.overflowIn)} / ${drainLabel(w.ground.drainIn)}`],
    w.roof ? ['Overflow / drain, roof tank', ref('tank'), `${drainLabel(w.roof.overflowIn)} / ${drainLabel(w.roof.drainIn)}`] : null,
    w.transfer ? ['Transfer pumps', `Roof tank filled in ${s.fillHours} h, riser ${w.transferMain!.label}`, pumpText(w.transfer)] : null
  ]);
  sec('Water demand', [
    ['Supply fixture units', ref('wsfu'), f(w.totalUnits)],
    ['Peak flow, whole building', ref('demand'), `${f(w.peakFlow, 2)} L/s`]
  ]);
  for (const z of w.zones) {
    const st = Math.max(...z.pressures.map((q) => q.staticBar));
    const rs = Math.min(...z.pressures.map((q) => q.residualBar));
    sec(`Pressure zone ${z.tag}: ${z.kind === 'gravity' ? 'gravity from the roof tank' : z.kind === 'roof-booster' ? 'roof booster' : 'booster from the ground tank'}`, [
      ['Storeys', '', range({ storeys }, z.storeys)],
      ['Demand', `${f(z.units)} fixture units`, `${f(z.flow, 2)} L/s, main ${z.main.label} at ${f(z.main.velocity)} m/s`],
      ['Highest static pressure', `Limit ${s.maxStaticBar} bar, ${ref('pressure')}`, `${f(st, 2)} bar`],
      ['Lowest flow pressure', ref('flowPressure'), `${f(rs, 2)} bar`],
      z.pumps ? ['Booster set', 'Flow = zone demand, head = static + losses + flow pressure', pumpText(z.pumps)] : null,
      z.pumps ? ['Pressure vessel', '15 starts an hour, 0.5 bar band', `${z.pumps.vesselL} L`] : null,
      z.heater ? ['Water heater', 'ASHRAE Handbook, HVAC Applications', `${z.heater.storageL} L, ${f(z.heater.powerKw, 0)} kW, ${f(z.heater.recoveryLph, 0)} L/h`] : null,
      z.heater ? ['Hot water return', '10 W/m heat loss, 5 K drop', `${z.heater.returnLabel}, ${pumpText(z.heater.pump)}`] : null
    ]);
  }
  sec('Local water heaters', w.localHeaters.map((h) => [h.type, `${s.coldTemp} to ${s.hotTemp} C`, `${h.qty} x ${h.litres} L, ${h.kw} kW`]));
  sec('Drainage stacks', d.stacks.map((q) => [`${q.tag} (${q.kind})`, `${f(q.units)} drainage units, ${ref('stack')}, vent ${ref('vent')}`, `${drainLabel(q.sizeIn)}, vent ${drainLabel(q.ventIn)}, building drain ${drainLabel(q.baseIn)}`]));
  if (d.storm) sec('Rain water', [
    ['Flow', `${f(d.storm.areaM2, 0)} m2 x ${s.rainfall} mm/h`, `${f(d.storm.flow, 2)} L/s`],
    ['Leaders', `${ref('storm')}, one third full`, `${d.storm.leaders} x ${drainLabel(d.storm.leaderIn)}`],
    ['Collector', `Running full at ${f(Math.max(1, s.sewerSlope))} %`, drainLabel(d.storm.horizontalIn)]
  ]);
  if (d.garage && d.interceptor) sec('Garage drainage', [
    ['Design flow', `${s.garageFlow} L/s washing (designer)${s.rampArea ? ` + ${s.rampArea} m2 ramp rain` : ''}`, `${f(d.garage.flow, 2)} L/s`],
    ['Drains', `One for ${s.garageDrainArea} m2 (designer)`, String(d.garage.drains)],
    ['Oil interceptor', `${ref('oil')}, at least 1 min of flow`, `${f(d.interceptor.volumeM3)} m3: ${f(d.interceptor.length)} x ${f(d.interceptor.width)} x ${f(d.interceptor.depth)} m`]
  ]);
  for (const q of d.sumps) sec(`${q.kind === 'garage' ? 'Garage sump pit' : 'Sewage sump pit'} ${q.tag}`, [
    ['Inflow', q.kind === 'garage' ? 'Garage design flow' : 'Demand of the fixtures below the ground floor', `${f(q.inflow, 2)} L/s`],
    ['Pumps', `${ref('sump')}, 125 % of the inflow`, pumpText(q.pumps)],
    ['Effective volume', '10 starts an hour, at least 3 min of inflow', `${f(q.effectiveL, 0)} L`],
    ['Pit', 'Inlet depth + 0.15 + effective + 0.40 m', `${f(q.length)} x ${f(q.width)} x ${f(q.depth, 2)} m`],
    ['Discharge', '0.6 to 2.4 m/s', `${drainLabel(q.dischargeIn)}, ${f(q.dischargeVelocity)} m/s`]
  ]);
  sec('Inspection chambers', d.chambers.map((c) => [c.tag, `${f(c.units, 0)} units, ${ref('drain')}`, `Cover ${f(c.ground, 2)}, invert ${f(c.invert, 2)}, depth ${f(c.depth, 2)} m, ${c.size}; ${drainLabel(c.next.sizeIn)} at ${f(c.next.slope)} %, ${f(c.next.length)} m`]));
  return out;
}
