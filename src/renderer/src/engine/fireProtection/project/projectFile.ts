import { readPricing } from '../../pricing/servicePricing';
import type { FireProject, RectPlacement } from './fireProjectTypes';
import { ptsToFlat, rectToPts } from './pumpRoomGeometry';
import { FireProjectError, defaultRoutingSettings } from './fireProjectModel';

export const FIRE_PROJECT_FILE_EXTENSION = 'mepfire';

export function serializeFireProject(p: FireProject): string {
  return JSON.stringify(p, null, 2);
}

export function parseFireProjectFile(text: string): FireProject {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new FireProjectError('Not a fire project file (the content is not valid JSON)');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new FireProjectError('Not a fire project file (expected a JSON object)');
  }
  const o = data as Record<string, unknown>;
  if (typeof o.schemaVersion !== 'number') {
    throw new FireProjectError('Not a fire project file (schemaVersion is missing)');
  }
  if (o.schemaVersion > 1) {
    throw new FireProjectError('This project file was saved by a newer version of the app. Update the app to open it.');
  }
  if (!Array.isArray(o.levels)) {
    throw new FireProjectError('Project file is damaged: levels are missing');
  }
  return withDefaults(o);
}

/** Level `generated` block with the sub-project 5 `agents` default (key order floorPiping, agents, stale). */
function withGenerated(g: unknown): Record<string, unknown> {
  const o = (typeof g === 'object' && g !== null ? g : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { floorPiping: null, agents: null, ...o };
  out.agents = o.agents ?? null;
  return out;
}

/** Files from sub-project 1 have no tank / pump room rect: fill the defaults in createFireProject's key order. */
function withDefaults(o: Record<string, unknown>): FireProject {
  const pr = (typeof o.pumpRoom === 'object' && o.pumpRoom !== null ? o.pumpRoom : {}) as Record<string, unknown>;
  const { levelId, rect, clearHeightM, tankWall, mirror, systems, drawing, alignment, roomPolygon, tankWallEdge, layoutPose, overrides, ...prRest } = pr;
  const levelsIn = (Array.isArray(o.levels) ? o.levels : []) as { id?: string; drawing?: { metresPerUnit?: number } | null }[];
  const mpuOf = (id: unknown): number => levelsIn.find((l) => l.id === id)?.drawing?.metresPerUnit ?? 0.001;
  // sub-project 9: a pump room drawn as a rectangle becomes a 4-point polygon in the same corner order
  const polygonFromRect = (r: unknown, id: unknown): number[] => ptsToFlat(rectToPts(r as RectPlacement, mpuOf(id)));
  const pumpRoom = {
    levelId: levelId ?? null,
    rect: rect ?? null,
    clearHeightM: clearHeightM ?? null,
    tankWall: tankWall ?? 'auto',
    mirror: mirror ?? false,
    systems: systems ?? [],
    drawing: drawing ?? null,
    alignment: alignment ?? null,
    roomPolygon: roomPolygon ?? (rect && levelId ? polygonFromRect(rect, levelId) : null),
    tankWallEdge: tankWallEdge ?? tankWall ?? 'auto',
    layoutPose: layoutPose ?? null,
    overrides: overrides ?? {},
    ...prRest
  };
  const { schemaVersion, info, building, settings, pumpRoom: _pr, tank: tank0, levels, status, generated, ...rest } = o;
  const tank = tank0 && typeof tank0 === 'object' && !('polygon' in tank0)
    ? { ...(tank0 as Record<string, unknown>), polygon: polygonFromRect((tank0 as Record<string, unknown>).rect, (tank0 as Record<string, unknown>).levelId), onPumpRoomDrawing: false }
    : tank0;
  const lv = (levels as Record<string, unknown>[]).map((l) => ({
    ...l,
    riser: l.riser ?? null,
    generated: withGenerated(l.generated),
    rooms: ((l.rooms as Record<string, unknown>[] | undefined) ?? []).map((r) => ({ ...r, sprinklers: r.sprinklers ?? [] })),
    noGoAreas: l.noGoAreas ?? []
  }));
  const { routing, ...rest2 } = rest;
  const rt = (typeof routing === 'object' && routing !== null ? routing : {}) as Record<string, unknown>;
  const dr = defaultRoutingSettings();
  const routingOut = { obstacleLayers: rt.obstacleLayers ?? dr.obstacleLayers, clearanceM: rt.clearanceM ?? dr.clearanceM, ...rt };
  return { schemaVersion, info, building, settings, pumpRoom, tank: tank ?? null, levels: lv, status, generated, routing: routingOut, fdc: (rest2 as Record<string, unknown>).fdc ?? null, ...rest2, ...(rest2.pricing !== undefined ? { pricing: readPricing(rest2.pricing) } : {}) } as unknown as FireProject;
}
