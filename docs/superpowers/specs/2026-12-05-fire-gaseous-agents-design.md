# Sub-project 5: FM-200 (NFPA 2001) and CO2 (NFPA 12) total flooding design

Date: 2026-12-05. It depends on sub-project 1 (rooms, protection kinds, the fm200 and co2 systems) and on sub-project 3 (Floor finished hook, plan sheets).

## Goal

Each room whose protection is `clean-agent-fm200` or `co2` gets a total-flooding design when its level is finished. Per room:

- agent quantity, design concentration and safety checks;
- cylinders;
- nozzles placed on the room;
- estimated pipe sizes.

The design is drawn on the level and on the plan sheet. It is listed in an **Agents** tab and on a schedule sheet. Every design carries "Final pipe sizes, nozzle orifices and discharge time must be verified with the manufacturer's listed flow calculation" as a `warn` check. That was the user's choice.

## Standards

- **NFPA 2001-2018** (HFC-227ea / FM-200):
  - §5.4.2: design concentrations.
    - Class A = EC × 1.2.
    - Class B = EC × 1.3.
    - Class C = Class A EC × 1.35.
  - §5.5.1: flooding quantity `W = V/S × C/(100 − C)`, with `S = 0.1269 + 0.000513 T` m³/kg (T in °C).
  - §5.5.3.3: altitude correction table.
  - §1.5.1.2: occupied spaces.
    - NOAEL 9.0 %: unrestricted.
    - LOAEL 10.5 %: egress within 5 minutes.
  - §5.7.1.2: 95 % of the agent discharged in ≤ 10 s.
  - §5.6: hold time 10 min; enclosure integrity per Annex C.
  - Fill density ≤ 1.15 kg/L, superpressurised to 25 bar.
- **NFPA 12-2018** (CO2):
  - §5.3, Table 5.3.3: surface fires. The volume factor sets the base 34 % concentration, and the material conversion factor applies above 34 %.
  - §5.4, Table 5.4.2.1: deep-seated fires.
  - §5.3.5: altitude correction.
  - Discharge time:
    - surface fires: within 1 minute;
    - deep-seated fires: 30 % within 2 minutes and design concentration within 7 minutes.
  - §4.3, personnel safety:
    - total flooding CO2 must not be used in normally occupied enclosures;
    - normally unoccupied enclosures need a lockout valve, a pneumatic pre-discharge time delay of at least 20 s, pre-discharge alarms, an odorizer and warning signs.

## Inputs per room

- **Volume** = polygon area × ceiling height. Room ceiling height is used.
- **Overrides** (optional `Room.agentOverrides`):
  - `minTempC` (default 20) and `maxTempC` (default 30);
  - `designConcentrationPct`. It may only be higher than the NFPA minimum;
  - `normallyOccupied` (default from the room type, new `RoomTypeDef.normallyOccupied`);
  - `fireClass` (FM-200).
- **Altitude:** `project.settings.siteElevationFt` × 0.3048, interpolated in the correction table:

  | Altitude (m) | −920 | −610 | −305 | 0 | 305 | 610 | 915 | 1220 | 1525 | 1830 | 2135 | 2440 | 2745 | 3050 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Factor | 1.11 | 1.07 | 1.04 | 1.00 | 0.96 | 0.93 | 0.89 | 0.86 | 0.82 | 0.78 | 0.75 | 0.72 | 0.69 | 0.66 |

  Below the first point the factor is 1.11; above the last point it is 0.66.

## FM-200

- **Fire class:** override, else C when the room type is `classC`, else A.
  - Extinguishing concentrations for HFC-227ea: EC_A = 5.2 %, EC_B (heptane) = 6.7 %.
  - Minimum design concentrations, rounded to 0.1:
    - A = 6.2 (6.24 → 6.2; the listing practice of 6.25 is noted);
    - B = 8.7;
    - C = 7.0.
- **Quantity:** `W = CF × V / S(Tmin) × C/(100 − C)`, in kg, rounded up to 0.1.
- **Maximum concentration** at `Tmax` with the supplied agent: `x = (Wsupplied / CF) × S(Tmax) / V`, `Cmax = 100 x / (1 + x)`.
- **Cylinders.** Generic nominal sizes are 10, 20, 40, 80, 120 and 180 L, with fill between 0.5 and 1.15 kg/L. The smallest count n wins (a single bank of identical cylinders), then the smallest size whose fill per cylinder `W/n` is within that range. `Wsupplied = n × ceil0.1(W/n)`.
- **Nozzles.** 360° nozzles on a grid in the room frame (`roomFrame`):
  - cell sides ≤ 9.75 m (typical listed coverage; it stays editable in the constants);
  - centred like sprinklers (wall distance = half a cell);
  - tiers = ceil(height / 4.88 m), each tier 0.3 m below the ceiling or below the tier above;
  - a nozzle outside an L-shaped room is dropped;
  - at least one nozzle per tier.
- **Discharge:** design time 10 s. Nozzle flow = W / 10 / N kg/s.
- **Pipes (estimate):**
  - The cylinder bank sits in the room frame corner nearest the nearest stair, inset 0.6 m. If that point is not inside the room, the room centroid is used.
  - The trunk runs from the cylinders to the centreline of the nozzle grid, along u. Branches run perpendicular to each nozzle.
  - Segment flow = the sum of the downstream nozzle flows. The size comes from an estimating table of kg/s per nominal size:

    | Size | ½" | ¾" | 1" | 1¼" | 1½" | 2" | 2½" | 3" | 4" |
    |---|---|---|---|---|---|---|---|---|---|
    | kg/s | 1.2 | 2.3 | 3.6 | 6.4 | 8.6 | 14.1 | 20.4 | 31.8 | 54.5 |

- **Checks:**
  - `agent-quantity` (pass): the calculation.
  - `agent-concentration-safety`:
    - Cmax ≤ NOAEL → pass;
    - Cmax ≤ LOAEL → warn, with 5-minute egress;
    - Cmax > LOAEL → fail if normally occupied, otherwise warn.
  - `agent-cylinders` (pass): fill density in range.
  - `agent-nozzles` (pass): count, tiers and coverage.
  - `agent-discharge` (pass): 10 s, nozzle flow.
  - `agent-enclosure` (pass): integrity test per Annex C, 10-minute hold, pressure relief venting by the manufacturer, HVAC shutdown and dampers, detection with a cross-zoned release, abort and manual release.
  - `agent-flow-calc` (warn).

## CO2

- **Hazard per room type:**
  - generator → surface, diesel, 34 %;
  - transformer → surface, transformer oil, 34 %;
  - electrical, data-center, telecom and control-room → deep-seated, dry electrical, 50 %;
  - archive → deep-seated, record storage, 65 %;
  - any other → surface, 34 %.
- **Surface quantity:** `W = CF × max(V × volumeFactor, minQty) × MCF`. MCF = 1.0 at 34 %. A higher override uses `MCF = ln(1/(1 − C)) / ln(1/(1 − 0.34))`.

  Metric volume factors, NFPA 12 Table 5.3.3(b):

  | Volume (m³) | Volume factor (kg/m³) | Minimum quantity (kg) |
  |---|---|---|
  | ≤ 3.96 | 1.15 | – |
  | ≤ 14.15 | 1.07 | 4.5 |
  | ≤ 45.3 | 1.01 | 15.1 |
  | ≤ 127.4 | 0.90 | 45.4 |
  | ≤ 1415 | 0.80 | 113.5 |
  | above | 0.77 | 1135 |

- **Deep-seated quantity:** `W = CF × V × factor`, at least the table minimum. Factors, NFPA 12 Table 5.4.2.1:

  | Hazard | Concentration | Factor | Minimum |
  |---|---|---|---|
  | Dry electrical, V ≤ 56.6 m³ | 50 % | 1.60 kg/m³ | – |
  | Dry electrical, V > 56.6 m³ | 50 % | 1.33 kg/m³ | 91 kg |
  | Record storage | 65 % | 2.00 kg/m³ | – |

- **Rates:**
  - surface: W per 1 min;
  - deep-seated: `W × ln(1/0.7)/ln(100/(100 − C)) / 2` kg/min (30 % in 2 min); design concentration within 7 min.
- **Cylinders:** 45.4 kg (100 lb) high-pressure, n = ceil(W / 45.4).
  - A connected reserve of n is noted "where required by the AHJ" (§4.6).
  - When W > 2000 kg, a low-pressure tank is suggested in the detail.
- **Nozzles:** same grid with cells ≤ 7.5 m. Tiers every 5.0 m.
- **Pipes (estimate):** same routing. Flow in kg/min per size:

  | Size | ½" | ¾" | 1" | 1¼" | 1½" | 2" | 2½" | 3" | 4" |
  |---|---|---|---|---|---|---|---|---|---|
  | kg/min | 65 | 115 | 205 | 410 | 590 | 1100 | 1700 | 2700 | 4800 |

- **Checks:**
  - `co2-occupancy`: fail when normally occupied (NFPA 12 §4.3), with the detail "use a clean agent (FM-200, NFPA 2001) instead"; otherwise pass, listing the safety features required.
  - `agent-quantity`, `agent-cylinders`, `agent-nozzles`, `agent-discharge`, `agent-enclosure` (openings must be closed or compensated, §5.3.5.1), and `agent-flow-calc` (warn).

## Generated data

- `level.generated.agents: AgentRoomDesign[] | null`, written by `agentFloorFinishedHook` on the owner level for each fm200 or co2 room.
- `designAgentRoom(project, levelId, roomId)` is pure, so it can also be used live.
- Each `AgentRoomDesign` holds:
  - room, level and system;
  - agent, hazard text, fire class or CO2 hazard;
  - area, height and volume;
  - design concentration;
  - S, CF, volume factor, MCF and minimum quantity (when applicable);
  - agent mass, supplied mass and Cmax;
  - NOAEL and LOAEL (FM-200);
  - cylinders `{count, sizeL, fillKgEach, fillDensityKgL, label}` and reserve;
  - nozzles `{id, x, y, tier, elevM}` and nozzle flow;
  - discharge time;
  - cylinder position, pipes `{x1, y1, x2, y2, sizeIn, flow}` and flow units;
  - checks.
- Reopening a level marks `generated.stale`, as it already does today.
- The project file round-trips the designs. Older files open with `agents: null`.
- **Engine input:** the room's agent system does not change the water demand.

## Drawing and UI

- **Overlay** `agentOverlay(p, levelId)` on the new `FP-AGENT` layer:
  - nozzles as circles (r 0.12 m) with an "N" text;
  - the cylinder bank as a rectangle (0.4 m × 0.4 m per cylinder, in a row);
  - pipes as lines with size tags;
  - a label `FM-200 329.3 kg · 2 × 180 L · 7.0 %` (or `CO2 … kg · n × 45 kg`).
  - Drawn while the owner level has fresh agents.
- **Plan sheets FP-111…** also include levels that have agents but no piping, and draw the agent overlay.
- **FP-109 "GASEOUS SUPPRESSION SCHEDULE"** (NTS): one row per room with level, room, agent, volume, concentration, quantity, cylinders, nozzles, discharge time and status. Below the table: notes and the listed-flow-calculation note.
- **Agents tab** (`AgentPanel`, test ids `agent-room-*`): the room table and each room's checks.
- **Room properties:** a small section of agent overrides with `normallyOccupied`, temperatures and concentration, shown when protection is fm200 or co2.

## Out of scope

- Listed flow calculation (manufacturer software).
- Hydraulic flash calculations.
- Inerting concentrations.
- Local-application CO2.
- Raised floor and ceiling void nozzles. These are noted in `agent-nozzles` as "add separate nozzles for voids > 0.3 m".
