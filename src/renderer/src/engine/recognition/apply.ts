import { matchRoomTypeByLabel } from '../fireProtection/project/roomTypes';
import { ROOM_KINDS } from './kinds';
import type { FoundRoom } from './rooms';

/** Rooms and stairs for a level of the fire project. */
export function toFire(rooms: readonly FoundRoom[]): { rooms: { polygon: number[]; name: string; roomTypeId: string }[]; stairs: number[][] } {
  // a kitchen inside a dwelling is part of the light hazard dwelling, a kitchen elsewhere is a commercial one
  const home = rooms.some((r) => r.kind === 'bedroom');
  return {
    stairs: rooms.filter((r) => r.kind === 'stair').map((r) => r.polygon),
    rooms: rooms.filter((r) => r.kind !== 'stair').map((r) => ({
      polygon: r.polygon,
      name: r.name,
      roomTypeId: r.kind === 'other' ? matchRoomTypeByLabel(r.name)?.id ?? 'custom' : home && r.kind === 'kitchen' ? 'residential' : ROOM_KINDS[r.kind].fire ?? 'custom'
    }))
  };
}

/** Rooms for a level of the HVAC project. */
export const toHvac = (rooms: readonly FoundRoom[]): { points: number[]; name: string; spaceTypeId: string }[] =>
  rooms.map((r) => ({ points: r.polygon, name: r.name, spaceTypeId: ROOM_KINDS[r.kind].hvac ?? (r.kind === 'bathroom' ? 'toilet-private' : r.kind === 'kitchen' ? 'breakroom' : 'office') }));
