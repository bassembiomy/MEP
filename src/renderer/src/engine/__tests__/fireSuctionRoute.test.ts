/**
 * Acceptance tests — suction from a remote tank and tank floor relative to the pump centre-line.
 * Run: npx tsx <file>
 */
import { designFireProtectionSystem, DEFAULT_FIRE_INPUT } from '../fireProtection/fireProtectionEngine';
import { pumpCenterlineHeightM } from '../fireProtection/pumpRoomDesigner';
import type { FireDesignInput } from '../fireProtection/fpTypes';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion Failed: ${message}`);
}
const design = (patch: Partial<FireDesignInput>) => designFireProtectionSystem({ ...DEFAULT_FIRE_INPUT, ...patch });
const check = (r: ReturnType<typeof design>, id: string) => r.checks.find((c) => c.id === id)!;

const base = designFireProtectionSystem(DEFAULT_FIRE_INPUT);

// 1. Extra suction length lowers the suction pressure and shows in the check
{
  const r = design({ suctionExtra: { lengthFt: 100, elbows90: 2 } });
  assert(r.pumps.suctionPressureMinPsi < base.pumps.suctionPressureMinPsi - 0.1, 'more friction → lower suction pressure');
  assert(r.pumps.suctionPressureAtRatedPsi < base.pumps.suctionPressureAtRatedPsi, 'also at rated flow');
  const m = /\(([\d.]+) ft equivalent\)/.exec(check(r, 'suction-pressure').detail);
  const m0 = /\(([\d.]+) ft equivalent\)/.exec(check(base, 'suction-pressure').detail);
  assert(!!m && !!m0 && parseFloat(m[1]) > parseFloat(m0[1]) + 100, 'equivalent length includes the 100 ft + 2 elbows');
  const z = design({ suctionExtra: { lengthFt: 0, elbows90: 0 } });
  assert(z.pumps.suctionPressureMinPsi === base.pumps.suctionPressureMinPsi, 'zero extra → unchanged');
  console.log('✓ remote tank suction friction');
}

// 2. Tank floor relative to the pump-room floor → flooded suction
{
  const rated = base.pumps.mainPumps[0].ratedFlowGpm;
  const cl = pumpCenterlineHeightM(rated);
  const low = design({ tankFloorAbovePumpRoomFloorM: 0 });
  assert(Math.abs(low.input.tankFloorToPumpCLm - -cl) < 1e-9, `tank floor at room FFL → ${-cl} m relative to pump CL`);
  const fl = check(low, 'flooded-suction');
  assert(fl.status === 'fail' && /vertical turbine/i.test(fl.detail), `tank floor below pump CL fails flooded suction and recommends a vertical turbine pump: ${fl.detail}`);
  const high = design({ tankFloorAbovePumpRoomFloorM: 1.0 });
  assert(Math.abs(high.input.tankFloorToPumpCLm - (1.0 - cl)) < 1e-9, 'tank floor 1.0 m above FFL');
  assert(check(high, 'flooded-suction').status === 'pass', 'flooded');
  assert(high.pumps.suctionPressureMinPsi > low.pumps.suctionPressureMinPsi, 'more static head');
  console.log('✓ tank floor vs pump centre-line');
}

// 3. Remote tank: suction pipe upsized until the 150 % suction pressure is met (NFPA 20 §4.14.3.1)
{
  const r = design({ tankFloorAbovePumpRoomFloorM: 1.0, suctionExtra: { lengthFt: 52.4, elbows90: 2 } });
  const sp = check(r, 'suction-pressure');
  assert(sp.status === 'pass', `remote tank suction passes after upsizing: ${sp.detail}`);
  assert(r.pumps.mainPumps[0].sizes.suctionIn > base.pumps.mainPumps[0].sizes.suctionIn, `suction upsized ${base.pumps.mainPumps[0].sizes.suctionIn} → ${r.pumps.mainPumps[0].sizes.suctionIn}`);
  assert(/upsized/i.test(sp.detail) && /4\.14\.3/.test(sp.detail), `detail explains the upsizing: ${sp.detail}`);
  assert(r.tank.connections[0].sizeIn === r.pumps.mainPumps[0].sizes.suctionIn, 'tank suction connection follows the upsized pipe');
  const b = check(base, 'suction-pressure');
  assert(!/upsized/i.test(b.detail), 'no upsizing note when velocity sizing already meets the pressure');
  console.log(`✓ remote tank suction upsized to ${r.pumps.mainPumps[0].sizes.suctionIn}"`);
}

// 4. 250 gpm pump: NFPA 20 table suction 3½" is rounded up to 4" (3½" valves/fittings not stocked; size is a minimum)
{
  for (const flowGpm of [120, 150, 180, 230]) {
    const r = design({
      standpipeClass: 'none',
      floorDemand: { partial: false, cases: [{ levelName: 'X', systemName: 'S', fvElevationM: 3, flowGpm, pressureAtFvPsi: 30, densityGpmFt2: 0.1, designAreaFt2: 1500, coverageFt2: 130, flowingHeads: 10, minHeadFlowGpm: 13, remoteHeadPressurePsi: 7, rows: [] }] }
    });
    assert(r.pumps.mainPumps.every((p) => p.sizes.suctionIn !== 3.5), `no 3½" suction at ${flowGpm} gpm`);
  }
  console.log('✓ no 3½" suction');
}

console.log('\nAll suction route tests passed.');
