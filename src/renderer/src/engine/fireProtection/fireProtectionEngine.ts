/**
 * Fire protection engine orchestrator: demand -> pump set -> tank & sump -> pump room -> checks.
 */
import { DEFAULT_FIRE_INPUT, SIMPLE_FIRE_INPUT } from './defaults';
import { FireDesignInput, FireDesignResult, StandpipeSystemDesign, SystemDemand } from './fpTypes';
import { calculateSprinklerDemand, calculateSystemDemand, galToM3 } from './hydraulics';
import { designExtinguishers } from './extinguisherDesigner';
import { designPumpRoom, pumpCenterlineHeightM } from './pumpRoomDesigner';
import { analyzeStandpipeOutlets, derivedSprinklerRiser, designStandpipeHydraulics, pumpCenterlineAbsM, standpipeApplicable } from './standpipeDesigner';
import { selectRatedCapacity } from './standards/nfpa20';
import { STANDPIPE_DURATION_MIN, standpipeFlowGpm } from './standards/nfpa14';
import { selectPumpSet } from './pumpSelector';
import { selectBoosterSets } from './boosterSelector';
import { STANDARDS_REFERENCES } from './standards/codeReferences';
import { designTank, resolveGivenTank } from './tankDesigner';
import { layoutPumpRoomInOutline } from './pumpRoom/layoutInOutline';

export { DEFAULT_FIRE_INPUT, SIMPLE_FIRE_INPUT };

/**
 * The demand half of the design: standpipe hydraulics (when applicable), the derived sprinkler riser and
 * calculateSystemDemand. `standpipe` is the hydraulics before outlet analysis.
 */
export function systemDemandFor(inputIn: FireDesignInput): { input: FireDesignInput; demand: SystemDemand; standpipe: StandpipeSystemDesign | null } {
  let input = inputIn;
  let spHyd: StandpipeSystemDesign | null = null;
  let demand: SystemDemand;
  if (standpipeApplicable(inputIn)) {
    const locations = inputIn.standpipeDesign!.locations;
    const q = standpipeFlowGpm(inputIn.standpipeClass, locations.length, inputIn.buildingSprinklered);
    const sprFlow = calculateSprinklerDemand(inputIn).sprinklerFlowGpm;
    const rated0 = selectRatedCapacity(Math.max(sprFlow + inputIn.insideHoseGpm, q));
    const pumpCLAbs = pumpCenterlineAbsM(inputIn, rated0);
    input = { ...inputIn, riser: derivedSprinklerRiser(inputIn, pumpCLAbs), standpipeCount: locations.length };
    spHyd = designStandpipeHydraulics(input, pumpCLAbs);
    demand = calculateSystemDemand(input, {
      standpipe: {
        applicable: true,
        flowGpm: spHyd.demandFlowGpm,
        residualPressurePsi: spHyd.topOutletResidualPsi,
        pressureAtPumpDischargePsi: spHyd.pressureAtPumpDischargePsi,
        durationMin: STANDPIPE_DURATION_MIN
      }
    });
  } else {
    demand = calculateSystemDemand(input);
  }
  return { input, demand, standpipe: spHyd };
}

/** Run the complete fire-protection design (NFPA 13/14/20/22) for an input. */
export function designFireProtectionSystem(inputIn: FireDesignInput): FireDesignResult {
  const { input: input0, demand, standpipe: spHyd } = systemDemandFor(inputIn);
  let input = input0;
  // Drawn tank space: resolve material and effective depth (NFPA 22-2018 §4.1) before the pump suction is evaluated.
  const tankPlan = resolveGivenTank(input, galToM3(Math.ceil(demand.requiredStorageGal)));
  if (tankPlan) {
    input = { ...input, tankMaterial: tankPlan.material, tankEffectiveDepthM: tankPlan.effectiveDepthM };
  }
  // Tank floor relative to the pump-room floor → relative to the pump centre-line (NFPA 20-2019 §4.14.1 / §7.1).
  if (input.tankFloorAbovePumpRoomFloorM !== undefined) {
    const cl = pumpCenterlineHeightM(selectRatedCapacity(demand.pumpDemandFlowGpm));
    input = { ...input, tankFloorToPumpCLm: input.tankFloorAbovePumpRoomFloorM - cl };
  }
  const pumps = selectPumpSet(input, demand);
  const tank = designTank(input, demand, pumps);
  const boosters = input.boosterZones?.length ? selectBoosterSets(input, pumps) : [];
  const room = input.pumpRoomOutline ? layoutPumpRoomInOutline(input, pumps, tank, boosters) : designPumpRoom(input, pumps, tank, boosters);
  const standpipe = spHyd ? analyzeStandpipeOutlets(spHyd, input, pumps) : null;
  const extinguishers = designExtinguishers(input);
  return {
    input,
    demand,
    pumps,
    tank,
    room,
    standpipe,
    extinguishers,
    boosters,
    checks: [
      ...pumps.checks,
      ...boosters.flatMap((b) => b.checks),
      ...tank.checks,
      ...room.checks,
      ...room.drainageSump.checks,
      ...(standpipe ? standpipe.checks : []),
      ...(extinguishers ? [...extinguishers.zones.flatMap((z) => z.checks), ...extinguishers.checks] : [])
    ],
    standardsReferences: STANDARDS_REFERENCES.map((r) => ({ ...r }))
  };
}
