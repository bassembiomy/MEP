/**
 * Sub-project 4 — system riser, standpipes, floor control valves and the whole-system pressure check.
 * PRVs are used only when there is no other solution: single zone → pressure zones with series boosters → PRVs.
 * Spec: docs/superpowers/specs/2026-12-05-fire-system-riser-and-pressure-zones-design.md
 *
 * NFPA 14-2019 §7.2.1 / §7.2.3 / §7.9 / §7.11, NFPA 13-2019 §7.1 / §16.9 / §16.10 / §16.11 / §16.14, NFPA 20-2019 §4.26.
 */
import type { DesignCheck, FireDesignInput, FloorDemandCase } from '../fpTypes';
import { designFireProtectionSystem, systemDemandFor } from '../fireProtectionEngine';
import { pumpCenterlineAbsM } from '../standpipeDesigner';
import { sizeTag } from '../floor/floorPipingOverlay';
import { prvLossPsi } from '../floor/zoneAssembly';
import type { FloorSystemPiping, PipeNode } from '../floor/floorTypes';
import type { FireProject, Id, Level, ProjectFinishedHook } from '../project/fireProjectTypes';
import { treeToFireInput } from '../project/treeToFireInput';
import { routeFeedMain, standpipeOffsets } from '../routing/feedMain';
import {
  CHURN_RATIO,
  ELEMENT_STATIC_LIMIT_PSI,
  FLOOR_PRV_SET_PSI,
  MAX_ZONES,
  MAX_ZONE_HEIGHT_FT,
  SYSTEM_MAX_PSI,
  type FloorValveAssembly,
  type PressureZone,
  type StandpipeStack,
  type StrategyStep,
  type SystemRiser,
  type ZoneElement,
  type ZoneElementKind
} from './riserTypes';
import { SYSTEM_RISER_VERSION } from './riserTypes';

const FT = 3.28084;
const PSI_PER_FT = 0.433;
const EPS = 1e-9;
const ceil5 = (v: number): number => Math.ceil(v / 5 - 1e-9) * 5;
const f1 = (v: number): string => v.toFixed(1);

/** NFPA 13-2019 Table 16.10.4.2 test-and-drain size for a feed pipe, in. */
export function testAndDrainSizeIn(feedIn: number): number {
  return feedIn <= 2 ? 0.75 : feedIn < 4 ? 1.25 : 2;
}

/** `¾"`, `1¼"`, `2"`. */
export function fractionTag(inches: number): string {
  if (inches === 0.75) return '¾"';
  if (inches === 1.25) return '1¼"';
  return sizeTag(inches);
}

/** The floor-piping system and its floor-valve node behind a floor-demand case (level name + system name). */
export function floorSystemFor(p: FireProject, levelName: string, systemName: string): { owner: Level; sys: FloorSystemPiping; fv: PipeNode | undefined } | null {
  const level = p.levels.find((l) => l.name === levelName);
  if (!level) return null;
  const owner = (level.typicalOf !== null ? p.levels.find((o) => o.id === level.typicalOf) : null) ?? level;
  const fp = owner.generated.floorPiping;
  if (!fp) return null;
  for (const s of fp.systems) {
    const name = owner.systems.find((x) => x.id === s.systemId)?.name ?? s.systemId;
    if (name === systemName) return { owner, sys: s, fv: s.nodes.find((n) => n.kind === 'fcva') };
  }
  return null;
}

interface Cand {
  kind: ZoneElementKind;
  li: number;
  levelId: Id;
  levelName: string;
  tag: string;
  elevationM: number;
  /** Outlet size, in (hose / roof outlets). */
  sizeIn: number;
  fvCase?: FloorDemandCase;
}

interface ZoneEval {
  from: number;
  to: number;
  demandPsi: number;
  demandFlowGpm: number;
  netPsi: number;
  churnPsi: number;
  /** smax + Σ churn up to and including this zone. */
  dischargeStaticPsi: number;
  elements: { c: Cand; staticPsi: number }[];
  over: number;
  heightFt: number;
  passes: boolean;
}

interface Partition {
  zones: ZoneEval[];
  over: number;
  ok: boolean;
}

function zoneNames(n: number): string[] {
  if (n === 1) return ['Single zone'];
  if (n === 2) return ['Low zone', 'High zone'];
  if (n === 3) return ['Low zone', 'Mid zone', 'High zone'];
  return Array.from({ length: n }, (_, i) => `Zone ${i + 1}`);
}

/** The full input restricted to levels [from, to]: outside levels lose their hose connection and sprinklers (spec, "Pressure model"). */
function zoneInput(full: FireDesignInput, levels: Level[], from: number, to: number): FireDesignInput {
  const zone = levels.slice(from, to + 1);
  const ids = new Set(zone.map((l) => l.id));
  const names = new Set(zone.map((l) => l.name));
  const b = full.building!;
  return {
    ...full,
    building: {
      ...b,
      floors: b.floors.map((f) => (ids.has(f.id) ? f : { ...f, hoseConnection: false, sprinklered: false })),
      roofSlopeLessThan4in12: b.roofSlopeLessThan4in12 && zone.some((l) => l.isRoof)
    },
    floorDemand: full.floorDemand ? { ...full.floorDemand, cases: full.floorDemand.cases.filter((c) => names.has(c.levelName)) } : undefined
  };
}

export function generateSystemRiser(p: FireProject): SystemRiser {
  if (p.levels.length === 0) throw new Error('A system riser needs at least one level.');
  const levels = p.levels;
  const L = levels.length;
  // The riser derives the zones itself: never feed back the previous riser's zoning.
  const { boosterZones: _bz, mainZoneDemandPsi: _mz, ...input } = treeToFireInput(p);
  void _bz;
  void _mz;
  const result = designFireProtectionSystem(input);
  const rated = result.pumps.mainPumps[0].ratedFlowGpm;
  const s100 = result.pumps.suctionPressureAtRatedPsi;
  const smax = result.pumps.maxStaticSuctionPsi;
  const pumpCL = result.standpipe?.pumpCLElevationM ?? pumpCenterlineAbsM(result.input, rated);
  const liById = new Map(levels.map((l, i) => [l.id, i]));

  // ── every element that can see pressure, in level order ────────────────────────────────────────
  const cands: Cand[] = [];
  for (const r of result.standpipe?.risers ?? []) {
    for (const o of r.outlets) {
      const li = liById.get(o.floorId);
      if (li === undefined) continue;
      cands.push({
        kind: o.isRoofOutlet ? 'roof-outlet' : 'hose-outlet',
        li,
        levelId: o.floorId,
        levelName: levels[li].name,
        tag: r.tag,
        elevationM: o.elevationM,
        sizeIn: o.sizeIn
      });
    }
  }
  for (const c of input.floorDemand?.cases ?? []) {
    const li = levels.findIndex((l) => l.name === c.levelName);
    if (li < 0) continue;
    cands.push({ kind: 'floor-valve', li, levelId: levels[li].id, levelName: c.levelName, tag: c.systemName, elevationM: c.fvElevationM, sizeIn: 0, fvCase: c });
  }
  const kindRank: Record<ZoneElementKind, number> = { 'hose-outlet': 0, 'roof-outlet': 1, 'floor-valve': 2 };
  cands.sort((a, b) => a.li - b.li || kindRank[a.kind] - kindRank[b.kind] || a.tag.localeCompare(b.tag));

  // ── zone demand, memoised by (first, last) level ──────────────────────────────────────────────
  const demandMemo = new Map<string, { psi: number; flow: number }>();
  const demandOf = (from: number, to: number): { psi: number; flow: number } => {
    const key = `${from}-${to}`;
    let d = demandMemo.get(key);
    if (!d) {
      const dm = systemDemandFor(zoneInput(input, levels, from, to)).demand;
      d = { psi: dm.pumpDemandPressurePsi, flow: dm.pumpDemandFlowGpm };
      demandMemo.set(key, d);
    }
    return d;
  };

  const evalZone = (from: number, to: number, k: number, sumNetPrev: number, sumChurnPrev: number): ZoneEval => {
    const d = demandOf(from, to);
    const netPsi = k === 1 ? Math.max(5, ceil5(d.psi - s100)) : Math.max(5, ceil5(d.psi - s100 - sumNetPrev));
    const churnPsi = CHURN_RATIO * netPsi;
    const dischargeStaticPsi = smax + sumChurnPrev + churnPsi;
    const elements = cands
      .filter((c) => c.li >= from && c.li <= to)
      .map((c) => ({ c, staticPsi: dischargeStaticPsi - PSI_PER_FT * (c.elevationM - pumpCL) * FT }));
    const over = elements.filter((e) => e.staticPsi > ELEMENT_STATIC_LIMIT_PSI + EPS).length;
    const els = elements.map((e) => e.c.elevationM);
    const heightFt = els.length >= 2 ? (Math.max(...els) - Math.min(...els)) * FT : 0;
    return { from, to, demandPsi: d.psi, demandFlowGpm: d.flow, netPsi, churnPsi, dischargeStaticPsi, elements, over, heightFt, passes: over === 0 && heightFt <= MAX_ZONE_HEIGHT_FT + EPS };
  };

  /** Greedy partition into n zones from the bottom; null when the levels run out before n zones exist. */
  const partition = (n: number): Partition | null => {
    const zones: ZoneEval[] = [];
    let start = 0;
    let sumNet = 0;
    let sumChurn = 0;
    for (let k = 1; k <= n; k++) {
      if (start >= L) return null;
      let ze: ZoneEval;
      if (k === n) {
        ze = evalZone(start, L - 1, k, sumNet, sumChurn);
      } else {
        // The tallest zone that passes. Passing is not monotone in the zone's size (a one-level zone flows the whole
        // standpipe demand from one outlet), so scan every end up to the 275 ft limit instead of stopping at a failure.
        ze = evalZone(start, start, k, sumNet, sumChurn);
        for (let end = start + 1; end < L; end++) {
          const next = evalZone(start, end, k, sumNet, sumChurn);
          if (next.heightFt > MAX_ZONE_HEIGHT_FT + EPS) break;
          if (next.passes) ze = next;
        }
      }
      zones.push(ze);
      sumNet += ze.netPsi;
      sumChurn += ze.churnPsi;
      start = ze.to + 1;
    }
    if (start < L) return null;
    return { zones, over: zones.reduce((a, z) => a + z.over, 0), ok: zones.every((z) => z.passes) };
  };

  // ── the three-step PRV avoidance ──────────────────────────────────────────────────────────────
  const worstOf = (part: Partition): { psi: number; where: string } => {
    let best = { psi: -Infinity, where: '' };
    for (const z of part.zones) for (const e of z.elements) if (e.staticPsi > best.psi) best = { psi: e.staticPsi, where: `${e.c.tag} at ${e.c.levelName}` };
    return best;
  };
  const overLevels = (part: Partition): string[] => [...new Set(part.zones.flatMap((z) => z.elements.filter((e) => e.staticPsi > ELEMENT_STATIC_LIMIT_PSI + EPS).map((e) => e.c.levelName)))];

  const single = partition(1)!;
  const steps: StrategyStep[] = [];
  let chosen: Partition = single;
  let strategy: SystemRiser['strategy'] = 'single-zone';
  const w1 = worstOf(single);
  if (single.ok) {
    steps.push({
      step: 1,
      title: 'Single zone at the governing demand',
      outcome: 'solved',
      detail: `FP-1 rated ${single.zones[0].netPsi} psi net: highest static ${f1(w1.psi)} psi (${w1.where}) does not exceed 175 psi (NFPA 14-2019 §7.2.3) and the height ${f1(single.zones[0].heightFt)} ft is within 275 ft (NFPA 14-2019 §7.9). No PRVs, no zones.`
    });
  } else {
    const reasons: string[] = [];
    if (single.over > 0) reasons.push(`${single.over} element(s) exceed 175 psi static (highest ${f1(w1.psi)} psi, ${w1.where}; NFPA 14-2019 §7.2.3)`);
    if (single.zones[0].heightFt > MAX_ZONE_HEIGHT_FT + EPS) reasons.push(`height ${f1(single.zones[0].heightFt)} ft exceeds 275 ft (NFPA 14-2019 §7.9)`);
    steps.push({
      step: 1,
      title: 'Single zone at the governing demand',
      outcome: 'not-enough',
      detail: `One zone with FP-1 at ${single.zones[0].netPsi} psi net is not enough: ${reasons.join('; ')}.`
    });
  }

  const tried: Partition[] = [single];
  if (single.ok) {
    steps.push({ step: 2, title: 'Pressure zones with series booster pumps', outcome: 'skipped', detail: 'Not needed: the single zone keeps every element within 175 psi static.' });
  } else {
    let solved: Partition | null = null;
    const notes: string[] = [];
    for (let n = 2; n <= MAX_ZONES && !solved; n++) {
      const part = partition(n);
      if (!part) continue;
      tried.push(part);
      if (part.ok) solved = part;
      else notes.push(`${n} zones: ${part.over} element(s) still above 175 psi${part.zones.some((z) => z.heightFt > MAX_ZONE_HEIGHT_FT + EPS) ? ' or a zone above 275 ft' : ''}`);
    }
    if (solved) {
      chosen = solved;
      strategy = 'zoned';
      const names = zoneNames(solved.zones.length);
      steps.push({
        step: 2,
        title: 'Pressure zones with series booster pumps',
        outcome: 'solved',
        detail: `${solved.zones.length} zones in series, every element at or below 175 psi static (NFPA 14-2019 §7.2.3, §7.9): ${solved.zones
          .map((z, i) => `${names[i]} ${i === 0 ? 'FP-1' : `BP-${i + 1}`} ${z.netPsi} psi net`)
          .join(', ')}. No PRVs.`
      });
    } else {
      steps.push({
        step: 2,
        title: 'Pressure zones with series booster pumps',
        outcome: 'not-enough',
        detail: `Up to ${MAX_ZONES} zones were tried (NFPA 14-2019 §7.9): ${notes.join('; ') || 'no partition possible'}. Elements above 175 psi static remain.`
      });
    }
  }

  if (strategy === 'zoned' || single.ok) {
    steps.push({ step: 3, title: 'Pressure-regulating valves (last resort)', outcome: 'skipped', detail: 'Not needed: pressures are solved without PRVs.' });
  } else {
    // fewest elements over 175 psi; ties to fewer zones (tried is in ascending zone count)
    chosen = tried.reduce((a, b) => (b.over < a.over ? b : a));
    strategy = 'prv';
    const lv = overLevels(chosen);
    steps.push({
      step: 3,
      title: 'Pressure-regulating valves (last resort)',
      outcome: 'solved',
      detail: `${chosen.zones.length} zone(s) leave the fewest elements above 175 psi (${chosen.over}). PRVs are fitted at: ${lv.join(', ')}. Outlet PRVs are set at 175 psi (NFPA 14-2019 §7.2.3); floor control valve PRVs at ${FLOOR_PRV_SET_PSI} psi with a ½" relief valve set at 175 psi and gauges (NFPA 13-2019 §16.11).`
    });
  }

  // ── build the zones ──────────────────────────────────────────────────────────────────────────
  const names = zoneNames(chosen.zones.length);
  const zoneOfLi = new Map<number, number>();
  const zones: PressureZone[] = chosen.zones.map((ze, zi) => {
    for (let li = ze.from; li <= ze.to; li++) zoneOfLi.set(li, zi + 1);
    const elements: ZoneElement[] = ze.elements.map(({ c, staticPsi }) => {
      let prv: ZoneElement['prv'] = null;
      if (staticPsi > ELEMENT_STATIC_LIMIT_PSI + EPS) {
        if (c.kind === 'floor-valve') {
          prv = {
            setPsi: FLOOR_PRV_SET_PSI,
            reason: `NFPA 13-2019 §16.11: static ${f1(staticPsi)} psi exceeds the 175 psi component rating; PRV set ${FLOOR_PRV_SET_PSI} psi with a ½" relief valve set at 175 psi downstream and gauges on both sides`
          };
        } else {
          const set = c.sizeIn < 2.5 ? 100 : 175;
          prv = { setPsi: set, reason: `NFPA 14-2019 §7.2.3: static ${f1(staticPsi)} psi exceeds 175 psi at the ${c.sizeIn < 2.5 ? '1½"' : '2½"'} outlet; PRV set ${set} psi` };
        }
      }
      return { kind: c.kind, levelId: c.levelId, levelName: c.levelName, tag: c.tag, elevationM: c.elevationM, staticPsi, limitPsi: ELEMENT_STATIC_LIMIT_PSI, prv };
    });
    return {
      index: zi + 1,
      name: names[zi],
      levelIds: levels.slice(ze.from, ze.to + 1).map((l) => l.id),
      bottomElevationM: levels[ze.from].elevationM,
      topElevationM: levels[ze.to].elevationM,
      demandPsiAtPump: ze.demandPsi,
      demandFlowGpm: ze.demandFlowGpm,
      pump: {
        tag: zi === 0 ? 'FP-1' : `BP-${zi + 1}`,
        zoneIndex: zi + 1,
        ratedFlowGpm: rated,
        ratedNetPressurePsi: ze.netPsi,
        churnPressurePsi: ze.churnPsi,
        inSeriesWith: zi === 0 ? null : zi === 1 ? 'FP-1' : `BP-${zi}`
      },
      maxStaticPsi: ze.dischargeStaticPsi,
      heightFt: ze.heightFt,
      elements,
      expressRiser: zi > 0
    };
  });

  // ── standpipes ────────────────────────────────────────────────────────────────────────────────
  const standpipes: StandpipeStack[] = (result.standpipe?.risers ?? []).map((r) => ({
    tag: r.tag,
    location: r.location,
    sizeIn: r.sizeIn,
    servesRoof: r.hasRoofOutlet,
    levelIds: [...new Set(r.outlets.map((o) => o.floorId))].sort((a, b) => (liById.get(a) ?? 0) - (liById.get(b) ?? 0)),
    offsets: []
  }));

  // ── floor control valve assemblies ────────────────────────────────────────────────────────────
  const fvElements = zones.flatMap((z) => z.elements.filter((e) => e.kind === 'floor-valve').map((e) => ({ z, e })));
  const floorValves: FloorValveAssembly[] = [];
  for (const { z, e } of fvElements) {
    const c = cands.find((x) => x.kind === 'floor-valve' && x.levelId === e.levelId && x.tag === e.tag && x.elevationM === e.elevationM)?.fvCase;
    const fs = floorSystemFor(p, e.levelName, e.tag);
    const feeds = fs?.fv ? fs.sys.segments.filter((s) => s.to === fs.fv!.id).map((s) => s.nominalIn) : [];
    const feedSizeIn = feeds.length > 0 ? Math.max(...feeds) : 2;
    const ks = fs ? fs.sys.nodes.filter((n) => n.kind === 'head' && n.k !== undefined).map((n) => n.k!) : [];
    // the floor demand already carries the control valve and the check valve; a PRV adds its own friction here
    const feedSeg = fs?.fv ? fs.sys.segments.filter((s) => s.to === fs.fv!.id).sort((a, b) => b.nominalIn - a.nominalIn)[0] : undefined;
    const prvLoss = e.prv && c ? prvLossPsi({ feedIn: feedSizeIn, schedule: feedSeg?.schedule ?? 'sch40', c: feedSeg?.c ?? 120, flowGpm: c.flowGpm }) : 0;
    floorValves.push({
      levelId: e.levelId,
      levelName: e.levelName,
      systemName: e.tag,
      elevationM: e.elevationM,
      zoneIndex: z.index,
      feedSizeIn,
      testAndDrainIn: testAndDrainSizeIn(feedSizeIn),
      testOrificeK: ks.length > 0 ? Math.min(...ks) : 5.6,
      staticPsi: e.staticPsi,
      demandPsi: (c?.pressureAtFvPsi ?? 0) + prvLoss,
      prv: e.prv ? { ...e.prv } : null
    });
  }

  // ── drain riser ───────────────────────────────────────────────────────────────────────────────
  const anyOutletPrv = zones.some((z) => z.elements.some((e) => e.kind !== 'floor-valve' && e.prv));
  const allTags = levels.flatMap((l) => resolveStairTags(p, l));
  let drainStair = allTags[0] ?? standpipes[0]?.tag ?? 'ST-1';
  for (const l of levels) {
    if (l.typicalOf !== null || !l.generated.floorPiping) continue;
    const st = l.stairAreas.find((s) => s.id === l.generated.floorPiping!.riser.stairId);
    if (st) {
      drainStair = st.tag;
      break;
    }
  }
  const drainRiser = { sizeIn: anyOutletPrv ? 3 : 2, stairTag: drainStair };

  const riser: SystemRiser = {
    version: SYSTEM_RISER_VERSION,
    strategy,
    steps,
    zones,
    standpipes,
    floorValves,
    drainRiser,
    mainDrainIn: 2,
    fdc: result.standpipe?.fdc ?? null,
    pumpCLElevationM: pumpCL,
    suction: { maxStaticPsi: smax, at100Psi: s100 },
    feedMain: null,
    checks: []
  };
  // sub-project 7: standpipe offsets and the routed feed main (null until the pump room is placed)
  riser.standpipes = standpipeOffsets(p, riser.standpipes);
  const feed = routeFeedMain(p, riser);
  riser.feedMain = feed.feedMain;
  riser.checks = [...systemChecks(riser, input), ...feed.checks];
  return riser;
}

function resolveStairTags(p: FireProject, l: Level): string[] {
  const owner = (l.typicalOf !== null ? p.levels.find((o) => o.id === l.typicalOf) : null) ?? l;
  return owner.stairAreas.map((s) => s.tag);
}

function systemChecks(r: SystemRiser, input: FireDesignInput): DesignCheck[] {
  const checks: DesignCheck[] = [];
  const all = r.zones.flatMap((z) => z.elements);
  const hose = all.filter((e) => e.kind !== 'floor-valve');
  const fvs = all.filter((e) => e.kind === 'floor-valve');
  const hosePrv = hose.filter((e) => e.prv);
  const fvPrv = fvs.filter((e) => e.prv);
  const maxHose = hose.length ? Math.max(...hose.map((e) => e.staticPsi)) : 0;
  const maxFv = fvs.length ? Math.max(...fvs.map((e) => e.staticPsi)) : 0;
  const solvedStep = r.steps.find((s) => s.outcome === 'solved')!;

  checks.push({
    id: 'sys-strategy',
    title: 'Pressure strategy (PRVs only when there is no other solution)',
    reference: 'NFPA 14-2019 §7.9 (zones), §7.2.3; NFPA 13-2019 §16.11',
    status: 'pass',
    detail: `Solved at step ${solvedStep.step} (${solvedStep.title}): ${solvedStep.detail}${
      solvedStep.step > 1 ? ` Step 1: ${r.steps[0].detail}` : ''
    }${solvedStep.step > 2 ? ` Step 2: ${r.steps[1].detail}` : ''}`
  });
  checks.push({
    id: 'sys-hose-static',
    title: 'Hose outlet static pressure',
    reference: 'NFPA 14-2019 §7.2.3 (PRV where 2½" outlet static exceeds 175 psi)',
    status: 'pass',
    detail:
      hosePrv.length === 0
        ? `${hose.length} outlet(s), highest static ${f1(maxHose)} psi, none above 175 psi: no pressure-regulating device required`
        : `${hosePrv.length} outlet(s) above 175 psi static carry a PRV: ${hosePrv.map((e) => `${e.tag} ${e.levelName} (${f1(e.staticPsi)} psi, set ${e.prv!.setPsi} psi)`).join('; ')}`
  });
  checks.push({
    id: 'sys-sprinkler-static',
    title: 'Floor control valve static pressure',
    reference: 'NFPA 13-2019 §7.1, §16.11 (components rated 175 psi; PRV with relief valve and gauges)',
    status: 'pass',
    detail:
      fvPrv.length === 0
        ? `${fvs.length} floor valve(s), highest static ${f1(maxFv)} psi, none above 175 psi: no floor PRV required`
        : `${fvPrv.length} floor valve(s) above 175 psi static carry a PRV set ${FLOOR_PRV_SET_PSI} psi with a ½" relief valve set at 175 psi and inlet and outlet gauges: ${fvPrv.map((e) => `${e.tag} ${e.levelName} (${f1(e.staticPsi)} psi)`).join('; ')}. PRV loss in the floor valve demand is taken as swing-check equivalent length; use the selected PRV's published loss`
  });
  const maxDischarge = Math.max(...r.zones.map((z) => z.maxStaticPsi));
  checks.push({
    id: 'sys-max-pressure',
    title: 'Maximum system pressure',
    reference: 'NFPA 14-2019 §7.2.1 (no part of the system above 350 psi)',
    status: maxDischarge > SYSTEM_MAX_PSI ? 'fail' : 'pass',
    detail: `Highest zone discharge static ${f1(maxDischarge)} psi (max static suction + churn of the pump chain) vs limit ${SYSTEM_MAX_PSI} psi`
  });
  checks.push({
    id: 'sys-component-rating',
    title: 'Component pressure rating of zone mains and express risers',
    reference: 'NFPA 13-2019 §7.1; NFPA 14-2019 §7.2.1 (components rated for the working pressure)',
    status: maxDischarge > input.systemComponentRatingPsi ? 'warn' : 'pass',
    detail:
      maxDischarge > input.systemComponentRatingPsi
        ? `Zone discharge static ${f1(maxDischarge)} psi exceeds the ${input.systemComponentRatingPsi} psi component rating: express risers, the pump room and the zone mains need 300 psi rated components`
        : `Highest zone discharge static ${f1(maxDischarge)} psi is within the ${input.systemComponentRatingPsi} psi component rating`
  });
  const tallest = Math.max(...r.zones.map((z) => z.heightFt));
  checks.push({
    id: 'sys-zone-height',
    title: 'Pressure zone height',
    reference: 'NFPA 14-2019 §7.9 (maximum 275 ft per zone)',
    status: tallest > MAX_ZONE_HEIGHT_FT + EPS ? 'warn' : 'pass',
    detail: `Tallest zone ${f1(tallest)} ft vs 275 ft${tallest > MAX_ZONE_HEIGHT_FT + EPS ? ': divide into more zones' : ''}`
  });
  let sumNet = 0;
  const short = r.zones.filter((z) => {
    sumNet += z.pump.ratedNetPressurePsi;
    return r.suction.at100Psi + sumNet < z.demandPsiAtPump - 1e-6;
  });
  checks.push({
    id: 'sys-zone-demand',
    title: 'Zone pump chains meet the zone demand',
    reference: 'NFPA 20-2019 §4.26 (rated flow at rated pressure); NFPA 14-2019 §7.9',
    status: short.length === 0 ? 'pass' : 'fail',
    detail:
      short.length === 0
        ? `Every zone chain delivers its demand at ${r.zones[0].pump.ratedFlowGpm} gpm: ${r.zones.map((z) => `${z.name} needs ${f1(z.demandPsiAtPump)} psi, ${z.pump.tag} rated ${z.pump.ratedNetPressurePsi} psi net`).join('; ')}`
        : `Pump chain too small for: ${short.map((z) => z.name).join(', ')}`
  });
  checks.push({
    id: 'sys-fcva',
    title: 'Floor control valve assemblies',
    reference: 'NFPA 13-2019 §16.9, §16.10 (Table 16.10.4.2), §16.14',
    status: 'pass',
    detail:
      r.floorValves.length === 0
        ? 'No floor sprinkler systems with generated piping: no floor control valve assemblies yet'
        : `${r.floorValves.length} floor control valve assembl${r.floorValves.length === 1 ? 'y' : 'ies'} (supervised valve, waterflow switch, test and drain ${[...new Set(r.floorValves.map((f) => fractionTag(f.testAndDrainIn)))].join(' / ')}, test orifice K ${[...new Set(r.floorValves.map((f) => f.testOrificeK))].join(' / ')})`
  });
  checks.push({
    id: 'sys-drain-riser',
    title: 'Drain riser and main drain',
    reference: 'NFPA 14-2019 §7.11 (3" drain riser where PRVs are fitted; 2" main drain)',
    status: 'pass',
    detail: `${r.drainRiser.sizeIn}" drain riser in stair ${r.drainRiser.stairTag}${r.drainRiser.sizeIn === 3 ? ' (outlet PRVs fitted)' : ' (serves the floor test and drain valves)'}, ${r.mainDrainIn}" main drain at the base of each riser`
  });
  if (r.zones.length > 1) {
    checks.push({
      id: 'sys-booster-space',
      title: 'Booster pump space',
      reference: 'NFPA 14-2019 §7.9; NFPA 20-2019 (series pump units)',
      status: 'pass',
      detail: `Series booster sets ${r.zones
        .slice(1)
        .map((z) => `BP-${z.index}A (duty) / BP-${z.index}B (standby)`)
        .join(', ')} with jockey pump, bypass, test loop and sensing lines in the pump room`
    });
  }
  return checks;
}

/** Project finished hook: writes the system riser (fresh). */
export const riserProjectFinishedHook: ProjectFinishedHook = (p) => {
  if (p.levels.length === 0) return;
  return { ...p, generated: { riser: generateSystemRiser(p), stale: false } };
};
