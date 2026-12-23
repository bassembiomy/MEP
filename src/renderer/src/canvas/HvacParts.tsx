/** Ducts, air devices and units on the HVAC canvas: the same parts, at the same real size, as on the drawing sheets. */
import React, { useMemo } from 'react';
import { Group, Rect, Shape } from 'react-konva';
import type { Context } from 'konva/lib/Context';
import type { ProjectMetadata, Zone } from '../store/projectStore';
import type { Pt } from '../engine/ducts/ductGeometry';
import { mmPerPixel, partWidth, symbolPaths, zoneDuctGeometry } from '../engine/hvacDrawing/components';

const COLORS = { supply: '#22d3ee', return: '#e879f9', flex: '#4ade80', damper: '#f87171', centre: '#a3a3a3', joint: '#94a3b8' } as const;

interface DuctsProps {
  zone: Zone;
  project: ProjectMetadata;
  stageScale: number;
  showDucts: boolean;
  showCentres: boolean;
  /** Joints, vanes, ribs and dampers; left out when zoomed far out. */
  detailed: boolean;
}

export const ZoneDucts = React.memo(function ZoneDucts({ zone, project, stageScale, showDucts, showCentres, detailed }: DuctsProps): React.JSX.Element | null {
  const k = mmPerPixel(project);
  const g = useMemo(() => zoneDuctGeometry(zone, project, (x, y) => [x * k, y * k]), [zone, project, k]);
  if (!g.pieces.length) return null;

  const px = 1 / stageScale;
  const draw = (ctx: Context): void => {
    const trace = (points: readonly Pt[], close = false): void => {
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x / k, y / k) : ctx.moveTo(x / k, y / k)));
      if (close) ctx.closePath();
    };
    const stroke = (lines: readonly (readonly Pt[])[], color: string, width: number, dash: number[] = []): void => {
      if (!lines.length) return;
      ctx.beginPath();
      lines.forEach((l) => trace(l));
      ctx.setLineDash(dash);
      ctx.setAttr('strokeStyle', color);
      ctx.setAttr('lineWidth', width * px);
      ctx.stroke();
    };
    if (showDucts) {
      for (const service of ['return', 'supply'] as const) {
        const own = g.pieces.filter((p) => p.service === service);
        const soft = own.filter((p) => p.kind === 'flex' || p.kind === 'connector');
        const metal = own.filter((p) => !soft.includes(p));
        for (const [list, color] of [[metal, COLORS[service]], [soft, COLORS.flex]] as const) {
          ctx.beginPath();
          list.forEach((p) => trace(p.outline, true));
          ctx.setAttr('fillStyle', `${color}24`);
          ctx.fill();
          if (detailed) stroke(list.flatMap((p) => p.detail), list === soft ? color : COLORS.joint, 0.7);
          stroke(list.flatMap((p) => p.walls), color, 1.5);
        }
      }
      if (detailed) {
        // damper blade, its frame and the locking handle
        const lines = g.dampers.flatMap((d): Pt[][] => {
          const at = (a: number, b: number): Pt => [d.x + (d.dir[0] * a - d.dir[1] * b) * d.widthMm, d.y + (d.dir[1] * a + d.dir[0] * b) * d.widthMm];
          return [[at(-0.14, -0.46), at(0.14, 0.46)], [at(-0.16, -0.55), at(-0.16, 0.55)], [at(0.16, -0.55), at(0.16, 0.55)], [at(0, 0.5), at(0, 0.72), at(0.16, 0.72)]];
        });
        stroke(lines, COLORS.damper, 1.2);
        // flow arrows on straight duct long enough for one
        const arrows = g.pieces.filter((p) => p.kind === 'straight' && p.lengthMm > 3 * p.widthMm).map((p): Pt[] => {
          const [a, b, c, d] = p.outline;
          const s = p.service === 'supply' ? 1 : -1;
          const mid: Pt = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4];
          const u: Pt = [((b[0] - a[0]) / p.lengthMm) * s, ((b[1] - a[1]) / p.lengthMm) * s];
          const w = p.widthMm * 0.3;
          return [[mid[0] - u[0] * w - u[1] * w, mid[1] - u[1] * w + u[0] * w], mid, [mid[0] - u[0] * w + u[1] * w, mid[1] - u[1] * w - u[0] * w]];
        });
        stroke(arrows, '#ffffff', 1.2);
      }
    }
    if (showCentres) stroke(g.centres.map((c) => c.points), COLORS.centre, 0.8, [8 * px, 3 * px, 2 * px, 3 * px]);
    ctx.setLineDash([]);
  };
  return <Shape listening={false} sceneFunc={draw} />;
});

interface PartProps {
  block: string;
  /** Real width in mm. */
  widthMm: number;
  ratio?: number;
  /** Counter-clockwise on the sheet. */
  turn?: number;
  project: ProjectMetadata;
  stageScale: number;
  color: string;
  dash?: boolean;
}

/** A block of the drawing sheets at its real size; it never gets smaller than a few screen pixels. */
export const PartSymbol = React.memo(function PartSymbol({ block, widthMm, ratio = 1, turn = 0, project, stageScale, color, dash }: PartProps): React.JSX.Element {
  const w = partWidth(widthMm, project, stageScale);
  const paths = useMemo(() => symbolPaths(block, w, turn), [block, w, turn]);
  const px = 1 / stageScale;
  const fine = w * stageScale > 14;
  return (
    <Group>
      <Rect width={w} height={w * ratio} offsetX={w / 2} offsetY={(w * ratio) / 2} rotation={-turn} fill={`${color}26`} />
      <Shape
        listening={false}
        sceneFunc={(ctx) => {
          ctx.setAttr('strokeStyle', color);
          if (dash) ctx.setLineDash([4 * px, 3 * px]);
          paths.slice(0, fine ? undefined : 1).forEach((p, i) => {
            if (i < 2) {
              if (i) ctx.stroke();
              ctx.beginPath();
              ctx.setAttr('lineWidth', (i ? 0.7 : 1.5) * px);
            }
            for (let j = 0; j < p.points.length; j += 2) {
              if (j) ctx.lineTo(p.points[j], p.points[j + 1]);
              else ctx.moveTo(p.points[j], p.points[j + 1]);
            }
            if (p.closed) ctx.closePath();
          });
          ctx.stroke();
          ctx.setLineDash([]);
        }}
      />
    </Group>
  );
});
