/** Room-type table: hazard / protection / ceiling defaults and DXF label matching. */
import type { HazardClass } from '../fpTypes';
import type { RoomTypeDef } from './fireProjectTypes';
import { cleanDxfText } from './levelGeometry';

export const CUSTOM_ROOM_TYPE_ID = 'custom';

export const ROOM_TYPES: RoomTypeDef[] = [
  { id: 'office', label: 'Office', aliases: ['OFFICE', 'OFFICES', 'MEETING', 'CONFERENCE', 'WORKSTATION'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'residential', label: 'Residential / apartment', aliases: ['APARTMENT', 'FLAT', 'BEDROOM', 'LIVING', 'RESIDENTIAL'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 2.8, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'hotel-room', label: 'Hotel room', aliases: ['GUEST ROOM', 'HOTEL ROOM', 'SUITE'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 2.8, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'classroom', label: 'Classroom', aliases: ['CLASSROOM', 'CLASS', 'LECTURE'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 3.2, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'corridor', label: 'Corridor / lobby', aliases: ['CORRIDOR', 'LOBBY', 'FOYER', 'RECEPTION', 'HALL'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'hospital-ward', label: 'Hospital ward', aliases: ['WARD', 'PATIENT'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'restaurant', label: 'Restaurant seating', aliases: ['RESTAURANT', 'DINING', 'CAFE', 'CAFETERIA'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 3.2, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'toilet', label: 'Toilet', aliases: ['TOILET', 'WC', 'W.C.', 'RESTROOM', 'BATHROOM'], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 2.7, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'parking', label: 'Parking garage', aliases: ['PARKING', 'CAR PARK', 'GARAGE'], hazard: 'ordinary-1', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'mechanical', label: 'Mechanical / plant room', aliases: ['MECHANICAL', 'MECH', 'PLANT', 'AHU', 'CHILLER', 'BOILER'], hazard: 'ordinary-1', protection: 'sprinkler', ceilingHeightM: 4.0, classC: false, sensitiveElectronics: false, normallyOccupied: false },
  { id: 'laundry', label: 'Laundry', aliases: ['LAUNDRY'], hazard: 'ordinary-1', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'kitchen', label: 'Kitchen (commercial)', aliases: ['KITCHEN'], hazard: 'ordinary-2', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'electrical', label: 'Electrical room', aliases: ['ELECTRICAL', 'ELEC', 'LV ROOM', 'SWITCHGEAR', 'PANEL ROOM'], hazard: 'ordinary-1', protection: 'sprinkler', ceilingHeightM: 3.5, classC: true, sensitiveElectronics: false, normallyOccupied: false },
  { id: 'bakery', label: 'Bakery', aliases: ['BAKERY'], hazard: 'ordinary-1', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'retail', label: 'Retail / shop', aliases: ['RETAIL', 'SHOP', 'STORE FRONT', 'SHOWROOM'], hazard: 'ordinary-2', protection: 'sprinkler', ceilingHeightM: 3.5, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'storage', label: 'Storage (≤ 3.7 m)', aliases: ['STORAGE', 'STORE', 'STOREROOM', 'WAREHOUSE'], hazard: 'ordinary-2', protection: 'sprinkler', ceilingHeightM: 3.7, classC: false, sensitiveElectronics: false, normallyOccupied: true },
  { id: 'data-center', label: 'Data center / server room', aliases: ['SERVER', 'DATA CENTER', 'DATA CENTRE', 'IT ROOM'], hazard: 'light', protection: 'clean-agent-fm200', ceilingHeightM: 3.0, classC: true, sensitiveElectronics: true, normallyOccupied: true },
  { id: 'telecom', label: 'Telecom room', aliases: ['TELECOM', 'COMMS', 'IDF', 'MDF'], hazard: 'light', protection: 'clean-agent-fm200', ceilingHeightM: 3.0, classC: true, sensitiveElectronics: true, normallyOccupied: false },
  { id: 'control-room', label: 'Control room', aliases: ['CONTROL ROOM', 'BMS', 'SECURITY ROOM'], hazard: 'light', protection: 'clean-agent-fm200', ceilingHeightM: 3.0, classC: true, sensitiveElectronics: true, normallyOccupied: true },
  { id: 'generator', label: 'Generator room', aliases: ['GENERATOR', 'GEN ROOM', 'GENSET'], hazard: 'ordinary-2', protection: 'co2', ceilingHeightM: 4.0, classC: true, sensitiveElectronics: false, normallyOccupied: false },
  { id: 'transformer', label: 'Transformer room', aliases: ['TRANSFORMER', 'XFMR', 'SUBSTATION'], hazard: 'ordinary-2', protection: 'co2', ceilingHeightM: 4.0, classC: true, sensitiveElectronics: false, normallyOccupied: false },
  { id: 'archive', label: 'Archive vault', aliases: ['ARCHIVE', 'RECORDS', 'VAULT'], hazard: 'ordinary-2', protection: 'clean-agent-fm200', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: true, normallyOccupied: true },
  { id: 'shaft', label: 'Shaft / void', aliases: ['SHAFT', 'VOID', 'DUCT', 'RISER'], hazard: 'light', protection: 'none', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: false },
  { id: 'lift', label: 'Lift / elevator hoistway', aliases: ['LIFT', 'ELEVATOR', 'ELEV', 'HOISTWAY'], hazard: 'light', protection: 'none', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: false },
  { id: 'custom', label: 'Custom', aliases: [], hazard: 'light', protection: 'sprinkler', ceilingHeightM: 3.0, classC: false, sensitiveElectronics: false, normallyOccupied: true }
];

export function findRoomType(id: string): RoomTypeDef | undefined {
  return ROOM_TYPES.find((t) => t.id === id);
}

interface AliasEntry {
  alias: string;
  type: RoomTypeDef;
}

const ALIAS_INDEX: AliasEntry[] = ROOM_TYPES.flatMap((type) => type.aliases.map((alias) => ({ alias, type }))).sort(
  (a, b) => b.alias.length - a.alias.length
);

function normalizeLabel(label: string): string {
  return cleanDxfText(label)
    .toUpperCase()
    .replace(/[^A-Z0-9.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whole-word match: the alias is delimited by the string boundary or a space (a trailing '.' is tolerated). */
function containsWords(text: string, alias: string): boolean {
  let from = 0;
  for (;;) {
    const idx = text.indexOf(alias, from);
    if (idx < 0) return false;
    const before = idx === 0 || text[idx - 1] === ' ';
    const end = idx + alias.length;
    const after = end === text.length || text[end] === ' ' || (!alias.endsWith('.') && text[end] === '.');
    if (before && after) return true;
    from = idx + 1;
  }
}

export function matchRoomTypeByLabel(label: string): RoomTypeDef | null {
  const text = normalizeLabel(label);
  if (!text) return null;
  for (const { alias, type } of ALIAS_INDEX) {
    if (containsWords(text, alias)) return type;
  }
  return null;
}

export const HAZARD_ORDER: HazardClass[] = ['light', 'ordinary-1', 'ordinary-2', 'extra-1', 'extra-2'];

export function mostDemandingHazard(h: HazardClass[]): HazardClass | null {
  let best = -1;
  for (const x of h) best = Math.max(best, HAZARD_ORDER.indexOf(x));
  return best < 0 ? null : HAZARD_ORDER[best];
}
