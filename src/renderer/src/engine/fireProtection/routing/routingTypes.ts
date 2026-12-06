/**
 * Sub-project 7 contract — obstacles for the pipe router.
 * Spec: docs/superpowers/specs/2026-12-05-fire-routing-obstacles-and-valve-hookups-design.md §1.
 * Polygons are flat [x0, y0, x1, y1, …] in the owner level's drawing units.
 */
export type ObstacleKind = 'stair' | 'shaft' | 'lift' | 'electrical' | 'agent-room' | 'layer' | 'no-go';

export interface Obstacle {
  id: string;
  kind: ObstacleKind;
  /** Already grown by the project's routing clearance. */
  polygon: number[];
  /** Hard obstacles are never crossed; soft ones cost × 4. */
  hard: boolean;
  /** Shown in the checks. */
  reason: string;
}
