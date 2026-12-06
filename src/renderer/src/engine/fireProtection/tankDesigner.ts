/**
 * Fire water storage tank & suction sump design (NFPA 22): plan size from effective volume,
 * water levels, thicknesses, anti-vortex sump pit, connections and checks.
 */
import {
  DesignCheck,
  FireDesignInput,
  PumpSetSelection,
  SumpPitDesign,
  SystemDemand,
  TankAccessDesign,
  TankDesign,
  TankFit,
  TankMaterial,
  TankPlacement
} from './fpTypes';
import { galToM3, velocityFps } from './hydraulics';
import { NOMINAL_SIZES_IN, internalDiameterIn, nextLargerSize, outsideDiameterMm } from './standards/pipeData';

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
/** Round v up to a multiple of m (tolerant of floating-point noise). */
const ceilTo = (v: number, m: number): number => r3(Math.ceil(v / m - 1e-9) * m);

const MODULE_M: Record<TankMaterial, number> = { 'reinforced-concrete': 0.1, 'grp-sectional': 1.0, 'steel-bolted': 1.22 };

const MATERIAL_SPEC: Record<TankMaterial, string[]> = {
  'reinforced-concrete': [
    "Reinforced concrete C35/45 (f'c ≥ 35 MPa), ACI 350 / BS EN 1992-3, w/c ≤ 0.45, crack width ≤ 0.2 mm",
    'Internal crystalline waterproofing + PVC waterstops at all joints',
    'Cover ≥ 50 mm water face',
    'Galvanised / GRP access ladders, Ø800 manholes with lockable covers'
  ],
  'grp-sectional': [
    'GRP sectional panels 1 m × 1 m, BS EN 13280, WRAS listed',
    'Internal SS 316 tie rods & stays',
    'Hot-dip galvanised steel skid base on RC plinth 300 mm',
    'Insulated panels where freezing possible'
  ],
  'steel-bolted': [
    'Pressed-steel sectional panels 1.22 m modules, BS 1564 / FM 4020 (bolted)',
    'Hot-dip galvanised + internal epoxy (AWWA D102)',
    'EPDM gaskets, SS bolts',
    'RC plinth / steel beams'
  ]
};

// ─────────────── Tank fit into a drawn space (NFPA 22-2018 §4.1 effective capacity) ───────────────

const TOL = 1e-9;
const NFPA22_NOTE = ' — NFPA 22 permits this tank type; verify with the AHJ';

/** RC wall thickness (mm) from the roof soffit height, m (existing soffit table). */
const rcWallMm = (soffitM: number): number => (soffitM <= 3 ? 250 : soffitM <= 4.5 ? 300 : soffitM <= 6 ? 350 : 400);

interface UsablePlan {
  /** Usable plan sides, m (a side <= 0 means nothing fits). */
  u1: number;
  u2: number;
  /** Compartment divider thickness, m. */
  divider: number;
  /** Maximum internal height, m. */
  hi: number;
}

/** Usable plan and maximum internal height of a material in a footprint (sectional: 1.2 m service clearance, 1 m / 1.22 m modules; RC: 2 × 0.3 m walls, 0.35 m floor + 0.25 m roof). */
function usablePlan(material: TankMaterial, f1: number, f2: number, availH: number): UsablePlan {
  if (material === 'grp-sectional') {
    const u = (f: number): number => Math.floor((f - 1.2) / 1.0 + TOL) * 1.0;
    return { u1: u(f1), u2: u(f2), divider: 0.025, hi: Math.min(4.0, Math.floor((availH - 0.3) / 1.0 + TOL) * 1.0) };
  }
  if (material === 'steel-bolted') {
    const u = (f: number): number => Math.floor((f - 1.2) / 1.22 + TOL) * 1.22;
    return { u1: u(f1), u2: u(f2), divider: 0.006, hi: Math.min(4.88, Math.floor((availH - 0.3) / 1.22 + TOL) * 1.22) };
  }
  return { u1: f1 - 0.6, u2: f2 - 0.6, divider: 0.3, hi: availH - 0.6 };
}

/**
 * Effective storage capacity (m³) a tank material holds in a footprint of F1 x F2 m and an available height,
 * with n compartments (NFPA 22-2018 §4.1 effective capacity; dividers and clearances deducted).
 */
export function tankCapacityM3(material: TankMaterial, footprintL: number, footprintW: number, availableH: number, compartments: number): number {
  const p = usablePlan(material, footprintL, footprintW, availableH);
  if (p.u1 <= 0 || p.u2 <= 0) return 0;
  const lu = Math.max(p.u1, p.u2);
  const wu = Math.min(p.u1, p.u2);
  const hmax = p.hi - 0.5;
  return Math.max(0, lu - (compartments - 1) * p.divider) * wu * Math.max(0, hmax);
}

/** Pick the tank material for a placement and drawn space (NFPA 22 permits RC, GRP / steel sectional; ACI 350 for RC). */
export function selectTankMaterial(
  placement: TankPlacement,
  footprintL: number,
  footprintW: number,
  availableH: number,
  requiredM3: number,
  compartments: number
): { material: TankMaterial; reason: string } {
  const cap = (m: TankMaterial): number => tankCapacityM3(m, footprintL, footprintW, availableH, compartments);
  const grp = cap('grp-sectional');
  const steel = cap('steel-bolted');
  const rc = cap('reinforced-concrete');
  const f = (v: number): string => v.toFixed(1);
  const need = `required ${f(requiredM3)} m³`;
  if (placement === 'underground') {
    return { material: 'reinforced-concrete', reason: 'Below grade: reinforced concrete resists soil and groundwater loads (ACI 350)' + NFPA22_NOTE };
  }
  if (placement === 'ground') {
    if (grp >= requiredM3 - TOL) return { material: 'grp-sectional', reason: `At grade: GRP sectional fits the drawn space (${f(grp)} m³ ≥ ${need})` + NFPA22_NOTE };
    if (steel >= requiredM3 - TOL) {
      return { material: 'steel-bolted', reason: `At grade: GRP sectional too small (${f(grp)} m³), bolted steel fits (${f(steel)} m³ ≥ ${need})` + NFPA22_NOTE };
    }
    return {
      material: 'reinforced-concrete',
      reason: `At grade: sectional tanks too small (GRP ${f(grp)} m³, steel ${f(steel)} m³ < ${need}); reinforced concrete gives ${f(rc)} m³` + NFPA22_NOTE
    };
  }
  // elevated-roof: lightest tank that fits (roof structural weight)
  if (grp >= requiredM3 - TOL) return { material: 'grp-sectional', reason: `On the roof: lightest fitting tank, GRP sectional (${f(grp)} m³ ≥ ${need}), limits roof structural weight` + NFPA22_NOTE };
  if (steel >= requiredM3 - TOL) {
    return { material: 'steel-bolted', reason: `On the roof: GRP too small (${f(grp)} m³), bolted steel fits (${f(steel)} m³ ≥ ${need}); check roof structural weight` + NFPA22_NOTE };
  }
  return {
    material: 'grp-sectional',
    reason: `On the roof: no sectional tank fits the drawn space (GRP ${f(grp)} m³, steel ${f(steel)} m³ < ${need}); GRP chosen as lightest for roof structural weight` + NFPA22_NOTE
  };
}

/** Result of fitting the tank into the drawn space. */
export interface GivenTankPlan {
  material: TankMaterial;
  materialReason: string;
  /** Effective depth the tank is designed at, m. */
  effectiveDepthM: number;
  /** Usable internal plan (longer side, shorter side), m. */
  lu: number;
  wu: number;
  /** Divider thickness, mm. */
  dividerMm: number;
  /** False when no usable plan exists (the standard sizing is used instead and the fit fails). */
  usable: boolean;
  fit: TankFit;
}

/**
 * Fit the tank into `input.givenTank` (NFPA 22-2018 §4.1 effective capacity): resolve the material, the usable plan,
 * the effective depth that stores `requiredM3`, and whether the available height allows it. Null without a given tank.
 */
export function resolveGivenTank(input: FireDesignInput, requiredM3: number): GivenTankPlan | null {
  const g = input.givenTank;
  if (!g) return null;
  const n = input.twoCompartments ? 2 : 1;
  let f1 = g.footprintLengthM;
  let f2 = g.footprintWidthM;
  // a drawn tank polygon smaller than its bounding rectangle: the usable plan shrinks in proportion (sub-project 9)
  if (g.footprintAreaM2 !== undefined && g.footprintAreaM2 > 0 && g.footprintAreaM2 < f1 * f2 - 0.005) {
    const k = Math.sqrt(g.footprintAreaM2 / (f1 * f2));
    f1 = Math.round(f1 * k * 1000) / 1000;
    f2 = Math.round(f2 * k * 1000) / 1000;
  }
  const availH = g.availableHeightM;
  let material: TankMaterial;
  let materialReason: string;
  if (g.material === 'auto') {
    const pick = selectTankMaterial(input.tankPlacement, f1, f2, availH, requiredM3, n);
    material = pick.material;
    materialReason = pick.reason;
  } else {
    material = g.material;
    materialReason = 'Selected by the user' + NFPA22_NOTE;
  }

  let lu: number;
  let wu: number;
  let dividerM: number;
  let hi: number;
  let clearance: number;
  if (material === 'reinforced-concrete') {
    // Wall thickness depends on the soffit, which depends on the depth: iterate (start 300 mm).
    let wall = 300;
    for (let it = 0; it < 4; it++) {
      const a = Math.max(f1, f2) - 2 * (wall / 1000);
      const b = Math.min(f1, f2) - 2 * (wall / 1000);
      const area = (a - (n - 1) * (wall / 1000)) * b;
      const h = area > 0 ? ceilTo(requiredM3 / area, 0.05) : 1;
      const next = rcWallMm(ceilTo(h + 0.5, 0.05));
      if (next === wall) break;
      wall = next;
    }
    const w = wall / 1000;
    lu = Math.max(f1, f2) - 2 * w;
    wu = Math.min(f1, f2) - 2 * w;
    dividerM = w;
    hi = availH - (w + 0.05) - 0.25;
    clearance = 2 * w;
  } else {
    const p = usablePlan(material, f1, f2, availH);
    lu = Math.max(p.u1, p.u2);
    wu = Math.min(p.u1, p.u2);
    dividerM = p.divider;
    hi = p.hi;
    clearance = 1.2;
  }
  const maxDepth = Math.max(0, hi - 0.5);
  const planArea = (lu - (n - 1) * dividerM) * wu;
  const usable = lu > 0 && wu > 0 && planArea > 0;
  // Degenerate plan: report the depth a one-module plan would need, so the failure still carries numbers.
  const area = usable ? planArea : 1;
  const H = ceilTo(requiredM3 / area, 0.05);
  const fits = usable && H <= maxDepth + TOL;
  const side = Math.sqrt(requiredM3 / Math.max(maxDepth, 0.1));
  const minFootprintM2 = Math.ceil((side + clearance) ** 2 * 10 - 1e-9) / 10;
  const drawn = f1 * f2;
  const detail = fits
    ? `Drawn ${drawn.toFixed(1)} m² holds ${requiredM3.toFixed(1)} m³ at ${H.toFixed(2)} m effective depth (limit ${maxDepth.toFixed(2)} m)`
    : `Drawn ${drawn.toFixed(1)} m² is too small: ${requiredM3.toFixed(1)} m³ needs ${H.toFixed(2)} m effective depth but the available height allows ${maxDepth.toFixed(2)} m; minimum footprint ${minFootprintM2.toFixed(1)} m² at ${maxDepth.toFixed(2)} m depth`;
  return {
    material,
    materialReason,
    effectiveDepthM: usable ? H : input.tankEffectiveDepthM,
    lu,
    wu,
    dividerMm: Math.round(dividerM * 1000),
    usable,
    fit: { given: true, fits, requiredEffectiveDepthM: H, maxEffectiveDepthM: r3(maxDepth), minFootprintM2, detail }
  };
}

/**
 * Design the fire water tank, suction sump and connections
 * (NFPA 22-2018 Ch. 4 capacity & levels, Ch. 14 refill, Ch. 15 sump / anti-vortex; NFPA 20-2019 §4.14.3).
 */
export function designTank(input: FireDesignInput, demand: SystemDemand, pumps: PumpSetSelection): TankDesign {
  const requiredGal = Math.ceil(demand.requiredStorageGal);
  const requiredM3 = galToM3(requiredGal);
  const plan = resolveGivenTank(input, requiredM3);
  const material = plan ? plan.material : input.tankMaterial;
  const n = input.twoCompartments ? 2 : 1;
  const H = plan ? plan.effectiveDepthM : input.tankEffectiveDepthM;
  const area = requiredM3 / (n * H);
  const mod = MODULE_M[material];
  // Drawn space: the usable plan itself (no module rounding); otherwise module-rounded plan from the depth.
  const fitted = plan !== null && plan.usable;
  const W = fitted ? plan.wu : ceilTo(Math.sqrt(area), mod);
  const Lc = fitted ? r3((plan.lu - (n - 1) * (plan.dividerMm / 1000)) / n) : ceilTo(area / W, mod);

  const topWater = r3(H + 0.2);
  const overflow = r3(H + 0.1);
  const roofSoffit = material === 'reinforced-concrete' ? ceilTo(H + 0.2 + 0.3, 0.05) : material === 'grp-sectional' ? ceilTo(H + 0.5, 0.5) : ceilTo(H + 0.5, 1.22);
  const freeboard = r3(roofSoffit - topWater);

  let wall: number;
  let floor: number;
  let roof: number;
  let divider: number;
  if (material === 'reinforced-concrete') {
    wall = roofSoffit <= 3 ? 250 : roofSoffit <= 4.5 ? 300 : roofSoffit <= 6 ? 350 : 400;
    floor = wall + 50;
    roof = 250;
    divider = wall;
  } else if (material === 'grp-sectional') {
    wall = floor = roof = 25;
    divider = 25;
  } else {
    wall = 6;
    floor = 6;
    roof = 5;
    divider = 6;
  }

  const internalLength = fitted ? r3(plan.lu) : r3(n * Lc + ((n - 1) * divider) / 1000);
  const provided = r3(n * Lc * W * H);

  // ── Sump pit (one per main pump, identical) ──
  const D = pumps.mainPumps[0].sizes.suctionIn;
  const OD = outsideDiameterMm(D);
  const plate = ceilTo(Math.max(2 * OD, OD + 300), 50);
  const inletAbove = Math.round(Math.max(OD / 2, 100));
  const clearance = Math.max(OD, 200);
  const plateCentre = clearance + plate / 2;
  const pitLength = ceilTo(2 * clearance + plate, 50);
  const pitWidth = ceilTo(2 * clearance + plate, 50);
  const elbowDrop = Math.round(OD);
  const clBelow = Math.round(input.tankFloorToPumpCLm * 1000);
  const pitDepth = Math.max(300, ceilTo(clBelow + elbowDrop + inletAbove, 50));
  const sump: SumpPitDesign = {
    suctionPipeIn: D,
    suctionPipeOdMm: OD,
    vortexPlateMm: plate,
    inletAboveSumpFloorMm: inletAbove,
    pitLengthMm: pitLength,
    pitWidthMm: pitWidth,
    pitDepthMm: pitDepth,
    elbowDropMm: elbowDrop,
    plateCentreFromWallMm: plateCentre,
    suctionCLBelowTankFloorMm: clBelow
  };

  // ── Connections ──
  const fill =
    NOMINAL_SIZES_IN.filter((s) => s >= 2 && s !== 3.5).find((s) => velocityFps(input.refillFlowGpm, internalDiameterIn(s, 'sch40')) <= 10) ??
    16;
  let overflowSize = nextLargerSize(fill);
  if (overflowSize === 3.5) overflowSize = 4;
  const vent = Math.max(4, overflowSize);
  const connections: TankDesign['connections'] = [
    { name: `Suction (per pump, x${pumps.mainPumps.length})`, sizeIn: D, note: 'Turned-down elbow over anti-vortex plate in sump pit (NFPA 22 / NFPA 20 §4.14.3)' },
    { name: 'Fill (refill)', sizeIn: fill, note: `Sch 40 velocity ≤ 10 fps at ${input.refillFlowGpm} gpm; air gap above top water level (IPC §608 / UPC §603)` },
    { name: 'Overflow', sizeIn: overflowSize, note: 'One size above fill, indirect discharge with air gap' },
    { name: 'Vent', sizeIn: vent, note: 'Not smaller than overflow, insect screen' },
    { name: 'Drain / washout', sizeIn: 4, note: 'From sump pit, per compartment' },
    { name: 'Test return', sizeIn: pumps.flowMeterIn, note: 'Flow-test return, discharges above top water level' }
  ];
  if (pumps.mainReliefValve.required) {
    connections.push({ name: 'Relief return', sizeIn: pumps.mainReliefValve.dischargeIn, note: 'Pressure relief valve discharge return' });
  }
  connections.push({ name: 'Level indicator', sizeIn: 1, note: 'Low / high level alarms and gauge (NFPA 22-2018 Ch. 14)' });
  const accessKind = input.tankAccess ?? 'top';
  connections.push({
    name: 'Manhole',
    sizeIn: 0,
    note: accessKind === 'top' ? 'Ø 800 mm roof manhole (≥ 600) each compartment, internal ladder' : 'Ø 600 mm bolted side manway each compartment, drain tank before opening'
  });
  // Manhole is dimensional, not a pipe: size 0 means "not a pipe".

  // ── Access (NFPA 22: manholes >= 600 mm; roof manholes with ladders or bolted side manways) ──
  const dividerM = divider / 1000;
  const openings: TankAccessDesign['openings'] = Array.from({ length: n }, (_, c) => {
    const start = c * (Lc + dividerM);
    return accessKind === 'top'
      ? {
          compartment: c + 1,
          x: Math.round((start + Lc) * 1000 - 700),
          y: Math.round(W * 1000 - 700),
          sizeMm: 800,
          label: 'D800 ROOF MANHOLE + INTERNAL LADDER'
        }
      : {
          compartment: c + 1,
          x: Math.round((start + Lc / 2) * 1000),
          y: Math.round(W * 1000),
          sizeMm: 600,
          label: 'D600 BOLTED SIDE MANWAY, INVERT 300 ABOVE TANK FLOOR'
        };
  });
  const access: TankAccessDesign = {
    kind: accessKind,
    openings,
    ladder: accessKind === 'top' ? 'internal' : 'none',
    note:
      accessKind === 'top'
        ? `${n} x D800 roof manhole(s) with lockable cover and internal ladder, one per compartment (NFPA 22; minimum 600 mm / 24 in)`
        : `${n} x D600 bolted side manway(s) on the north wall, invert 300 mm above tank floor, one per compartment; the tank must be drained before a side manway is opened (NFPA 22; minimum 600 mm / 24 in)`
  };

  const refillHours = requiredGal / input.refillFlowGpm / 60;

  const checks: DesignCheck[] = [
    {
      id: 'tank-capacity',
      title: 'Effective tank capacity covers required storage',
      reference: 'NFPA 22-2018 §4.1 (effective capacity); NFPA 13-2019 §19.3.3.1',
      status: provided >= requiredM3 ? 'pass' : 'fail',
      detail: `Provided ${provided.toFixed(2)} m³ (${n} × ${Lc.toFixed(2)} × ${W.toFixed(2)} × ${H.toFixed(2)} m) vs required ${requiredM3.toFixed(2)} m³ (${requiredGal} gal)`
    },
    {
      id: 'tank-refill',
      title: 'Tank refill within 8 hours',
      reference: 'NFPA 22-2018 §14.1.1 (refill time)',
      status: refillHours <= 8 ? 'pass' : 'fail',
      detail: `${requiredGal} gal at ${input.refillFlowGpm} gpm = ${refillHours.toFixed(2)} h (limit 8 h)`
    },
    {
      id: 'vortex-plate',
      title: 'Anti-vortex plate at least twice the suction pipe diameter',
      reference: 'NFPA 22-2018 Ch. 14 (suction connection) / NFPA 20-2019 §4.14.3 (vortex plate)',
      status: plate >= 2 * OD ? 'pass' : 'fail',
      detail: `Plate ${plate} mm square vs 2 x OD = ${(2 * OD).toFixed(0)} mm (${D}" suction, OD ${OD.toFixed(1)} mm); inlet ${inletAbove} mm above pit floor`
    },
    {
      id: 'tank-air-gap',
      title: 'Air gap on fill connection',
      reference: 'IPC 2021 §608.15 / UPC 2021 §603.3 (air gap)',
      status: 'pass',
      detail: `${fill}" fill terminates above the ${topWater.toFixed(2)} m top water level with an air gap of at least 2 pipe diameters (not less than 25 mm)`
    },
    {
      id: 'overflow-size',
      title: 'Overflow at least as large as fill',
      reference: 'NFPA 22-2018 Ch. 14 (tank connections: overflow, vent)',
      status: overflowSize >= fill ? 'pass' : 'fail',
      detail: `Overflow ${overflowSize}" vs fill ${fill}" at ${input.refillFlowGpm} gpm; overflow invert at ${overflow.toFixed(2)} m above floor`
    },
    {
      id: 'tank-access',
      title: 'Tank access openings (manholes / manways)',
      reference: 'NFPA 22 (tank access: openings >= 600 mm / 24 in; roof manholes with ladders or bolted side manways)',
      status: accessKind === 'side' && material === 'reinforced-concrete' ? 'warn' : 'pass',
      detail:
        accessKind === 'side' && material === 'reinforced-concrete'
          ? `${n} x D600 side manway(s) on a reinforced-concrete tank: side manways suit sectional GRP / steel tanks - a cast-in opening in a ${wall} mm RC wall needs a special puddle-flange frame; consider roof manholes`
          : `${n} x ${openings[0].sizeMm} mm ${accessKind === 'top' ? 'roof manhole(s) with internal ladder' : 'bolted side manway(s), invert 300 mm above tank floor'} (one per compartment, minimum 600 mm)`
    }
  ];
  if (plan) {
    checks.push({
      id: 'tank-fit',
      title: 'Tank fits the drawn tank space',
      reference: 'NFPA 22-2018 §4.1 (effective capacity)',
      status: plan.fit.fits ? 'pass' : 'fail',
      detail: plan.fit.fits
        ? plan.fit.detail
        : `Needs ≥ ${plan.fit.minFootprintM2.toFixed(1)} m² at ${plan.fit.maxEffectiveDepthM.toFixed(2)} m effective depth. ${plan.fit.detail}`
    });
  }

  return {
    material,
    placement: input.tankPlacement,
    requiredEffectiveGal: requiredGal,
    requiredEffectiveM3: requiredM3,
    providedEffectiveM3: provided,
    compartments: n,
    internalLengthM: internalLength,
    internalWidthM: W,
    effectiveDepthM: H,
    freeboardM: freeboard,
    overflowAboveEffectiveM: 0.1,
    totalInternalHeightM: roofSoffit,
    wallThicknessMm: wall,
    floorThicknessMm: floor,
    roofThicknessMm: roof,
    levels: { lowWaterM: 0, effectiveTopM: H, overflowM: overflow, topWaterM: topWater, roofSoffitM: roofSoffit },
    sump,
    connections,
    materialSpec: MATERIAL_SPEC[material],
    materialReason: plan ? plan.materialReason : 'Project input',
    fit: plan ? plan.fit : { given: false, fits: true, requiredEffectiveDepthM: 0, maxEffectiveDepthM: 0, minFootprintM2: 0, detail: '' },
    refillHours,
    access,
    checks
  };
}
