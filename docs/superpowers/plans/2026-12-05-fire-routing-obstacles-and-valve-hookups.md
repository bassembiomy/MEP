# Plan: sub-project 7 (routing around obstacles, zone control valve trim, feed main and FDC)

**Spec:** `docs/superpowers/specs/2026-12-05-fire-routing-obstacles-and-valve-hookups-design.md`

**Red test:** `engine/__tests__/fireRouting.test.ts`. The existing `fireFloorNetwork.test.ts` spine assertions are updated to `mainRoute`, keeping their intent: the main runs on the corridor centreline and reaches the feed.

## Task A (Sonnet): obstacles, router, floor tree, trim
- Project model and file:
  - `routing` and `noGoAreas`, with `setRoutingSettings`, `addNoGoArea` and `removeNoGoArea`;
  - the room type `lift`;
  - the defaults round-trip through the project file.
- `routing/obstacles.ts` and `routing/orthoRouter.ts`.
- `floor/floorNetwork.ts`: a routed tree, with `mainRoute` replacing `spine`, and the checks `floor-route` and `floor-obstacles`.
- `floor/valveTrim.ts`: `FloorSystemPiping.trim`, drawn by `floorPipingOverlay`.

## Task B (Sonnet): feed main, FDC, standpipe offsets, FP-202
- `routing/feedMain.ts` inside `generateSystemRiser` (`SystemRiser.feedMain`), with `p.fdc` and `setFdc`.
- `routing/feedMainOverlay.ts`, on the new layers `FP-FEED` and `FP-OBST`.
- `StandpipeStack.offsets`.
- `drawing/sheetValveDetails.ts` (FP-202), added to `generateFireDrawings` when `systemRiser` is present.
- Sprinkler plan sheets and `levelModelDrawing` include the feed overlay.

## Task C (Sonnet): UI
- Project tab: obstacle layers and clearance.
- Level canvas: the no-go tool and the FDC tool; layer toggles for `FP-OBST` and `FP-FEED`.
- System Check tab: the feed checks.

## Task D (Opus): review, e2e, push, PR body
