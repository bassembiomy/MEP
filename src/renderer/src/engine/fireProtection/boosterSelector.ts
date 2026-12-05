/**
 * Series booster pump sets (NFPA 20-2019 series fire pump units §4.14; NFPA 14-2019 §7.9), one per pressure zone above
 * the first: duty + standby electric booster pumps, zone jockey pump, pressure settings, suction and hookup checks.
 * Spec: docs/superpowers/specs/2026-12-05-fire-system-riser-and-pressure-zones-design.md (addendum).
 */
import { BoosterSetSelection, BoosterZoneInput, DesignCheck, FireDesignInput, FirePumpSelection, JockeyPumpSelection, PumpSetSelection } from './fpTypes';
import { velocityFps } from './hydraulics';
import { KW_PER_HP, PSI_TO_FT, electricControllerSpec, jockeyControllerSpec, pumpPerformance, smallestAtLeast } from './pumpSelector';
import { JOCKEY_FLOWS_GPM, MAX_SUCTION_VELOCITY_FPS, MIN_RATIO_AT_150, NEMA_MOTOR_HP, SHUTOFF_MAX_RATIO, circulationReliefSizeIn, pumpDataFor, pumpSpeedRpm, selectRatedCapacity } from './standards/nfpa20';
import { internalDiameterIn, nextLargerSize } from './standards/pipeData';

const f1 = (v: number): string => v.toFixed(1);
const ceil5 = (v: number): number => Math.ceil(v / 5 - 1e-9) * 5;

function selectBooster(input: FireDesignInput, pumps: PumpSetSelection, z: BoosterZoneInput): BoosterSetSelection {
  const i = z.zoneIndex;
  const rated = z.ratedFlowGpm;
  const ratedNet = z.ratedNetPressurePsi;
  const baseRow = pumpDataFor(selectRatedCapacity(rated));
  // Suction never 3½" (not stocked); velocity ≤ 15 fps at 150 % flow (NFPA 20-2019 §4.14.3.1)
  let suctionIn = baseRow.suctionIn === 3.5 ? 4 : baseRow.suctionIn;
  while (velocityFps(1.5 * rated, internalDiameterIn(suctionIn, 'sch40')) > MAX_SUCTION_VELOCITY_FPS && suctionIn < 16) {
    suctionIn = nextLargerSize(suctionIn);
    if (suctionIn === 3.5) suctionIn = 4;
  }
  const row = { ...baseRow, suctionIn };
  const perf = pumpPerformance(rated, ratedNet);
  const driverHp = smallestAtLeast(NEMA_MOTOR_HP, perf.maxBhp, `BP-${i} motor`);
  const pumpType = rated <= 300 ? 'end-suction' : 'horizontal-split-case';
  const mk = (suffix: 'A' | 'B'): FirePumpSelection => ({
    tag: `BP-${i}${suffix}`,
    driver: 'electric',
    role: suffix === 'A' ? 'duty' : 'standby',
    pumpType,
    ratedFlowGpm: rated,
    ratedNetPressurePsi: ratedNet,
    ratedHeadFt: ratedNet * PSI_TO_FT,
    speedRpm: pumpSpeedRpm(rated, input.electricalSupply.hz),
    churnPressurePsi: perf.churn,
    pressureAt150Psi: perf.p150,
    curve: perf.curve,
    maxBhp: perf.maxBhp,
    driverHp,
    driverKw: driverHp * KW_PER_HP,
    sizes: row,
    circulationReliefIn: circulationReliefSizeIn(rated),
    controller: electricControllerSpec(`BPC-${i}${suffix}`, driverHp, input)
  });
  const bpA = mk('A');
  const bpB = mk('B');

  // Pressure settings: same minimum static as the main set's setpoints
  const minStatic = Math.max(0, pumps.setpoints.jockeyStopPsi - Math.round(pumps.mainPumps[0].churnPressurePsi));
  const stop = Math.round(z.churnBelowPsi + perf.churn + minStatic);
  const start = stop - 10;
  const jockeyFlow = smallestAtLeast(JOCKEY_FLOWS_GPM, Math.max(1, 0.01 * rated), 'booster jockey pump flow');
  const jockeyNet = ceil5(stop - (z.churnBelowPsi + minStatic) + 10);
  const jockeyHp = smallestAtLeast(NEMA_MOTOR_HP, (jockeyFlow * jockeyNet * PSI_TO_FT) / (3960 * 0.4), 'booster jockey motor');
  const jockey: JockeyPumpSelection = {
    tag: `JP-Z${i}`,
    ratedFlowGpm: jockeyFlow,
    ratedNetPressurePsi: jockeyNet,
    motorHp: jockeyHp,
    pipeSizeIn: jockeyFlow <= 10 ? 1 : jockeyFlow <= 25 ? 1.5 : 2,
    controller: jockeyControllerSpec(`JPC-Z${i}`, jockeyHp)
  };
  const setpoints = {
    jockeyStopPsi: stop,
    jockeyStartPsi: start,
    dutyStartPsi: start - 5,
    standbyStartPsi: start - 15,
    minRunTimerElectricMin: 10,
    minRunTimerDieselMin: 30
  };

  // Suction and static pressures
  const suctionAtRated = pumps.suctionPressureAtRatedPsi + z.netBelowPsi;
  const suctionAt150 = pumps.suctionPressureMinPsi + 0.7 * z.netBelowPsi;
  const maxSuctionStatic = pumps.maxStaticSuctionPsi + z.churnBelowPsi;
  const maxDischargeStatic = maxSuctionStatic + perf.churn;
  const dischargeIn = row.dischargeIn;
  const tags = `${bpA.tag} / ${bpB.tag}`;
  const hasDiesel = pumps.mainPumps.some((p) => p.driver === 'diesel');

  const checks: DesignCheck[] = [
    {
      id: 'booster-sets',
      title: `Booster set ${tags} for ${z.zoneName}`,
      reference: 'NFPA 20-2019 §4.14 (series fire pump units); NFPA 14-2019 §7.9',
      status: 'pass',
      detail: `${bpA.tag} duty and ${bpB.tag} standby, electric, ${rated} gpm @ ${ratedNet} psi net, ${driverHp} HP each (churn ${f1(perf.churn)} psi = ${f1((perf.churn / ratedNet) * 100)} % of rated, ${f1(perf.p150)} psi at 150 % flow = ${f1((perf.p150 / ratedNet) * 100)} %; limits ${SHUTOFF_MAX_RATIO * 100} % / ${MIN_RATIO_AT_150 * 100} %); ${jockey.tag} jockey ${jockeyFlow} gpm @ ${jockeyNet} psi serves ${z.levelNames.join(', ') || z.zoneName}`
    },
    {
      id: 'booster-suction',
      title: `Booster ${tags} suction pressure at 150 % flow`,
      reference: 'NFPA 20-2019 §4.14.3.1 (suction pressure ≥ 0 psi at 150 % of rated flow for series units)',
      status: suctionAt150 >= 0 ? 'pass' : 'fail',
      detail: `Suction at rated flow ${f1(suctionAtRated)} psi (main suction + Σ net below ${f1(z.netBelowPsi)} psi); at 150 % flow ${f1(pumps.suctionPressureMinPsi)} + 0.7 × ${f1(z.netBelowPsi)} = ${f1(suctionAt150)} psi (min 0 psi); ${suctionIn}" suction, ${f1(velocityFps(1.5 * rated, internalDiameterIn(suctionIn, 'sch40')))} fps at 150 % flow (limit ${MAX_SUCTION_VELOCITY_FPS} fps)`
    },
    {
      id: 'booster-bypass',
      title: `Bypass around ${tags}`,
      reference: 'NFPA 20-2019 §4.14.4 (bypass with check valve and isolation valves for series units)',
      status: 'pass',
      detail: `${dischargeIn}" bypass BYP-Z${i} from the lower zone header to the zone ${i} header with a check valve and two OS&Y gate valves, so the lower zone pressure still feeds ${z.zoneName} (including from the FDC) with the booster off`
    },
    {
      id: 'booster-sequence',
      title: `Sequential start of ${tags}`,
      reference: 'NFPA 20-2019 §10.5.2.5 / §4.14 (sequential starting of series pump units)',
      status: 'pass',
      detail: `${bpA.controller.tag} starts at ${setpoints.dutyStartPsi} psi and ${bpB.controller.tag} at ${setpoints.standbyStartPsi} psi (jockey ${setpoints.jockeyStartPsi} / ${stop} psi), each only once the pump feeding its suction is running`
    },
    {
      id: 'booster-test',
      title: `Flow test loop for ${tags}`,
      reference: 'NFPA 20-2019 §4.20 (flow test and flowmeter); NFPA 20-2019 §4.14 (series units)',
      status: 'pass',
      detail: `Zone test line TST-Z${i} with flow meter from the zone ${i} header back to the tank, to test the series set at 100 % and 150 % flow`
    },
    {
      id: 'booster-pressure-rating',
      title: `Booster zone ${i} maximum pressure`,
      reference: 'NFPA 20-2019 §4.4 (maximum total discharge head); NFPA 14-2019 §7.2.3',
      status: maxDischargeStatic > input.systemComponentRatingPsi ? 'warn' : 'pass',
      detail: `Max suction static ${f1(maxSuctionStatic)} + churn ${f1(perf.churn)} = ${f1(maxDischargeStatic)} psi vs component rating ${input.systemComponentRatingPsi} psi`
    },
    {
      id: 'booster-power',
      title: `Power supply of ${tags}`,
      reference: 'NFPA 20-2019 Ch. 9 (electric drive, reliable power source) / §9.6 (alternate source)',
      status: hasDiesel ? 'warn' : 'pass',
      detail: hasDiesel
        ? `The main set relies on a diesel driver; the electric booster motors (${driverHp} HP each) need a reliable alternate source or generator (NFPA 20 Ch. 9)`
        : `Electric main set: the booster motors share the pump-room power supply (${input.electricalSupply.voltage} V / ${input.electricalSupply.hz} Hz) with its normal and alternate source`
    }
  ];

  return {
    zoneIndex: i,
    zoneName: z.zoneName,
    pumps: [bpA, bpB],
    jockey,
    setpoints,
    suctionPressureAtRatedPsi: suctionAtRated,
    suctionPressureAt150Psi: suctionAt150,
    maxSuctionStaticPsi: maxSuctionStatic,
    maxDischargeStaticPsi: maxDischargeStatic,
    bypassSizeIn: dischargeIn,
    zoneMainSizeIn: dischargeIn,
    checks
  };
}

/** One booster set per `input.boosterZones` entry ([] when none). */
export function selectBoosterSets(input: FireDesignInput, pumps: PumpSetSelection): BoosterSetSelection[] {
  return (input.boosterZones ?? []).map((z) => selectBooster(input, pumps, z));
}
