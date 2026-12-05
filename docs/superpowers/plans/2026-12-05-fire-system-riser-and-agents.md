# Plan: sub-projects 4 (system riser and pressure zones) and 5 (FM-200 / CO2)

**Specs:**
- `docs/superpowers/specs/2026-12-05-fire-system-riser-and-pressure-zones-design.md`
- `docs/superpowers/specs/2026-12-05-fire-gaseous-agents-design.md`

**Contract:**
- `engine/fireProtection/riser/riserTypes.ts` and `engine/fireProtection/agent/agentTypes.ts`;
- the `fireProjectTypes.ts` changes:
  - `generated.riser: SystemRiser | null`
  - `Level.generated.agents`
  - `Room.agentOverrides`
  - `RoomTypeDef.normallyOccupied`
  - the layers `FP-STANDPIPE` and `FP-AGENT`

**Red tests:** `engine/__tests__/fireSystemRiser.test.ts` and `engine/__tests__/fireAgents.test.ts`. Run each with `npx tsx <file>`.

## Task 1: SP4 engine (Sonnet)

1. **`fireProtectionEngine.ts`:** export `systemDemandFor(input)`, which returns `{ input, demand, standpipe }`. It is the demand half of `designFireProtectionSystem` (standpipe hydraulics, derived sprinkler riser, `calculateSystemDemand`). `designFireProtectionSystem` uses it, and the results stay identical.
2. **`riser/systemRiser.ts`:**
   - `generateSystemRiser(p)` follows the spec's pressure model and the 3-step PRV avoidance.
   - Zone demand runs use `zoneInput(full, levelIds)` and are memoised by (first, last) level index.
   - `riserProjectFinishedHook` writes `generated: { riser, stale: false }`.
3. **`riser/riserPlanOverlay.ts`:** `riserPlanOverlay(p, levelId)`, drawn only while the riser is fresh. Its texts:
   - `SP ST-1 4" · Low zone`
   - `XR BP-2`, dashed
   - `T&D 2"`, on FP-PIPE-DRAIN
   - `ROOF OUTLET`
   - `PRV 175`
4. **`drawing/sheetSystemRiser.ts`:**
   - `systemRiserSheetData(p)` returns null unless the riser is fresh.
   - `drawSystemRiserSheet(ctx, data)` draws FP-108.
   - `DrawingExtras.systemRiser` is added, and `generateFireDrawings` draws the sheet.

## Task 2: SP5 engine (Sonnet, in parallel with Task 1)

1. **`agent/agentDesign.ts`:**
   - `altitudeFactor`, `hfc227eaSpecificVolume`, `designAgentRoom`, `generateLevelAgents`, `agentFloorFinishedHook` and `projectAgentDesigns` (fresh owner designs, copied per covered level).
   - The hook writes `generated: { ...l.generated, agents, stale: false }`.
2. **`agent/agentOverlay.ts`:** `agentOverlay(p, levelId)`.
3. **Model and file:**
   - `RoomPatch.agentOverrides` (it does not mark heads stale);
   - `projectFile` fills `generated.agents ?? null`;
   - `createLevel` defaults (already done).
4. **`sprinklerPlanData`:** also covers owner levels that have fresh agents but no piping, and merges `agentOverlay`.
5. **`drawing/sheetAgentSchedule.ts`:** FP-109. `DrawingExtras.agentSchedule: AgentRoomDesign[]`.

## Task 3: UI (Sonnet, after 1 and 2)

- **Store:**
  - register `riserProjectFinishedHook` and `agentFloorFinishedHook` once;
  - the drawing extras carry `systemRiser` and `agentSchedule`;
  - hide `REPLACED_ENGINE_CHECK_IDS` while the riser is fresh.
- **Tabs:**
  - System Check: `SystemCheckPanel`, test ids `syscheck-*`.
  - Agents: `AgentPanel`, test ids `agent-room-*`.
- **Level canvas:** draws `riserPlanOverlay` and `agentOverlay`. `floorLayers` gets toggles for FP-STANDPIPE and FP-AGENT.
- **Room properties:** agent overrides (occupied, min and max temperature, concentration, fire class) when protection is fm200 or co2.
- **Calc report:** sections for the system riser and the agents, when they are present.

## Task 4: review and e2e (Opus)

- typecheck, all fire tests, `electron-vite build`;
- Playwright: fixture → Project finished → System Check tab, FP-108; L1 → Agents tab, FP-109; no console errors;
- push, and update the PR body.
