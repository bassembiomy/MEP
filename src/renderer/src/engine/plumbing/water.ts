/**
 * Domestic water: demand, storage, pressure zones, risers, pumps and hot water.
 * Zones keep every outlet under the static limit without pressure reducing valves: the top storeys on a roof booster,
 * the middle ones by gravity from the roof tank, the rest on booster sets from the ground tank.
 */
import { FIXTURES, HOT_FACTORS, HOT_GPH, overflowIn, tankDrainIn } from './codes';
import { plantPoint } from './drainage';
import { choiceOf, maxDepth, plantLevel, tankSizes } from './plantRoom';
import { type Loads, countsOf, floorLoss, levelLoads, shaftsOf } from './floors';
import { BAR_PER_M, GPM, flowOf, pickWater, pumpSet } from './pipes';
import type { FixtureType, FloorPipe, HeaterPlant, PipePick, PlantKind, PlumbingProject, Point, PressureZone, PumpSet, Riser, RiserSegment, Storey, StoreyPressure, Tank, WaterDesign } from './plTypes';

const OUTLET = 1; // m above the floor
/** Valves, meter and strainer between the source and the riser, bar. */
const FIXED_LOSS = 0.1;

const up = (v: number, step: number): number => Math.ceil(v / step - 1e-9) * step;

export function makeTank(p: PlumbingProject, k: PlantKind, tag: string, volumeM3: number, depth: number, fillLs: number, fit?: Tank | null): Tank {
  const c = choiceOf(p, k);
  // the size that fits the room, found by the layout of the room
  const size = fit && fit.volumeM3 === volumeM3 ? fit : tankSizes(c.material, volumeM3, depth, maxDepth(p, k, c.material, c.buried), c.depth)[0];
  return {
    ...size, tag, volumeM3,
    overflowIn: overflowIn(fillLs / GPM), drainIn: tankDrainIn((volumeM3 * 264.172) / (volumeM3 > 10 ? 2 : 1))
  };
}

const dist = (a: Point | null, b: Point | null): number => (a && b ? Math.abs(a.x - b.x) + Math.abs(a.y - b.y) : 15);

export function designWater(p: PlumbingProject, storeys: Storey[], pipes: Record<string, FloorPipe[]>, fit?: { ground: Tank | null; roof: Tank | null }): WaterDesign {
  const s = p.settings;
  const g = BAR_PER_M;
  const shafts = shaftsOf(p);
  const levelOf = new Map(p.levels.map((l) => [l.id, l]));
  const loads = new Map(p.levels.map((l) => [l.id, levelLoads(p, l)]));
  const at = (st: Storey, shaftId: string): Loads => loads.get(st.levelId)!.get(shaftId)!;
  const unitsAt = (st: Storey): number => shafts.reduce((a, q) => a + at(st, q.id).total, 0);
  const wet = storeys.filter((st) => unitsAt(st) > 0);
  const valve = (list: Storey[]): boolean => {
    let v = 0;
    let t = 0;
    for (const st of list) for (const q of shafts) {
      v += at(st, q.id).valveUnits;
      t += at(st, q.id).total;
    }
    return v > t / 2;
  };
  /** Pressure needed at outlet height behind the floor pipes. */
  const need = (st: Storey): number => Math.max(...shafts.flatMap((q) => [...at(st, q.id).types].filter((t) => FIXTURES[t].psi > 0).map((t) => FIXTURES[t].psi * 0.0689476 + (FIXTURES[t].outletM - OUTLET) * g)), 0.55);

  // ── storage ──
  const people = storeys.reduce((a, st) => a + levelOf.get(st.levelId)!.people, 0);
  const garage = storeys.filter((st) => st.use === 'garage').reduce((a, st) => a + levelOf.get(st.levelId)!.areaM2, 0);
  const dailyL = people * s.litresPerPerson + 2 * garage;
  const roofL = s.supply === 'roof-tank' ? s.roofShare * dailyL : 0;
  const fill = roofL / (s.fillHours * 3600);
  const roofStorey = storeys[storeys.length - 1];
  const roofFloor = roofStorey ? (roofStorey.use === 'roof' ? roofStorey.z : roofStorey.z + roofStorey.ftf) + s.roofTankStand : 0;
  const plantId = plantLevel(p, 'ground').id;
  const groundFloor = choiceOf(p, 'ground').levelId ? storeys.find((st) => st.levelId === plantId)?.z ?? 0 : Math.min(0, storeys[0]?.z ?? 0);
  const ground = makeTank(p, 'ground', 'GWT-1', Math.max(1, up((s.storageDays * dailyL - roofL) / 1000 + s.fireReserveM3, 0.5)), 2, Math.max(fill, 1), fit?.ground);
  const roof = roofL > 0 ? makeTank(p, 'roof', 'RWT-1', Math.max(1, up(roofL / 1000, 0.5)), 1.5, fill, fit?.roof) : null;
  let transfer: PumpSet | null = null;
  let transferMain: PipePick | null = null;
  if (roof) {
    const q = Math.max(fill, 0.5);
    transferMain = pickWater(q, s.pipe, s.coldVelocity, 1);
    const lift = roofFloor + roof.depth + 0.5 - groundFloor;
    transfer = pumpSet('TP-1', 'Transfer to the roof tank', q, lift + 1.3 * ((transferMain.lossPaPerM * (lift + 20)) / 9806.65) + 2, { duty: 1 });
  }

  // ── zones ──
  type Draft = { kind: PressureZone['kind']; list: Storey[] };
  const bands = (list: Storey[], allow: number): Draft[] => {
    const ok = (b: Storey[]): boolean => Math.max(...b.map((st) => need(st) + (st.z - b[0].z) * g)) + allow <= s.maxStaticBar;
    for (let n = 1; n <= list.length; n++) {
      const size = Math.ceil(list.length / n);
      const cut = Array.from({ length: n }, (_, i) => list.slice(i * size, (i + 1) * size)).filter((b) => b.length);
      if (cut.every(ok) || n === list.length) return cut.map((b) => ({ kind: 'booster', list: b }));
    }
    return [];
  };
  const draft = (allow: number): Draft[] => {
    if (!roof) return bands(wet, allow);
    const out: Draft[] = [];
    const head = (st: Storey): number => (roofFloor - st.z - OUTLET) * g;
    const low = wet.filter((st) => head(st) + roof.depth * g > s.maxStaticBar);
    const rest = wet.filter((st) => !low.includes(st));
    // from the top down: everything above the highest storey that gravity can serve
    let split = rest.length;
    while (split > 0 && head(rest[split - 1]) - allow < need(rest[split - 1])) split--;
    const short = rest.slice(0, split).findIndex((st) => head(st) - allow < need(st));
    if (short >= 0) split = short;
    if (low.length) out.push(...bands(low, allow));
    if (split > 0) out.push({ kind: 'gravity', list: rest.slice(0, split) });
    if (split < rest.length) out.push({ kind: 'roof-booster', list: rest.slice(split) });
    return out;
  };

  const build = (z: Draft, no: number): { zone: PressureZone; ok: boolean } => {
    const list = z.list;
    const fromTop = z.kind !== 'booster';
    const sourceZ = fromTop ? roofFloor : groundFloor;
    const source = plantPoint(p, fromTop ? 'roofTank' : 'groundTank');
    const units = list.reduce((a, st) => a + unitsAt(st), 0);
    const flow = flowOf(units, valve(list));
    const main = pickWater(flow, s.pipe, s.coldVelocity, 0.75);
    const loss = new Map<number, number>();
    const risers: Riser[] = [];
    for (const shaft of shafts) {
      const mine = list.filter((st) => at(st, shaft.id).total > 0);
      if (mine.length === 0) continue;
      const order = fromTop ? [...mine].reverse() : mine;
      const header = FIXED_LOSS + (1.3 * main.lossPaPerM * dist(source, p.shafts.length ? shaft : null)) / 1e5;
      for (const service of ['cold', 'hot'] as const) {
        if (service === 'hot' && s.hot !== 'central') continue;
        const segments: RiserSegment[] = [];
        let zAt = sourceZ;
        let sum = header;
        order.forEach((st, i) => {
          const beyond = order.slice(i);
          const u = beyond.reduce((a, q) => a + (service === 'hot' ? at(q, shaft.id).hot : s.hot === 'central' ? at(q, shaft.id).cold : at(q, shaft.id).total), 0);
          if (u <= 0) return;
          const q = flowOf(u, service === 'cold' && valve(beyond));
          const pick = pickWater(q, s.pipe, service === 'hot' ? s.hotVelocity : s.coldVelocity, 0.75);
          const to = st.z + OUTLET;
          const length = Math.abs(to - zAt);
          sum += (1.3 * pick.lossPaPerM * length) / 1e5;
          segments.push({ ...pick, from: zAt, to, length, units: u, flow: q, storey: st.index });
          if (service === 'cold') loss.set(st.index, Math.max(loss.get(st.index) ?? 0, sum + floorLoss(pipes[st.levelId] ?? [], shaft.id)));
          zAt = to;
        });
        if (segments.length) risers.push({ service, shaftTag: shaft.tag, segments });
      }
    }
    const hotLoss = s.hot === 'central' ? 0.1 : 0;
    const lossAt = (st: Storey): number => (loss.get(st.index) ?? FIXED_LOSS) + hotLoss;
    const lift = (st: Storey): number => (st.z + OUTLET - sourceZ) * g;
    // set pressure at the pump discharge that serves the worst storey
    const setBar = z.kind === 'gravity' ? 0 : Math.max(...list.map((st) => need(st) + lift(st) + lossAt(st)), 0.5);
    const pressures: StoreyPressure[] = list.map((st) => {
      const staticBar = setBar - lift(st) + (fromTop && roof && z.kind === 'gravity' ? roof.depth * g : 0);
      const residualBar = setBar - lift(st) - lossAt(st);
      return { storey: st.index, staticBar, residualBar, needBar: need(st), prv: staticBar > s.maxStaticBar + 1e-6 };
    });
    const ok = pressures.every((q) => !q.prv && q.residualBar >= q.needBar - 1e-6);
    const tag = `Z${no}`;
    const label = z.kind === 'roof-booster' ? 'Roof booster set' : 'Booster set';
    return {
      ok,
      zone: { tag, kind: z.kind, storeys: list.map((st) => st.index), units, flow, main, pumps: z.kind === 'gravity' ? null : pumpSet(`BP-${no}`, `${label}, zone ${tag}`, flow, setBar / g, { vessel: true }), heater: null, risers, pressures }
    };
  };
  let zones: PressureZone[] = [];
  for (let allow = 0.2; allow < 2.5; allow += 0.1) {
    const built = draft(allow).map((z, i) => build(z, i + 1));
    zones = built.map((q) => q.zone);
    if (built.every((q) => q.ok)) break;
  }

  // ── hot water ──
  const hourly = (list: Storey[]): number => {
    let gph = 0;
    for (const st of list) {
      const l = levelOf.get(st.levelId)!;
      for (const [t, n] of Object.entries(countsOf(l)) as [FixtureType, number][]) gph += (HOT_GPH[p.occupancy][t] ?? 0) * n;
    }
    return gph * 3.78541;
  };
  const [df, sf] = HOT_FACTORS[p.occupancy];
  const rise = Math.max(1, s.hotTemp - s.coldTemp);
  if (s.hot === 'central') {
    zones.forEach((z, i) => {
      const rec = hourly(z.storeys.map((k) => storeys[k])) * df;
      if (rec <= 0) return;
      const runs = z.risers.filter((r) => r.service === 'hot');
      const length = runs.reduce((a, r) => a + r.segments.reduce((b, q) => b + q.length, 0), 0) + 15 * runs.length;
      // insulated flow and return lose about 10 W/m each; the return comes back 5 K cooler
      const qr = Math.max(0.05, (2 * length * 10) / (4186 * 5));
      const ret = pickWater(qr, s.pipe, 1, 0.75);
      const plant: HeaterPlant = {
        tag: `WH-${i + 1}`, storageL: up((rec * sf) / 0.7, 50), recoveryLph: rec, powerKw: up((rec * rise * 1.163) / 1000, 1),
        pump: pumpSet(`RP-${i + 1}`, `Hot water return, zone ${z.tag}`, qr, Math.max(2, (1.5 * ret.lossPaPerM * 2 * length) / 9806.65), { duty: 1 }), returnLabel: ret.label
      };
      z.heater = plant;
    });
  }
  const localHeaters: WaterDesign['localHeaters'] = [];
  if (s.hot === 'local') {
    let baths = 0;
    let sinks = 0;
    let basins = 0;
    let small = 0;
    for (const st of storeys) {
      const lv = levelOf.get(st.levelId)!;
      const c = countsOf(lv);
      const heaters = lv.fixtures.filter((f) => f.type === 'heater');
      if (heaters.length) {
        // placed heaters: the large size where a bath or shower is nearest to it
        const near = (f: Point): string => heaters.reduce((m, h) => (Math.hypot(h.x - f.x, h.y - f.y) < Math.hypot(m.x - f.x, m.y - f.y) ? h : m)).id;
        const big = new Set(lv.fixtures.filter((f) => f.type === 'shower' || f.type === 'bath').map(near));
        baths += big.size;
        small += heaters.length - big.size;
        continue;
      }
      const b = (c.shower ?? 0) + (c.bath ?? 0);
      baths += b;
      sinks += c.sink ?? 0;
      if (b === 0) basins += Math.ceil((c.lav ?? 0) / 4);
    }
    const kw = (litres: number, hours: number): number => up((litres * rise * 1.163) / 1000 / hours, 0.5);
    if (baths) localHeaters.push({ type: 'Bathroom (bath or shower)', litres: 80, kw: kw(80, 2), qty: baths });
    if (sinks) localHeaters.push({ type: 'Kitchen sink', litres: 30, kw: kw(30, 1), qty: sinks });
    if (small) localHeaters.push({ type: 'Sinks and lavatories, as placed on the plans', litres: 30, kw: kw(30, 1), qty: small });
    if (basins) localHeaters.push({ type: 'Lavatories, one for up to 4', litres: 30, kw: kw(30, 1), qty: basins });
  }
  const totalUnits = wet.reduce((a, st) => a + unitsAt(st), 0);
  return { people, dailyL, totalUnits, peakFlow: flowOf(totalUnits, valve(wet)), ground, roof, transfer, transferMain, zones, localHeaters };
}
