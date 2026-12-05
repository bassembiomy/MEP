/**
 * Acceptance tests — tank type auto-pick and tank fitted into the drawn tank space (givenTank).
 * Run: npx tsx <file>
 */
import { designFireProtectionSystem, DEFAULT_FIRE_INPUT } from '../fireProtection/fireProtectionEngine';
import { selectTankMaterial, tankCapacityM3 } from '../fireProtection/tankDesigner';
import type { FireDesignInput } from '../fireProtection/fpTypes';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion Failed: ${message}`);
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const design = (patch: Partial<FireDesignInput>) => designFireProtectionSystem({ ...DEFAULT_FIRE_INPUT, ...patch });
const check = (r: ReturnType<typeof design>, id: string) => r.checks.find((c) => c.id === id);

// 1. Capacity at the maximum height (pins the usable-plan rules)
{
  // 7.3 × 7.3 m space, 6.0 m available, 2 compartments
  const grp = tankCapacityM3('grp-sectional', 7.3, 7.3, 6.0, 2);
  const steel = tankCapacityM3('steel-bolted', 7.3, 7.3, 6.0, 2);
  const rc = tankCapacityM3('reinforced-concrete', 7.3, 7.3, 6.0, 2);
  assert(near(grp, 125.475, 0.5), `GRP: (6 − 0.025) × 6 × 3.5 = 125.5 m³, got ${grp}`);
  assert(near(steel, 162.82, 0.5), `steel: (6.1 − 0.006) × 6.1 × 4.38 = 162.8 m³, got ${steel}`);
  assert(near(rc, 210.1, 0.5), `RC: (6.7 − 0.3) × 6.7 × 4.9 = 210.1 m³, got ${rc}`);
  assert(near(tankCapacityM3('grp-sectional', 7.3, 7.3, 6.0, 1), 126, 0.5), 'GRP single compartment 6 × 6 × 3.5');
  assert(tankCapacityM3('grp-sectional', 1.5, 7.3, 6.0, 1) === 0, 'no usable GRP module → 0');
  console.log('✓ capacities');
}

// 2. Auto-pick
{
  const pick = (pl: 'underground' | 'ground' | 'elevated-roof', m3: number) => selectTankMaterial(pl, 7.3, 7.3, 6.0, m3, 2);
  for (const m3 of [50, 150, 400]) {
    const r = pick('underground', m3);
    assert(r.material === 'reinforced-concrete' && /below grade/i.test(r.reason), `underground ${m3} → RC`);
  }
  assert(pick('ground', 100).material === 'grp-sectional', 'ground 100 m³ → GRP');
  assert(pick('ground', 140).material === 'steel-bolted', 'ground 140 m³ → steel (GRP too small)');
  assert(pick('ground', 200).material === 'reinforced-concrete', 'ground 200 m³ → RC (sectional too small)');
  assert(pick('ground', 300).material === 'reinforced-concrete', 'ground 300 m³ → RC (nothing fits; fit check fails later)');
  assert(pick('elevated-roof', 100).material === 'grp-sectional', 'roof 100 → GRP');
  assert(pick('elevated-roof', 140).material === 'steel-bolted', 'roof 140 → steel');
  const roofBig = pick('elevated-roof', 200);
  assert(roofBig.material === 'grp-sectional' && /weight|roof/i.test(roofBig.reason), 'roof, nothing fits → GRP (lightest)');
  for (const r of [pick('ground', 100), pick('ground', 140), pick('ground', 200), roofBig]) {
    assert(/NFPA 22 permits this tank type; verify with the AHJ/.test(r.reason), `reason ends with the NFPA 22 note: ${r.reason}`);
  }
  console.log('✓ auto-pick');
}

// 3. No footprint → unchanged, fit not given
const base = designFireProtectionSystem(DEFAULT_FIRE_INPUT);
const req = base.tank.requiredEffectiveM3;
{
  assert(!base.tank.fit.given && base.tank.fit.fits, 'not given');
  assert(base.tank.materialReason === 'Project input', `materialReason: ${base.tank.materialReason}`);
  assert(base.tank.material === DEFAULT_FIRE_INPUT.tankMaterial, 'material from input');
  const tc = check(base, 'tank-fit');
  assert(!tc || tc.status === 'pass', 'tank-fit absent or pass');
  console.log(`✓ no footprint (required ${req.toFixed(1)} m³)`);
}

// 4. Generous ground footprint → GRP, depth derived from the footprint, feeds pump suction
{
  const r = design({ tankPlacement: 'ground', givenTank: { footprintLengthM: 14, footprintWidthM: 10, availableHeightM: 5, material: 'auto' } });
  const t = r.tank;
  assert(t.material === 'grp-sectional' && t.materialReason.length > 20, `GRP picked: ${t.material}`);
  assert(t.fit.given && t.fit.fits && check(r, 'tank-fit')?.status === 'pass', 'fits');
  const n = DEFAULT_FIRE_INPUT.twoCompartments ? 2 : 1;
  const usable = (12 - (n - 1) * 0.025) * 8; // (14 − 1.2) → 12, (10 − 1.2) → 8 (1 m modules)
  const expectH = Math.ceil(req / usable / 0.05 - 1e-9) * 0.05;
  assert(near(t.fit.requiredEffectiveDepthM, expectH, 1e-6), `depth = ceil0.05(${req.toFixed(1)} / ${usable}) = ${expectH}, got ${t.fit.requiredEffectiveDepthM}`);
  assert(near(t.effectiveDepthM, expectH, 1e-6), 'tank designed at the derived depth');
  assert(t.internalWidthM <= 8 + 1e-6 && t.internalLengthM <= 12 + 1e-6, 'tank inside the usable plan');
  assert(t.providedEffectiveM3 >= req - 1e-6, 'provided ≥ required');
  assert(near(t.fit.maxEffectiveDepthM, 3.5, 1e-6), 'GRP max effective depth at 5 m available = 4.0 − 0.5');
  const expectMaxStatic = (r.input.tankFloorToPumpCLm + expectH + 0.2) * 1.42197;
  assert(near(r.pumps.maxStaticSuctionPsi, expectMaxStatic, 0.01), 'pump max static suction uses the derived depth');
  console.log(`✓ ground footprint → GRP, depth ${expectH.toFixed(2)} m`);
}

// 5. Too small → tank-fit fails with the minimum footprint
{
  const r = design({ tankPlacement: 'ground', givenTank: { footprintLengthM: 4, footprintWidthM: 4, availableHeightM: 3, material: 'auto' } });
  const t = r.tank;
  assert(t.fit.given && !t.fit.fits, 'does not fit');
  const tc = check(r, 'tank-fit');
  assert(tc?.status === 'fail' && /NFPA 22/.test(tc.reference), 'tank-fit fails, cites NFPA 22');
  assert(t.fit.minFootprintM2 > 16 && /m²/.test(t.fit.detail) && tc!.detail.includes(t.fit.minFootprintM2.toFixed(1)), 'minimum footprint reported');
  assert(t.fit.requiredEffectiveDepthM > t.fit.maxEffectiveDepthM, 'required depth exceeds maximum');
  console.log(`✓ too-small tank (needs ≥ ${t.fit.minFootprintM2.toFixed(1)} m²)`);
}

// 6. Override and placement
{
  const r = design({ tankPlacement: 'ground', givenTank: { footprintLengthM: 14, footprintWidthM: 10, availableHeightM: 5, material: 'steel-bolted' } });
  assert(r.tank.material === 'steel-bolted' && /user/i.test(r.tank.materialReason), 'override respected');
  const u = design({ tankPlacement: 'underground', givenTank: { footprintLengthM: 14, footprintWidthM: 10, availableHeightM: 5, material: 'auto' } });
  assert(u.tank.material === 'reinforced-concrete' && u.tank.fit.fits, 'underground → RC, fits');
  assert(u.tank.internalLengthM <= 14 - 0.5 && u.tank.internalWidthM <= 10 - 0.5, 'RC walls inside the drawn outer face');
  console.log('✓ override & placement');
}

console.log('\nAll tank fit tests passed.');
