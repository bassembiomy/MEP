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

console.log('\nAll suction route tests passed.');
