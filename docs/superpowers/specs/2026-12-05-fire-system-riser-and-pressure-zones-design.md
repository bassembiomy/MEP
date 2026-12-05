# Sub-project 4: system riser, standpipes, floor valves and the whole-system pressure check

Date: 2026-12-05. Programme: drawing-driven fire design (sub-projects 1–6). Depends on 1 (project tree), 2 (pump room and tank) and 3 (floor piping).

## Goal

When the user ticks **Project finished**, the app generates:

1. **A whole-system pressure check** of every hose outlet and floor control valve. The check follows the user's PRV rule: use PRVs only when there is no other solution.
2. **The standpipe on every floor plan**: risers, hose valves, roof outlet, express risers, drain riser, and the floor control valve test-and-drain.
3. **A riser diagram sheet (FP-201)**: pump room, pressure zones, main riser and standpipes, floor control valve assemblies, drain riser, main drain, FDC, and pressures per level.
4. **A System Check tab** that lists the steps the check took, the zones, every element with its pressure, and the checks.

The result is stored in `project.generated.riser` (`SystemRiser`). Unticking Project finished marks it stale, which already happens today.

## Standards (NFPA always governs)

- **NFPA 14-2019**
  - §7.2.1: no part of the system above 350 psi.
  - §7.2.3: a pressure-regulating device is needed where 2½" outlet static exceeds 175 psi; for 1½" outlets the limit is 100 psi residual or 175 psi static.
  - §7.8.1: residual at the top outlet.
  - §7.9: pressure zones. Each zone that needs a pump gets one; pumps in series are permitted. Each zone has separate, direct supply piping (express riser).
  - §7.11: 3" drain riser where PRVs are fitted; 2" main drain.
  - §6.4 and §7.12: FDC.
- **NFPA 13-2019**
  - §7.1: components rated for the working pressure; 175 psi is the standard rating.
  - §16.9: control valves. A floor control valve assembly (FCVA) is provided on every floor and system: supervised control valve, waterflow switch, and a test-and-drain valve.
  - §16.10, Table 16.10.4.2: drain sizes. Pipe ≤ 2" → ¾"; 2½"–3½" → 1¼"; ≥ 4" → 2".
  - §16.11: pressure-reducing valves where components may see more than 175 psi. Each one needs a relief valve of at least ½" downstream, set no higher than the component rating, and inlet and outlet gauges.
  - §16.14: system test connections. The orifice equals the smallest K on the floor.
- **NFPA 20-2019**
  - §4.26: pump curve, with churn at 120 % of rated in this app's curve model.
  - Series fire pump units are permitted.

## Pressure model

All pressures are psi gauge. Elevations are absolute metres from the ground-floor FFL, as in `FloorLevel`.

- **Pump centre line:** `pumpCL = pumpCenterlineAbsM(input, rated)`. Both come from the full-building engine run.
- **Suction:** `s100` = `pumps.suctionPressureAtRatedPsi` and `smax` = `pumps.maxStaticSuctionPsi`, from the same run.
- **Zone demand `D(zone)`:** the required pump discharge pressure for the zone alone, with `demand.pumpDemandPressurePsi`.
  - It comes from `systemDemandFor(zoneInput)`, the demand half of `designFireProtectionSystem`.
  - `zoneInput` is the full input with these changes:
    - floors outside the zone get `hoseConnection = false` and `sprinklered = false`;
    - `floorDemand.cases` are filtered to the zone's levels;
    - `roofSlopeLessThan4in12` is set false when the roof level is not in the zone.
  - The standpipe riser still starts at the bottom level. Upper zones are therefore served through an express riser that passes the lower zones with no outlets.
- **Zone pumps, in series from the bottom.** Zone 1 is the main fire pump, FP-1. Zone *i* > 1 is booster BP-*i*, fed from the zone *i − 1* discharge.
  - `net₁ = ceil5(D₁ − s100)`
  - `netᵢ = max(5, ceil5(Dᵢ − s100 − Σ_{j<i} netⱼ))`
  - `churnᵢ = 1.2 × netᵢ`
  - Rated flow = the full-building rated flow.
- **Static at elevation `z` in zone *i*:** `S(z) = smax + Σ_{j≤i} churnⱼ − 0.433 × (z − pumpCL) × 3.28084`.
- **Elements per level in a zone:**
  - **hose-outlet:** one for each stair tag whose standpipe has an outlet on that level, at FFL + hose-valve height.
  - **roof-outlet:** on the roof level, for the stairs that serve the roof, when the roof slope is < 4 in 12.
  - **floor-valve:** one for each fresh floor-demand case, at `case.fvElevationM`.
  - **Limit:** 175 psi static for every element. Class II 1½" outlets also use 175 static; their 100 psi residual stays in the engine's own `sp-prv` logic.
- **Zone height:** (top element elevation − bottom element elevation) in ft. The limit is 275 ft (NFPA 14 §7.9).

## PRV avoidance (the order the user chose)

**Step 1: single zone at the governing demand.** One zone holds every level, and the pump is rated net = ceil5(D − s100), rounded up to 5 psi only. If every element is ≤ 175 psi and the height is ≤ 275 ft, the strategy is `single-zone`. No PRVs.

**Step 2: pressure zones with series boosters.** For n = 2…4 zones, partition greedily from the bottom:

- Zones 1…n − 1 each take the most levels for which every element passes and the height is ≤ 275 ft.
- If not even one level passes, the zone takes that one level.
- The last zone takes the rest.

The first n with no element over 175 psi and every zone ≤ 275 ft wins, and the strategy is `zoned`.

**Step 3: PRVs, last resort.** If no n from 1 to 4 passes, the partition with the fewest elements over 175 psi wins. Ties go to fewer zones. The strategy is `prv`. Each element over 175 psi gets a PRV:

| Element | PRV set pressure | Reference |
|---|---|---|
| Hose outlet, roof outlet | 175 psi; 100 psi on Class II 1½" outlets | NFPA 14 §7.2.3 |
| Floor valve | 165 psi | NFPA 13 §16.11 |

A floor-valve PRV must also have a downstream ½" relief valve set at 175 psi and gauges on both sides.

`steps` records each step and its outcome (`solved`, `not-enough` or `skipped`) with a short reason. The step-3 reason names the levels that still exceed 175 psi.

Zone demand runs are memoised by (first level, last level). One designFireProtectionSystem-sized demand run per pair stays fast for 60 levels.

## Generated data (`SystemRiser`, riser/riserTypes.ts)

- `version`, `strategy`, `steps`, `zones` (`PressureZone`). Each zone records:
  - its levels, bottom and top elevation;
  - demand flow and pressure;
  - its pump: tag, rated flow, rated net pressure, churn, and the pump it is in series with;
  - the maximum static at the discharge;
  - its height in ft;
  - its elements with static and PRV;
  - `expressRiser` (true for zones above the first).
- `standpipes`: one per stair tag, with location, riser size, `servesRoof`, and the levels with outlets.
- `floorValves` (`FloorValveAssembly`), one per fresh floor-demand case. Each records:
  - level, system, absolute elevation and zone;
  - feed size: the largest floor-piping segment that ends at FV;
  - test-and-drain size from NFPA 13 Table 16.10.4.2;
  - test orifice K = the smallest head K on the floor;
  - static, the demand at FV, and the PRV, if any.
- Drain riser:
  - **size:** 3" when any outlet PRV exists (NFPA 14 §7.11); otherwise 2" (it serves the floor test-and-drain).
  - **location:** the stair that holds the floor-piping riser point. If there is none, the first stair tag.
- `mainDrainIn: 2`, the FDC (copied from the engine's standpipe design), `pumpCLElevationM`, `suction {maxStaticPsi, at100Psi}`.
- `checks`: the whole-system checks below.

## Checks (`DesignCheck`, all reference NFPA clauses)

| id | status | content |
|---|---|---|
| `sys-strategy` | pass | The step that solved the pressures, and why the earlier steps were not enough |
| `sys-hose-static` | pass | Outlets ≤ 175 psi static, or the PRVs fitted (NFPA 14 §7.2.3) |
| `sys-sprinkler-static` | pass | Floor valves ≤ 175 psi, or the floor PRVs with relief valves (NFPA 13 §7.1, §16.11) |
| `sys-max-pressure` | pass / fail | The highest zone discharge static ≤ 350 psi (NFPA 14 §7.2.1) |
| `sys-component-rating` | pass / warn | Warns when a zone discharge static exceeds `systemComponentRatingPsi`: express risers, the pump room and those zone mains then need 300 psi rated components |
| `sys-zone-height` | pass / warn | Every zone ≤ 275 ft (NFPA 14 §7.9) |
| `sys-zone-demand` | pass / fail | Every zone pump chain meets its zone demand at rated flow (Σ net + s100 ≥ D) |
| `sys-fcva` | pass | One FCVA per floor and system, with its test-and-drain size and orifice (NFPA 13 §16.9, §16.10, §16.14) |
| `sys-drain-riser` | pass | Drain riser size and location, 2" main drain (NFPA 14 §7.11) |
| `sys-booster-space` | warn | Only when there is more than one zone: booster pumps BP-2… must be added to the pump room. The SP2 layout shows the main pump set only (NFPA 14 §7.9) |

The engine's own `sp-prv`, `sp-drain-riser` and `sp-zone-height` checks describe a single zone. While a fresh `SystemRiser` exists, the Checks list hides them, and the System Check tab is the authority.

## Drawing

- **Level overlay** (`riserPlanOverlay(p, levelId)`, new layer `FP-STANDPIPE`). It is drawn while `project.generated.riser` is fresh. For each stair tag with an outlet on the level, it draws:
  - **riser circle:** r 0.15 m, at the stair centroid. If the stair holds the floor riser point, at that point offset +0.5 m along x.
  - **tag text:** `SP ST-1 4" · Low zone`.
  - **hose valve:** a 0.3 m square next to the riser circle, with `PRV 175` text when fitted.
  - **express risers** of the zones above the level's own zone: dashed circles, each offset 0.35 m further, tagged `XR BP-2`.
  - **drain riser:** a `FP-PIPE-DRAIN` circle in its stair, plus a `FP-PIPE-DRAIN` line from each FV to it, tagged `T&D 2"`.
  - **roof outlet** on the roof level.
- **Sprinkler plan sheets FP-111…** include the same overlay primitives.
- **FP-201 "FIRE PROTECTION SYSTEM RISER DIAGRAM"** (NTS), `drawSystemRiserSheet`:
  - level lines with name and FFL;
  - the pump room at the bottom, with FP-1 and booster boxes;
  - a zone band with name, pump and maximum static;
  - one vertical riser per stair tag, with a hose valve per outlet level and a PRV tag where fitted;
  - express risers dashed;
  - an FCVA symbol per floor valve, with the test-and-drain line to the drain riser;
  - the main drain and FDC at the base;
  - a right-hand table per level: element, static, demand, PRV.
- `generateFireDrawings` takes `extras.systemRiser` (sheet data).

## UI

- **System Check tab** (`id 'systemcheck'`, `SystemCheckPanel`). It shows:
  - the strategy and its steps;
  - a zones table;
  - an elements table (level, element, elevation, static, limit, PRV);
  - a floor valve table;
  - the checks.
  - **Test ids:** `syscheck-strategy`, `syscheck-zone-*`, `syscheck-element-*`, `syscheck-checks`.
  - **No riser yet:** a hint to tick Project finished.
  - **Stale riser:** a stale banner.
- **Store:** `riserProjectFinishedHook` is registered once, like the floor hook. The drawing extras carry the riser sheet data. The Checks list hides the engine checks that the riser replaces.
- **Overlay:** the `FP-STANDPIPE` layer appears in the floor layer toggles.

## Out of scope

- Placing booster pumps in the pump room layout. The `sys-booster-space` warn covers it.
- Per-zone FDCs.
- Fire department pumper pressure checks.
- Separate pump sets per zone. The user chose series boosters.
