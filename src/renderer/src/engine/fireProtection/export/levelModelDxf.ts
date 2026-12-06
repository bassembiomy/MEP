/**
 * Per-level model DXF (sub-project 6): the fire layers of one level in the architect's own coordinates and units,
 * with the architectural drawing as an optional grey background (A-BKGD-*). Spec:
 * docs/superpowers/specs/2026-12-05-fire-cad-bim-export-design.md
 *
 * Coordinates are the level's DRAWING UNITS, unchanged (no scaling, no shift). Covered (typical) levels export their
 * owner's drawing and content: the overlay generators already resolve covered levels through resolveLevel().
 * Pair the result with `writeDxf(drawing, { ltScale: 0.001 / metresPerUnit })`.
 */
import { agentOverlay } from '../agent/agentOverlay';
import { cleanName } from '../drawing/dxfWriter';
import { usedBlocks } from '../drawing/drawingBuilder';
import type { DrawEntity, Drawing, LayerDef } from '../drawing/drawingTypes';
import type { FireDesignResult } from '../fpTypes';
import { extinguisherOverlay } from '../floor/extinguisherLayout';
import { floorPipingOverlay } from '../floor/floorPipingOverlay';
import { resolveLevel } from '../project/fireProjectModel';
import { pumpRoomOverlay } from '../project/pumpRoomPlacement';
import type { FireProject, Id, LevelDrawing, OverlayPrimitive } from '../project/fireProjectTypes';
import { alignAngleDeg, alignInverse, alignScale } from '../project/pumpRoomGeometry';
import { findRoomType } from '../project/roomTypes';
import { riserPlanOverlay } from '../riser/riserPlanOverlay';
import { feedMainOverlay } from '../routing/feedMainOverlay';
import { obstacleOverlay } from '../routing/obstacleOverlay';

const DEFAULT_TEXT_M = 0.25;

const PROTECTION_LABEL: Record<string, string> = {
  sprinkler: 'Sprinkler',
  'clean-agent-fm200': 'FM-200',
  co2: 'CO2',
  none: 'Unprotected'
};

const FP_COLOURS: Record<string, number> = {
  'FP-SPKR': 1,
  'FP-PIPE-MAIN': 1,
  'FP-PIPE-BRANCH': 1,
  'FP-STANDPIPE': 5,
  'FP-AGENT': 6,
  'FP-EXT': 1,
  'FP-EXT-GAP': 1,
  'FP-FEED': 1,
  'FP-OBST': 8,
  'FP-ROOM': 3,
  'FP-PIPE-DRAIN': 4,
  'FP-EQUIP': 2,
  'FP-VALVE': 2
};

function layerDef(name: string): LayerDef {
  const bkgd = name.startsWith('A-BKGD-');
  return {
    name,
    color: bkgd ? 8 : (FP_COLOURS[name] ?? 7),
    linetype: 'CONTINUOUS',
    lineweightMm: bkgd ? 0.13 : 0.25,
    description: bkgd ? 'Architectural background (from the level drawing)' : 'Fire protection'
  };
}

/** Polygon area centroid (flat [x0, y0, …]); falls back to the vertex mean for degenerate polygons. */
function centroid(poly: number[]): { x: number; y: number } {
  const n = poly.length / 2;
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const f = poly[2 * i] * poly[2 * j + 1] - poly[2 * j] * poly[2 * i + 1];
    a += f;
    cx += (poly[2 * i] + poly[2 * j]) * f;
    cy += (poly[2 * i + 1] + poly[2 * j + 1]) * f;
  }
  if (Math.abs(a) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += poly[2 * i];
      sy += poly[2 * i + 1];
    }
    return { x: sx / n, y: sy / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

function pairs(flat: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** Overlay primitive → drawing entities (spec "Primitive mapping"). */
function overlayEntities(o: OverlayPrimitive, textHeightU: number, mpu: number): DrawEntity[] {
  const layer = o.layer;
  const linetype = o.dashed ? ('DASHED' as const) : undefined;
  const lt = linetype ? { linetype } : {};
  switch (o.kind) {
    case 'line':
    case 'polyline': {
      const pts = pairs(o.points ?? []);
      return pts.length >= 2 ? [{ kind: 'polyline', layer, points: pts, closed: false, ...lt }] : [];
    }
    case 'polygon': {
      const pts = pairs(o.points ?? []);
      return pts.length >= 3 ? [{ kind: 'polyline', layer, points: pts, closed: true, ...lt }] : [];
    }
    case 'circle':
      return o.center && (o.radius ?? 0) > 0 ? [{ kind: 'circle', layer, cx: o.center.x, cy: o.center.y, r: o.radius as number, ...lt }] : [];
    case 'symbol': // library block at its real size: block unit = sizeM metres = sizeM / mpu drawing units
      return o.center && o.block && (o.sizeM ?? 0) > 0
        ? [{ kind: 'insert', layer, block: o.block, x: o.center.x, y: o.center.y, rotationDeg: o.rotationDeg ?? 0, scale: (o.sizeM as number) / mpu, attrs: { ...(o.attrs ?? {}) } }]
        : [];
    case 'text':
      return o.center && o.text
        ? [{ kind: 'text', layer, x: o.center.x, y: o.center.y, height: o.height && o.height > 0 ? o.height : textHeightU, text: o.text, rotationDeg: 0, align: 'center', vAlign: 'middle' }]
        : [];
  }
}

const finite = (...v: (number | undefined)[]): boolean => v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** The architectural drawing as grey background entities on A-BKGD-<layer>. */
function backgroundEntities(source: LevelDrawing['entities'], textU: number): DrawEntity[] {
  const entities: DrawEntity[] = [];
  for (const e of source) {
    const layer = cleanName(`A-BKGD-${cleanName(e.layer || '0')}`);
    switch (e.type) {
      case 'LINE':
        if (finite(e.x, e.y, e.points?.[0], e.points?.[1])) {
          entities.push({ kind: 'polyline', layer, points: [[e.x as number, e.y as number], [e.points![0], e.points![1]]], closed: false });
        }
        break;
      case 'LWPOLYLINE':
      case 'POLYLINE': {
        const pts = pairs(e.points ?? []).filter(([x, y]) => finite(x, y));
        if (pts.length >= 2) entities.push({ kind: 'polyline', layer, points: pts, closed: false });
        break;
      }
      case 'CIRCLE':
      case 'ARC': // the importer keeps no arc angles: an arc is exported as its full circle
        if (finite(e.x, e.y, e.radius) && (e.radius as number) > 0) {
          entities.push({ kind: 'circle', layer, cx: e.x as number, cy: e.y as number, r: e.radius as number });
        }
        break;
      case 'TEXT':
      case 'MTEXT':
        if (finite(e.x, e.y) && e.text) {
          entities.push({ kind: 'text', layer, x: e.x as number, y: e.y as number, height: textU, text: e.text, rotationDeg: 0, align: 'left', vAlign: 'baseline' });
        }
        break;
    }
  }
  return entities;
}

export function levelModelDrawing(
  p: FireProject,
  levelId: Id,
  opts: { background: boolean; fireResult?: FireDesignResult | null }
): Drawing {
  const rl = resolveLevel(p, levelId);
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const textU = DEFAULT_TEXT_M / mpu;
  const entities: DrawEntity[] = [];

  // ── architectural background
  if (opts.background && rl.drawing) entities.push(...backgroundEntities(rl.drawing.entities, textU));

  // ── rooms and stair areas (FP-ROOM)
  for (const r of rl.rooms) {
    if (r.polygon.length < 6) continue;
    entities.push({ kind: 'polyline', layer: 'FP-ROOM', points: pairs(r.polygon), closed: true });
    const c = centroid(r.polygon);
    const type = findRoomType(r.roomTypeId)?.label ?? r.roomTypeId;
    entities.push({
      kind: 'text',
      layer: 'FP-ROOM',
      x: c.x,
      y: c.y,
      height: textU,
      text: `${r.name} / ${type} / ${PROTECTION_LABEL[r.protection] ?? r.protection}`,
      rotationDeg: 0,
      align: 'center',
      vAlign: 'middle'
    });
  }
  for (const s of rl.stairAreas) {
    if (s.polygon.length < 6) continue;
    entities.push({ kind: 'polyline', layer: 'FP-ROOM', points: pairs(s.polygon), closed: true });
    const c = centroid(s.polygon);
    entities.push({ kind: 'text', layer: 'FP-ROOM', x: c.x, y: c.y, height: textU, text: `STAIR ${s.tag}`, rotationDeg: 0, align: 'center', vAlign: 'middle' });
  }

  // ── generated overlays
  const prims: OverlayPrimitive[] = [];
  const safe = (fn: () => OverlayPrimitive[]): void => {
    try {
      prims.push(...fn());
    } catch {
      /* an overlay that cannot be built is left out, as on the level canvas */
    }
  };
  safe(() => floorPipingOverlay(p, levelId));
  safe(() => riserPlanOverlay(p, levelId));
  safe(() => agentOverlay(p, levelId));
  safe(() => extinguisherOverlay(p, levelId));
  safe(() => feedMainOverlay(p, levelId));
  safe(() => obstacleOverlay(p, levelId));
  if (opts.fireResult && (p.pumpRoom.rect || p.tank)) {
    const result = opts.fireResult;
    safe(() => pumpRoomOverlay(p, result).filter((o) => o.levelId === levelId));
  }
  for (const o of prims) entities.push(...overlayEntities(o, textU, mpu));

  // ── layers actually used (cleaned names, in first-use order)
  const layers: LayerDef[] = [];
  const seen = new Set<string>();
  for (const e of entities) {
    const n = cleanName(e.layer);
    if (seen.has(n)) continue;
    seen.add(n);
    layers.push(layerDef(n));
  }
  for (const e of entities) e.layer = cleanName(e.layer);

  const title = rl.level.typicalOf !== null ? `${rl.level.name} (typical of ${owner.name})` : rl.level.name;
  return { title, layers, entities, sheets: [], blocks: usedBlocks(entities) };
}

/**
 * The pump room's own drawing as a model DXF (sub-project 9): the architect's enlarged plan as grey A-BKGD background
 * plus the laid out pump room (FP-ROOM, FP-EQUIP, pipes, valves as library blocks, tank), in the coordinates and units of
 * that drawing (the level overlay mapped back through the inverse of the 2-point alignment). Null without a pump room drawing.
 */
export function pumpRoomModelDrawing(p: FireProject, fireResult: FireDesignResult | null): Drawing | null {
  const src = p.pumpRoom.drawing;
  const levelId = p.pumpRoom.levelId;
  if (!src) return null;
  const mpu = src.metresPerUnit || 0.001;
  const textU = DEFAULT_TEXT_M / mpu;
  const entities: DrawEntity[] = backgroundEntities(src.entities, textU);
  if (fireResult && levelId && p.pumpRoom.roomPolygon) {
    const inv = alignInverse(p.pumpRoom.alignment);
    const k = alignScale(p.pumpRoom.alignment) || 1;
    const rot = alignAngleDeg(p.pumpRoom.alignment);
    const back = (flat: number[] | undefined): number[] | undefined => flat && pairs(flat).flatMap(([x, y]) => inv([x, y]));
    let prims: OverlayPrimitive[] = [];
    try {
      prims = pumpRoomOverlay(p, fireResult).filter((o) => o.levelId === levelId);
    } catch {
      prims = [];
    }
    for (const o of prims) {
      const c = o.center ? inv([o.center.x, o.center.y]) : undefined;
      entities.push(
        ...overlayEntities(
          {
            ...o,
            points: back(o.points),
            ...(c ? { center: { x: c[0], y: c[1] } } : {}),
            ...(o.radius !== undefined ? { radius: o.radius / k } : {}),
            ...(o.height !== undefined ? { height: o.height / k } : {}),
            ...(o.kind === 'symbol' ? { rotationDeg: (o.rotationDeg ?? 0) - rot } : {})
          },
          textU,
          mpu
        )
      );
    }
  }
  const layers: LayerDef[] = [];
  const seen = new Set<string>();
  for (const e of entities) {
    const n = cleanName(e.layer);
    if (seen.has(n)) continue;
    seen.add(n);
    layers.push(layerDef(n));
  }
  for (const e of entities) e.layer = cleanName(e.layer);
  return { title: `Pump room (${src.fileName})`, layers, entities, sheets: [], blocks: usedBlocks(entities) };
}
