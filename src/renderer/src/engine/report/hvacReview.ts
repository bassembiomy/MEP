/** Review of an HVAC project before it is issued: what is missing, what is assumed, what does not comply. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { type LoadResult, COIL_DELTA_T_F, calculateZoneLoad } from '../loadCalc';
import { catalogOf, requiredEsp, zoneLoads } from '../hvacDrawing/hvacData';
import { unitsOf } from '../hvacDrawing/tags';
import { roomStatus } from '../hvacProject/roomStatus';
import { airFactor, pressureAt, rhOf, saturatedW } from '../psychro';
import { looseReturns } from '../hvacEdit/returnPath';
import { designChilledWater } from '../chilledWater/chwDesign';
import { type SmokeCheck, designGarage, designStair } from '../smoke/smokeControl';
import { BTUH_PER_W, CFM_PER_LPS, fToC } from '../units';

export interface ReviewLevel { id?: string; elevation?: number; name: string; zones: Zone[] }
export interface ReviewItem { status: 'PASS' | 'WARN' | 'FAIL'; group: 'Project data' | 'Room data' | 'Rooms' | 'Garages' | 'Stairs' | 'Chilled water'; title: string; detail: string; ref?: string }
export interface HvacReview { items: ReviewItem[]; /** Share of the calculation inputs that the user entered, 0 to 1. */ entered: number; missing: number }

export const summerC = (p: ProjectMetadata): number => (p.units === 'metric' ? p.outdoorDb : fToC(p.outdoorDb));
export const indoorC = (p: ProjectMetadata): number => (p.units === 'metric' ? p.indoorDb : fToC(p.indoorDb));

export interface RoomAir { supplyC: number; /** Humidity the room settles at, %. */ rh: number; /** Heat to hold the design temperature when the air is more than the load needs, kW. */ surplusKw: number }
/** Supply air and the humidity the room reaches, with the air leaving the coil at 95 % humidity. Null without airflow. */
export function roomAir(load: LoadResult, p: ProjectMetadata): RoomAir | null {
  const metric = p.units === 'metric';
  const kw = (n: number): number => (metric ? n : n / BTUH_PER_W) / 1000;
  const m3s = (metric ? load.supplyCfm : load.supplyCfm / CFM_PER_LPS) / 1000;
  if (m3s <= 0) return null;
  const f = airFactor(p.altitude);
  const atm = pressureAt(p.altitude ?? 0);
  const tr = indoorC(p);
  const supplyC = tr - COIL_DELTA_T_F / 1.8;
  const latent = kw(load.latentLoad - load.parts.oaLatent);
  // 1.21 kJ/m³K and 3010 kJ/m³ are 1.08 and 4840 of the load calculation in SI
  const w = 0.95 * saturatedW(supplyC, atm) + Math.max(0, latent) / (3010 * f * m3s);
  const surplus = 1.21 * f * m3s * (tr - supplyC) - kw(load.roomSensibleLoad);
  return { supplyC, rh: rhOf(tr, w, atm), surplusKw: surplus > 0.02 * kw(load.roomSensibleLoad) + 0.05 ? surplus : 0 };
}

const list = (names: string[]): string => (names.length > 6 ? `${names.slice(0, 6).join(', ')} and ${names.length - 6} more` : names.join(', '));

export function reviewHvac(p: ProjectMetadata, levels: readonly ReviewLevel[]): HvacReview {
  const items: ReviewItem[] = [];
  const several = levels.length > 1;
  const rooms = levels.flatMap((l) => l.zones.map((z) => ({ z, name: several ? `${l.name} / ${z.name}` : z.name })));
  let total = 0;
  let missing = 0;
  const need = (group: ReviewItem['group'], title: string, ok: boolean, detail: string, value: string): void => {
    total++;
    if (!ok) missing++;
    items.push({ status: ok ? 'PASS' : 'WARN', group, title, detail: ok ? value : detail });
  };
  const b = p.building ?? {};
  need('Project data', 'Location', !!p.location, 'Not entered', p.location);
  need('Project data', 'Drawn by', !!p.designer, 'Not entered: the title block is empty', p.designer ?? '');
  need('Project data', 'Outdoor wet bulb', p.outdoorWb !== undefined, 'Not entered: the humidity load is a guess', `${p.outdoorWb}`);
  need('Project data', 'Indoor humidity', p.indoorRh !== undefined, 'Not entered: 50 % is used', `${p.indoorRh} %`);
  need('Project data', 'Latitude', p.latitude !== undefined, 'Not entered: 30° is used', `${p.latitude}°`);
  need('Project data', 'Altitude', p.altitude !== undefined, 'Not entered: sea level is used', `${p.altitude} m, air at ${Math.round(airFactor(p.altitude) * 100)} % of the sea level density`);
  need('Project data', 'U values of wall, roof and glass', b.uWall !== undefined && b.uRoof !== undefined && b.uGlass !== undefined, 'Not all entered: typical values are used', 'Entered');
  need('Project data', 'Daily temperature range', b.dailyRange !== undefined, 'Not entered: 11.1 °C is used', `${b.dailyRange}`);
  if (p.outdoorWb !== undefined && p.outdoorWb > p.outdoorDb) items.push({ status: 'FAIL', group: 'Project data', title: 'Outdoor wet bulb', detail: 'Higher than the dry bulb. Correct it.' });

  if (rooms.length) {
    const lack = (title: string, note: string, test: (z: Zone) => boolean): void => {
      const names = rooms.filter((r) => test(r.z)).map((r) => r.name);
      total += rooms.length;
      missing += names.length;
      items.push(names.length ? { status: 'WARN', group: 'Room data', title, detail: `${note}: ${list(names)}` } : { status: 'PASS', group: 'Room data', title, detail: 'Entered for all rooms' });
    };
    lack('Outside walls', 'Not entered, half of the walls are taken as outside', (z) => !z.exteriorSides);
    lack('Glass', 'Not entered, no sun through glass is counted', (z) => z.glazingRatio === undefined && (!z.exteriorSides || z.exteriorSides.length > 0));
    lack('Roof', 'Not entered, the ceiling is taken as a roof', (z) => z.roofExposed === undefined);
    lack('People', 'Not entered, taken from the space type', (z) => !z.occupants);

    const bad = (title: string, ok: string, ref: string | undefined, status: 'WARN' | 'FAIL', test: (z: Zone) => string | null): void => {
      const hits = rooms.flatMap((r) => { const t = test(r.z); return t ? [`${r.name} (${t})`] : []; });
      items.push(hits.length ? { status, group: 'Rooms', title, detail: list(hits), ref } : { status: 'PASS', group: 'Rooms', title, detail: ok, ref });
    };
    bad('Air system', 'Every room has a unit', undefined, 'FAIL', (z) => (unitsOf(z).length ? null : 'no unit'));
    const state = new Map(rooms.map((r) => [r.z, roomStatus(r.z, p)]));
    bad('Unit capacity and air coverage', 'All designed rooms are in range', undefined, 'WARN', (z) => { const s = state.get(z)!; return s.kind === 'check' ? s.text : null; });
    bad('Unit capacity below the load', 'No room', undefined, 'FAIL', (z) => { const s = state.get(z)!; return s.ratio !== null && s.ratio < 0.95 ? `${Math.round(s.ratio * 100)} %` : null; });
    bad('Fan pressure', 'Every ducted unit can deliver its duct pressure', undefined, 'FAIL', (z) => {
      const e = catalogOf(z);
      const esp = e && unitsOf(z).length ? requiredEsp(z, p) : null;
      return e && esp !== null && esp > e.maxRatedEspInWg ? `needs ${Math.round(esp * 249)} Pa, has ${Math.round(e.maxRatedEspInWg * 249)} Pa` : null;
    });
    const limit = (p.indoorRh ?? 50) + 10;
    bad('Room humidity', `Stays at ${limit} % or less at the design load`, 'ASHRAE Fundamentals, Psychrometrics', 'WARN', (z) => { const a = roomAir(calculateZoneLoad(z, p), p); return a && a.rh > limit ? `about ${Math.round(a.rh)} %` : null; });
    bad('Return air', 'Every return grille has its duct', undefined, 'WARN', (z) => (looseReturns(z, p).length && (z.returnAir ?? p.returnAir ?? 'ducted') === 'ducted' ? 'no way for a return duct: the air goes through the ceiling void' : null));
    bad('Outdoor air', 'The supply air covers the outdoor air of ASHRAE 62.1', 'ASHRAE 62.1, 6.2', 'WARN', (z) => { const l = zoneLoads(z, p); return l.thermalCfm < l.vozCfm ? 'outdoor air is more than the cooling needs: plan reheat or a separate outdoor air unit' : null; });
    if ((p.altitude ?? 0) > 600) items.push({ status: 'WARN', group: 'Rooms', title: 'Capacity at altitude', detail: `Catalogue capacities are for sea level. At ${p.altitude} m ask the maker for the corrected capacity and fan data.` });
  }
  const from = (group: ReviewItem['group'], name: string, checks: SmokeCheck[]): void => { for (const c of checks) items.push({ status: c.status, group, title: `${name}: ${c.title}`, detail: c.detail, ref: c.ref }); };
  for (const g of p.smoke?.garages ?? []) from('Garages', g.name, designGarage(g).checks);
  for (const s of p.smoke?.stairs ?? []) from('Stairs', s.name, designStair(s, summerC(p)).checks);
  const chw = designChilledWater(levels.map((l, i) => ({ id: l.id ?? String(i), zones: l.zones, elevation: l.elevation ?? i * 3.5 })), p);
  for (const c of chw?.checks ?? []) items.push({ status: c.status, group: 'Chilled water', title: c.title, detail: c.detail });
  return { items, entered: total ? 1 - missing / total : 0, missing };
}
