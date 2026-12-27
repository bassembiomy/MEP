# HVAC calculation fixes and shared drawing engine (design)

Status: approved ("phases 1 and 2, no Java engine"). Out of scope: HVAC sheets, HVAC save/open, fire sheet upgrades.

## Why no Java engine
AutoCAD has no supported Java API. The existing TypeScript DXF engine already runs in the app and under Node, so it is extended.

## Phase 1: calculations and bugs

Convention: every engine below the load calculation works in IP units (ft, CFM, Btu/h, in. w.g.). Metric projects are
converted once, at the boundary, by `engine/units.ts`. Stored `cfm` fields are always CFM; panels convert for display.

| Area | Decision |
| --- | --- |
| Load calculation | One IP calculation; results converted to project units. Room sensible load (without outdoor air) sets supply airflow. |
| Envelope inputs | Optional per zone: exterior sides, glazing ratio, glass SHGC, roof exposed, infiltration ACH. Missing inputs keep the earlier assumption (50 % of the perimeter, roof exposed, no glass) and are listed in `assumptions`, shown in the panel. |
| Solar | ASHRAE clear-sky (A, B, C coefficients), June to September, peak coincident hour of the zone. No thermal storage, so conservative. North is up on the plan. |
| Humidity | Optional outdoor wet bulb and indoor RH; otherwise the earlier 0.005 lb/lb difference, listed as an assumption. |
| Exhaust | Toilet space types added; rate per fixture. No recirculation from toilets. |
| Duct friction | One relation everywhere: f = 0.109136 Q^1.9 / De^5.02. Reported friction is the actual value. |
| Static pressure | Losses are summed along the real path unit to terminal, with actual friction. Return is its own path. Balancing uses the real loss of each path. |
| Unit scoring | Installed capacity above 125 % of the load is a warning and lowers the score. |
| Air distribution | Room polygon converted from pixels to feet, and back when applied. Outdoor air comes from the space type and Voz, no fixed floor. |
| Validation | Mass balance, ESP, equipment status and delivered outdoor air are evaluated, not fixed to PASS. |
| DXF reader | Leading blank lines and stray lines no longer shift code/value pairing. |
| Agent sheet | Agent symbols use the sheet scale; the builder rejects a zero scale. |
| Canvas | Labels have a constant screen size and go through one placement pass; a label that cannot be placed without overlap is hidden until zoomed in. |

## Phase 2: drawing engine

* New entity kinds `dimension` and `hatch`, drawn by the DXF writer as AutoCAD `DIMENSION` (with its `*D` block, style `FP-MEP`) and `HATCH`, and expanded to simple lines for the on-screen preview.
* `ctb` module writes `MEP-MONO.ctb`; every paper layout names it. All colours plot black; lineweight comes from the layer.
* Text widths come from the Arial width table (`textMetrics.ts`); table cells, title-block text and dimension text are fitted so that they do not overlap.

## Limits stated to the user
The load is a preliminary peak estimate, not an hourly simulation. A licensed engineer has to check results before issue. Files have to be opened in AutoCAD once before sale.
