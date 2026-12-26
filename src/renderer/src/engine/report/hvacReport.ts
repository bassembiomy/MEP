/** HVAC calculation report (HTML, printed to PDF from a browser) and the tables of the Excel workbook. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { ASHRAE_SPACE_TYPES } from '../knowledgeBase';
import { type LoadResult, calculateZoneLoad } from '../loadCalc';
import { catalogOf, requiredEsp, supplyFlow } from '../hvacDrawing/hvacData';
import { unitsOf } from '../hvacDrawing/tags';
import { airFactor, pressureAt } from '../psychro';
import { GARAGE_BASES, STAIR_BASES, STAIR_DUCT_LEAK, designGarage, designStair } from '../smoke/smokeControl';
import { BTUH_PER_W, flowForDisplay, flowUnit } from '../units';
import { type ReviewLevel, reviewHvac, roomAir, summerC } from './hvacReview';
import { type ChwSource, INSULATION_AIR, designChilledWater } from '../chilledWater/chwDesign';
import { DEFAULT_OPERATION, blockLoad } from '../hourlyLoad';
import { verification } from './verification';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
type Cell = string | number;
const table = (head: string[], rows: Cell[][]): string =>
  `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td${typeof c === 'number' ? ' class="n"' : ''}>${esc(typeof c === 'number' ? c.toLocaleString('en-US') : c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

interface Room { level: string; z: Zone; load: LoadResult }
const plantLevels = (levels: readonly ReviewLevel[]): ChwSource[] => levels.map((l, i) => ({ id: l.id ?? String(i), zones: l.zones, elevation: l.elevation ?? i * 3.5 }));
const roomsOf = (p: ProjectMetadata, levels: readonly ReviewLevel[]): Room[] => levels.flatMap((l) => l.zones.map((z) => ({ level: l.name, z, load: calculateZoneLoad(z, p) })));
const PARTS: [keyof LoadResult['parts'], string, string, 'sensible' | 'latent'][] = [
  ['walls', 'Outside walls', 'U × A × sol-air temperature difference', 'sensible'],
  ['roof', 'Roof', 'U × A × sol-air temperature difference', 'sensible'],
  ['glass', 'Glass, conduction', 'U × A × ΔT', 'sensible'],
  ['solar', 'Glass, sun', 'A × SHGC × incident sun at the peak hour', 'sensible'],
  ['people', 'People, sensible', 'people × gain', 'sensible'],
  ['lighting', 'Lighting', 'area × power density', 'sensible'],
  ['equipment', 'Equipment', 'area × power density', 'sensible'],
  ['infiltration', 'Infiltration, sensible', '1.08 × k × CFM × ΔT', 'sensible'],
  ['oa', 'Outdoor air, sensible', '1.08 × k × Voz × ΔT', 'sensible'],
  ['peopleLatent', 'People, latent', 'people × gain', 'latent'],
  ['infiltrationLatent', 'Infiltration, latent', '4840 × k × CFM × ΔW', 'latent'],
  ['oaLatent', 'Outdoor air, latent', '4840 × k × Voz × ΔW', 'latent']
];
const sum = (rooms: Room[], f: (r: Room) => number): number => rooms.reduce((a, r) => a + f(r), 0);
const fx = (n: number, d = 1): string => n.toFixed(d);

export function hvacCalcReport(p: ProjectMetadata, levels: readonly ReviewLevel[], date = new Date().toISOString().slice(0, 10)): string {
  const metric = p.units === 'metric';
  const [heat, area, len, deg, flow] = metric ? ['W', 'm²', 'm', '°C', 'L/s'] : ['Btu/h', 'ft²', 'ft', '°F', 'CFM'];
  const rooms = roomsOf(p, levels);
  const review = reviewHvac(p, levels);
  const tr = (n: number): string => fx(n / (metric ? 3517 : 12000));
  const b = p.building ?? {};
  const block = rooms.length ? blockLoad(rooms.map((r) => r.z), p) : null;
  const op = p.operation ?? DEFAULT_OPERATION;
  const kw = (btuh: number): number => btuh / BTUH_PER_W / 1000;
  const chw = designChilledWater(plantLevels(levels), p);
  const val = (v: number | undefined, unit: string, fallback: string): string => (v === undefined ? `${fallback} (assumed)` : `${v} ${unit}`);
  const garages = (p.smoke?.garages ?? []).map((g) => ({ g, r: designGarage(g) }));
  const stairs = (p.smoke?.stairs ?? []).map((s) => ({ s, r: designStair(s, summerC(p)) }));
  const equipment = rooms.flatMap(({ level, z, load }) => {
    const n = unitsOf(z).length;
    if (!n) return [];
    const e = catalogOf(z);
    const btuh = load.totalLoad * (metric ? BTUH_PER_W : 1);
    const esp = requiredEsp(z, p);
    return [[level, z.name, e ? `${e.manufacturer} ${e.model}` : z.catalogModel ?? '-', n, load.totalLoad, e ? Math.round((e.totalCapacityBtuPerHour * n) / (metric ? BTUH_PER_W : 1)) : '-', e && btuh > 0 ? `${Math.round((100 * e.totalCapacityBtuPerHour * n) / btuh)} %` : '-', esp === null ? '-' : Math.round(esp * 249), e ? Math.round(e.maxRatedEspInWg * 249) : '-'] as Cell[]];
  });
  const sheet = ({ level, z, load }: Room): string => {
    const manual = z.manualCoolingOverride !== undefined;
    const a = roomAir(load, p);
    const t = ASHRAE_SPACE_TYPES.find((q) => q.id === z.spaceTypeId) ?? ASHRAE_SPACE_TYPES[0];
    const pct = (n: number): string => (load.totalLoad ? `${Math.round((100 * n) / load.totalLoad)} %` : '-');
    return `<section><h3>${esc(levels.length > 1 ? `${level} / ${z.name}` : z.name)}</h3>
<p>${esc(t.name)}, ${load.area} ${area}, height ${z.ceilingHeight} ${len}, ${load.occupants} people.</p>
${manual ? '<p class="note">The cooling load of this room was entered by hand. Only the outdoor air is calculated.</p>' : ''}
${table(['Part of the load', 'Method', heat, 'Share'], PARTS.filter(([k]) => load.parts[k] > 0.5).map(([k, name, how]) => [name, how, Math.round(load.parts[k]), pct(load.parts[k])]))}
${table(['Result', 'Basis', 'Value'], [
      ['Sensible, latent, total', 'Room and outdoor air', `${load.sensibleLoad.toLocaleString('en-US')} + ${load.latentLoad.toLocaleString('en-US')} = ${load.totalLoad.toLocaleString('en-US')} ${heat} (${tr(load.totalLoad)} TR)`],
      ['Air for cooling', `Room sensible ${load.roomSensibleLoad.toLocaleString('en-US')} ${heat} ÷ (1.08 × k × 20 °F)`, `${load.thermalCfm} ${flow}`],
      ['Outdoor air Voz', `ASHRAE 62.1: ${t.rp} cfm × people + ${t.ra} cfm/ft² × area, Ez = 1.0`, `${load.vozCfm} ${flow} (${Math.round(load.oaFraction * 100)} % of the supply)`],
      ['Supply air', z.manualCfmOverride !== undefined ? 'Entered by hand' : 'Largest of cooling, outdoor air and 100 cfm', `${load.supplyCfm} ${flow}`],
      ['Exhaust and return air', 'Exhaust rate of the space type, the rest returns', `${load.exhaustCfm} and ${load.returnCfm} ${flow}`],
      ...(a ? [['Room humidity reached', `Supply ${fx(metric ? a.supplyC : a.supplyC * 1.8 + 32)} ${deg}, 95 % humidity at the coil`, `${Math.round(a.rh)} %`]] : [])
    ])}
${load.assumptions.length ? `<p><strong>Assumed:</strong> ${esc(load.assumptions.join(' '))}</p>` : ''}</section>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(p.name)} - HVAC calculations</title><style>
body{font:10pt/1.4 Arial,sans-serif;color:#111;max-width:190mm;margin:10mm auto}h1{font-size:18pt;margin:0 0 4mm}h2{font-size:13pt;margin:8mm 0 2mm;break-after:avoid}h3{font-size:11pt;margin:5mm 0 1mm;break-after:avoid}
table{border-collapse:collapse;width:100%;margin-bottom:3mm}th,td{border:1px solid #999;padding:1mm 2mm;text-align:left;vertical-align:top;font-size:8.5pt}th{background:#eee}td.n{text-align:right}thead{display:table-header-group}tr,section{break-inside:avoid}
.note{border:1px solid #111;padding:3mm}.sign td{height:10mm}@page{size:A4;margin:12mm}</style></head><body>
<h1>HVAC calculations</h1>
${table(['Project', 'Number', 'Location', 'Date'], [[p.name, p.number ?? '-', p.location || '-', date]])}
<table class="sign"><thead><tr><th></th><th>Name</th><th>Signature</th><th>Date</th></tr></thead><tbody><tr><td>Prepared</td><td>${esc(p.designer ?? '')}</td><td></td><td></td></tr><tr><td>Checked</td><td></td><td></td><td></td></tr><tr><td>Approved</td><td></td><td></td><td></td></tr></tbody></table>
<p class="note">Issued for review. The loads are peak values with sol-air temperatures, not an hourly simulation. A licensed engineer must check and approve these calculations. ${Math.round(review.entered * 100)} % of the inputs were entered; the others are assumed and listed in section 2.</p>
<h2>1. Design basis</h2>
${table(['Item', 'Value'], [
    ['Outdoor air', `${p.outdoorDb} ${deg} dry bulb, ${p.outdoorWb === undefined ? 'wet bulb not entered' : `${p.outdoorWb} ${deg} wet bulb`}`],
    ['Indoor air', `${p.indoorDb} ${deg}, ${p.indoorRh ?? '50 (assumed)'} %`],
    ['Latitude', val(p.latitude, '° north', '30')],
    ['Altitude and air factor k', `${val(p.altitude, 'm', '0 m')}, ${fx(pressureAt(p.altitude ?? 0), 2)} kPa, k = ${fx(airFactor(p.altitude), 3)}`],
    ['U wall, roof, glass', [b.uWall, b.uRoof, b.uGlass].map((u) => val(u, '', 'typical')).join(', ') + (metric ? ' W/m²·K' : ' Btu/h·ft²·°F')],
    ['Load method', 'ASHRAE Fundamentals heat gains, sol-air temperatures for walls and roofs'],
    ['Ventilation', 'ASHRAE 62.1, ventilation rate procedure'],
    ['Smoke control', 'NIST Handbook 141, with the limits of the code named for each stair and garage']
  ])}
<h2>2. Review before issue</h2>
${table(['Result', 'Item', 'Detail', 'Reference'], review.items.filter((i) => i.status !== 'PASS').map((i) => [i.status, i.title, i.detail, i.ref ?? '']))}
<p>${review.items.filter((i) => i.status === 'PASS').length} further checks passed.</p>
${rooms.length ? `<h2>3. Summary of rooms</h2>
${table(['Level', 'Room', `Area ${area}`, 'People', `Sensible ${heat}`, `Latent ${heat}`, `Total ${heat}`, 'TR', `Supply ${flow}`, `Outdoor ${flow}`], [
    ...rooms.map(({ level, z, load }) => [level, z.name, load.area, load.occupants, load.sensibleLoad, load.latentLoad, load.totalLoad, tr(load.totalLoad), load.supplyCfm, load.vozCfm] as Cell[]),
    ['Total', '', Math.round(sum(rooms, (r) => r.load.area) * 10) / 10, sum(rooms, (r) => r.load.occupants), sum(rooms, (r) => r.load.sensibleLoad), sum(rooms, (r) => r.load.latentLoad), sum(rooms, (r) => r.load.totalLoad), tr(sum(rooms, (r) => r.load.totalLoad)), sum(rooms, (r) => r.load.supplyCfm), sum(rooms, (r) => r.load.vozCfm)]
  ])}
<p>The total is the sum of the room peaks. The peak of the whole building is lower, because the rooms do not peak at the same hour.</p>
<h2>4. Equipment</h2>${equipment.length ? table(['Level', 'Room', 'Unit', 'No.', `Load ${heat}`, `Capacity ${heat}`, 'Ratio', 'Pressure needed Pa', 'Pressure available Pa'], equipment) : '<p>No units are placed yet.</p>'}
<h2>5. Room by room</h2>${rooms.map(sheet).join('\n')}` : ''}
${garages.length ? `<h2>6. Garage ventilation</h2>${garages.map(({ g, r }) => `<section><h3>${esc(g.name)}</h3>${table(['Item', 'Basis', 'Result'], [
    ['Volume', `${g.areaM2} m² × ${g.heightM} m`, `${Math.round(r.volumeM3)} m³`],
    ['Daily ventilation', g.basis === 'custom' ? `${g.dailyAch} air changes per hour` : GARAGE_BASES[g.basis].label, `${fx(r.dailyM3s, 2)} m³/s`],
    ['Smoke clearance', `${g.smokeAch} air changes per hour`, `${fx(r.smokeM3s, 2)} m³/s`],
    ['Exhaust fans', `${Math.max(1, Math.round(g.exhaustFans))} fans at ${g.fanPa} Pa, 60 % efficiency, 15 % motor reserve`, `${fx(r.fanM3s, 2)} m³/s, ${r.fanKw} kW each`],
    ['Make-up air', 'Openings of 2.5 % of the floor, or 90 % by fans', r.supplyM3s ? `${fx(r.supplyM3s, 2)} m³/s by fans` : `${g.openingM2} m² of openings`]
  ])}${table(['Result', 'Check', 'Detail', 'Reference'], r.checks.map((c) => [c.status, c.title, c.detail, c.ref]))}</section>`).join('')}` : ''}
${stairs.length ? `<h2>7. Stair pressurization</h2>${stairs.map(({ s, r }) => `<section><h3>${esc(s.name)}</h3>${table(['Item', 'Basis', 'Result'], [
    ['Stair', `${s.storeys} storeys × ${s.storeyM} m`, `${fx(r.heightM)} m`],
    ['Pressure limits', STAIR_BASES[s.basis].label, `${fx(r.minPa)} to ${fx(r.limitPa)} Pa`],
    ['Pressure with stack effect', `ΔP + b × H ÷ (1 + (As/Ao)²), governed by ${r.season}`, `${fx(r.maxPa)} Pa`],
    ['Leakage, all doors closed', 'Q = 0.839 × N × As × mean √ΔP', `${fx(r.leakM3s, 2)} m³/s`],
    ['Open doors', `${s.openDoors} doors × ${s.doorW} × ${s.doorH} m × ${s.openVelocity} m/s`, `${fx(r.openM3s, 2)} m³/s`],
    ['Supply fan', `${Math.round((STAIR_DUCT_LEAK - 1) * 100)} % added for duct leakage, ${s.fanPa} Pa`, `${fx(r.fanM3s, 2)} m³/s, ${r.fanKw} kW`],
    ['Relief damper', 'Lets out the open door air when the doors are closed', `${fx(r.reliefM2, 2)} m²`],
    ['Force to open a door', `Closer ${s.closerN} N and air pressure`, `${Math.round(r.forceN)} N`]
  ])}${table(['Result', 'Check', 'Detail', 'Reference'], r.checks.map((c) => [c.status, c.title, c.detail, c.ref]))}</section>`).join('')}` : ''}
${block ? `<h2>8. Peak of the building</h2>
<p>Hour by hour load of all rooms together, ASHRAE radiant time series, June to September. People, lights and equipment are on from ${op.from}:00 to ${op.to}:00, ${op.togetherPct} % of them together${p.operation ? '' : ' (assumed)'}.</p>
${table(['Item', 'Result'], [['Building peak', `${fx(kw(block.peak))} kW, ${fx(block.peak / 12000)} TR`], ['Month and solar hour', `${block.month}, ${block.hour}:00`], ['Room peaks added together', `${fx(kw(block.rooms))} kW`], ['Building peak / room peaks', `${Math.round(block.diversity * 100)} %`]])}
${table(['Hour', ...block.day.map((_, h) => String(h)).slice(6, 21)], [['kW', ...block.day.map((v) => fx(kw(v))).slice(6, 21)]])}` : ''}
${chw ? `<h2>9. Chilled water</h2>${table(['Item', 'Basis', 'Result'], [
    ['Plant duty', `Peak of the rooms on chilled water + ${chw.settings.marginPct} %`, `${fx(chw.plantKw)} kW`],
    ['Chillers', `${chw.settings.chillers} for the load${chw.settings.spareChiller ? ' and one spare' : ''}, air cooled`, `${chw.chillersTotal} × ${chw.chillerKw} kW`],
    ['Flow of the plant', `Q ÷ (4.19 × ρ × ${fx(chw.settings.returnC - chw.settings.supplyC)} K)`, `${fx(chw.plantFlow, 2)} L/s`],
    ['Pumps', `One for each chiller and one spare; efficiency 0.65, 15 % motor reserve`, `${chw.pumps.total} × ${fx(chw.pumps.flow, 2)} L/s at ${fx(chw.pumps.headM)} m, ${chw.pumps.motorKw} kW`],
    ['Water in the system', 'Pipes, coils and chillers; coils and chillers typical', `${Math.round(chw.volumeL)} L`],
    ['Buffer tank', '3.2 L per kW of one chiller; confirm with the maker', chw.bufferL ? `${chw.bufferL} L` : 'Not needed'],
    ['Expansion tank', `Vs × (v2/v1 − 1 − 3αΔt) ÷ (1 − P1/P2), ${fx(chw.expansion.fillKpa, 0)} to ${fx(chw.expansion.maxKpa, 0)} kPa`, `${chw.expansion.tankL} L`],
    ['Insulation', `Dry surface at ${INSULATION_AIR.c} °C and ${INSULATION_AIR.rh} % humidity, rubber 0.038 W/m·K`, `${chw.insulationMm} mm`]
  ])}<h3>Pump head, circuit of ${esc(chw.index.name)}</h3>${table(['Part', 'kPa'], [...chw.losses.map((q): Cell[] => [q.item, fx(q.kpa)]), ['With 10 % reserve', fx(chw.headKpa)]])}
<h3>Pipes</h3>${table(['Place', 'Flow L/s', 'Size', 'Velocity m/s', 'Friction Pa/m', 'Length m'], [['Main to the plant', chw.main], ...chw.risers.map((r) => [`Riser to ${levels[r.to].name}`, r.pipe] as const), ...chw.levels.flatMap((l, i) => l.pipes.map((q) => [levels[i].name, q] as const))].map(([name, q]) => { const x = q as typeof chw.main; return [name as string, fx(x.flow, 2), `DN ${x.dn}`, fx(x.velocity, 2), String(Math.round(x.paPerM)), fx(x.lengthM)]; }))}
${table(['Result', 'Check', 'Detail'], chw.checks.map((c) => [c.status, c.title, c.detail]))}` : ''}
<h2>10. Program verification</h2>
<p>The same functions that made this report, run on published worked examples. They cover moist air, altitude, stair pressurization, the hourly room load and pipe friction. Duct sizes are not covered by this table.</p>
${table(['Example', 'Published', 'Program', 'Unit', 'Result', 'Source'], verification().map((v) => [v.item, String(v.published), v.program.toFixed(v.unit === 'm³/kg' ? 3 : 2), v.unit, v.ok ? 'Agrees' : 'Differs', v.source]))}
</body></html>`;
}

/** A cell of the workbook: text, number or formula. Names typed by the user are always text. */
export type BookCell = Cell | { f: string };
export interface BookSheet { name: string; rows: BookCell[][] }
const F = (f: string): BookCell => ({ f });
/** Tables of the Excel workbook. Totals are formulas, so the engineer can follow and change them. */
export function hvacWorkbook(p: ProjectMetadata, levels: readonly ReviewLevel[]): BookSheet[] {
  const rooms = roomsOf(p, levels);
  const metric = p.units === 'metric';
  const heat = metric ? 'W' : 'Btu/h';
  const col = (i: number): string => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));
  const first = 3;
  const s0 = first;
  const nS = PARTS.filter((q) => q[3] === 'sensible').length;
  const s1 = s0 + nS - 1;
  const l1 = s0 + PARTS.length - 1;
  const loads: BookCell[][] = [['Level', 'Room', `Area ${metric ? 'm2' : 'ft2'}`, ...PARTS.map((q) => `${q[1]} ${heat}`), `Entered by hand ${heat}`, `Sensible ${heat}`, `Latent ${heat}`, `Total ${heat}`, 'TR']];
  rooms.forEach(({ level, z, load }, i) => {
    const r = i + 2;
    const hand = z.manualCoolingOverride === undefined ? 0 : load.totalLoad - PARTS.reduce((a, [k]) => a + load.parts[k], 0);
    const c = l1 + 1;
    // a load entered by hand is taken as 75 % sensible in total
    const sensible = z.manualCoolingOverride === undefined ? F(`SUM(${col(s0)}${r}:${col(s1)}${r})`) : load.sensibleLoad;
    loads.push([level, z.name, load.area, ...PARTS.map(([k]) => Math.round(load.parts[k] * 10) / 10), Math.round(hand * 10) / 10, sensible, F(`SUM(${col(s0)}${r}:${col(c)}${r})-${col(c + 1)}${r}`), F(`${col(c + 1)}${r}+${col(c + 2)}${r}`), F(`${col(c + 3)}${r}/${metric ? 3517 : 12000}`)]);
  });
  if (rooms.length) loads.push(['Total', '', ...Array.from({ length: l1 + 4 }, (_, i) => F(`SUM(${col(i + 2)}2:${col(i + 2)}${rooms.length + 1})`))]);
  const u = flowUnit(p.units);
  const air: BookCell[][] = [['Level', 'Room', 'People', `Outdoor air ${u}`, `Supply needed ${u}`, `Supply designed ${u}`, `Exhaust ${u}`, `Return ${u}`, 'Room humidity %'], ...rooms.map(({ level, z, load }) => [level, z.name, load.occupants, load.vozCfm, load.supplyCfm, z.diffusers.length ? flowForDisplay(supplyFlow(z, load), p.units) : '-', load.exhaustCfm, load.returnCfm, Math.round(roomAir(load, p)?.rh ?? 0)] as BookCell[])];
  const units: BookCell[][] = [['Level', 'Room', 'Model', 'Number', `Load ${heat}`, `Capacity of one ${heat}`, 'Capacity / load']];
  rooms.filter(({ z }) => unitsOf(z).length).forEach(({ level, z, load }, i) => {
    const e = catalogOf(z);
    units.push([level, z.name, e ? `${e.manufacturer} ${e.model}` : z.catalogModel ?? '-', unitsOf(z).length, load.totalLoad, e ? Math.round(e.totalCapacityBtuPerHour / (metric ? BTUH_PER_W : 1)) : '-', e && load.totalLoad ? F(`D${i + 2}*F${i + 2}/E${i + 2}`) : '-']);
  });
  const out: BookSheet[] = [{ name: 'Loads', rows: loads }, { name: 'Air', rows: air }, { name: 'Units', rows: units }];
  const g = p.smoke?.garages ?? [];
  if (g.length) out.push({ name: 'Garages', rows: [['Garage', 'Area m2', 'Height m', 'Smoke air changes', 'Daily m3/s', 'Smoke m3/s', 'Fan total m3/s', 'Fans', 'Each m3/s', 'Motor kW', 'Supply m3/s'], ...g.map((q, i) => { const r = designGarage(q); const n = i + 2; return [q.name, q.areaM2, q.heightM, q.smokeAch, r.dailyM3s, F(`B${n}*C${n}*D${n}/3600`), F(`MAX(E${n}:F${n})`), Math.max(1, Math.round(q.exhaustFans)), F(`G${n}/H${n}`), r.fanKw, r.supplyM3s] as BookCell[]; })] });
  const st = p.smoke?.stairs ?? [];
  if (st.length) out.push({ name: 'Stairs', rows: [['Stair', 'Storeys', 'Height m', 'Lowest Pa', 'Highest Pa', 'Limit Pa', 'Leakage m3/s', 'Open doors m3/s', 'Fan m3/s', 'Motor kW', 'Relief m2', 'Door force N'], ...st.map((q, i) => { const r = designStair(q, summerC(p)); const n = i + 2; return [q.name, q.storeys, r.heightM, r.minPa, r.maxPa, r.limitPa, r.leakM3s, r.openM3s, F(`(G${n}+H${n})*${STAIR_DUCT_LEAK}`), r.fanKw, r.reliefM2, r.forceN] as BookCell[]; })] });
  const chw = designChilledWater(plantLevels(levels), p);
  if (chw) {
    const units = chw.levels.flatMap((l, i) => l.units.map((q) => ({ q, level: levels[i].name })));
    out.push({ name: 'Chilled water', rows: [['Level', 'Room', 'Coil kW', 'Flow L/s', 'Loop loss kPa'], ...units.map(({ q, level }, i): BookCell[] => [level, q.name, Math.round(q.kw * 100) / 100, F(`C${i + 2}/(4.19*${(chw.settings.returnC - chw.settings.supplyC).toFixed(2)})`), Math.round(q.lossKpa * 10) / 10]), ['Total', '', F(`SUM(C2:C${units.length + 1})`), F(`SUM(D2:D${units.length + 1})`), '']] });
    out.push({ name: 'Pump head', rows: [['Part', 'kPa'], ...chw.losses.map((q): BookCell[] => [q.item, Math.round(q.kpa * 100) / 100]), ['Total with 10 % reserve', F(`SUM(B2:B${chw.losses.length + 1})*1.1`)]] });
  }
  if (rooms.length) { const bl = blockLoad(rooms.map((r) => r.z), p); out.push({ name: 'Building peak', rows: [['Solar hour', 'kW'], ...bl.day.map((v, h): BookCell[] => [h, Math.round((v / BTUH_PER_W / 1000) * 100) / 100]), ['Largest', F('MAX(B2:B25)')], ['Room peaks added together', Math.round((bl.rooms / BTUH_PER_W / 1000) * 100) / 100]] }); }
  const review = reviewHvac(p, levels);
  out.push({ name: 'Review', rows: [['Result', 'Group', 'Item', 'Detail', 'Reference'], ...review.items.map((i) => [i.status, i.group, i.title, i.detail, i.ref ?? ''])] });
  return out;
}

/** Excel file. The library is loaded only when it is needed. */
export async function workbookBytes(sheets: readonly BookSheet[]): Promise<Uint8Array> {
  const X = await import('xlsx');
  const book = X.utils.book_new();
  for (const s of sheets) {
    const ws = X.utils.aoa_to_sheet(s.rows.map((r) => r.map((c) => (typeof c === 'object' ? 0 : c))));
    s.rows.forEach((r, i) => r.forEach((c, j) => { if (typeof c === 'object') ws[X.utils.encode_cell({ r: i, c: j })] = { t: 'n', f: c.f, v: evaluate(s.rows, c.f) }; }));
    ws['!cols'] = s.rows[0].map((h, j) => ({ wch: Math.min(60, Math.max(typeof h === 'string' ? h.length : 8, ...s.rows.slice(1).map((r) => (typeof r[j] === 'string' ? (r[j] as string).length : 8))) + 2) }));
    X.utils.book_append_sheet(book, ws, s.name);
  }
  return new Uint8Array(X.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

/** Value of a formula built above, stored next to it so that viewers without a calculation engine show the number. */
export function evaluate(rows: readonly BookCell[][], f: string): number {
  const at = (ref: string): number => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
    const c = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const v = rows[Number(m[2]) - 1]?.[c];
    return typeof v === 'number' ? v : typeof v === 'object' ? evaluate(rows, v.f) : 0;
  };
  const range = (a: string, b: string): number[] => {
    const p = (ref: string): [number, number] => { const m = /^([A-Z]+)(\d+)$/.exec(ref)!; return [[...m[1]].reduce((q, ch) => q * 26 + ch.charCodeAt(0) - 64, 0), Number(m[2])]; };
    const [c0, r0] = p(a);
    const [c1, r1] = p(b);
    const out: number[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const v = rows[r - 1]?.[c - 1]; out.push(typeof v === 'number' ? v : typeof v === 'object' ? evaluate(rows, v.f) : 0); }
    return out;
  };
  const flat = f
    .replace(/SUM\(([A-Z]+\d+):([A-Z]+\d+)\)/g, (_, a: string, b: string) => String(range(a, b).reduce((x, y) => x + y, 0)))
    .replace(/MAX\(([A-Z]+\d+):([A-Z]+\d+)\)/g, (_, a: string, b: string) => String(Math.max(...range(a, b))))
    .replace(/[A-Z]+\d+/g, (q) => `(${at(q)})`);
  // + - * / and brackets
  let i = 0;
  const num = (): number => {
    if (flat[i] === '(') { i++; const v = add(); i++; return v; }
    if (flat[i] === '-') { i++; return -num(); }
    const m = /^\d+(\.\d+)?(e[+-]?\d+)?/i.exec(flat.slice(i))!;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const mul = (): number => { let v = num(); while (flat[i] === '*' || flat[i] === '/') v = flat[i++] === '*' ? v * num() : v / num(); return v; };
  const add = (): number => { let v = mul(); while (flat[i] === '+' || flat[i] === '-') v = flat[i++] === '+' ? v + mul() : v - mul(); return v; };
  return add();
}
