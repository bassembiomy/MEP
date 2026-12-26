/** Prices of the chilled water system and of the garage and stair fans, EGP without VAT. Large equipment has a price only from a quotation. */
import type { ChwDesign } from '../chilledWater/chwDesign';
import { STEEL } from '../chilledWater/chwDesign';
import type { ProjectMetadata } from '../../store/projectStore';
import { designGarage, designStair } from '../smoke/smokeControl';
import { fToC } from '../units';
import type { Rate } from './rates';
import { STEEL_KG } from './serviceRates';

export interface PlantItem { key: string; title: string; qty: number; basis: string }
/** Equipment that needs a quotation. */
export function plantItems(p: ProjectMetadata, d: ChwDesign | null): PlantItem[] {
  const out: PlantItem[] = [];
  if (d) {
    out.push({ key: `chw|chiller|${d.chillerKw}`, title: `Air cooled chiller, ${d.chillerKw} kW (${(d.chillerKw / 3.517).toFixed(0)} TR)`, qty: d.chillersTotal, basis: 'No Egyptian price found. US price guides of 2026 give 1,700 to 4,500 USD per ton installed. Enter a quotation' });
    out.push({ key: `chw|pump|${d.pumps.motorKw}`, title: `Chilled water pump, ${d.pumps.flow.toFixed(1)} L/s at ${d.pumps.headM.toFixed(0)} m, ${d.pumps.motorKw} kW, with variable speed drive`, qty: d.pumps.total, basis: 'Enter a quotation' });
    out.push({ key: `chw|expansion|${d.expansion.tankL}`, title: `Expansion tank ${d.expansion.tankL} L, air separator and make-up set`, qty: 1, basis: 'Enter a quotation' });
    if (d.bufferL) out.push({ key: `chw|buffer|${d.bufferL}`, title: `Insulated buffer tank ${d.bufferL} L`, qty: 1, basis: 'Enter a quotation' });
    out.push({ key: 'chw|controls', title: 'Plant controls, flow switches and pressure sensors', qty: 1, basis: 'Enter a quotation' });
  }
  const summer = p.units === 'metric' ? p.outdoorDb : fToC(p.outdoorDb);
  const fan = (what: string, m3s: number, pa: number, kw: number, qty: number): void => {
    const key = `fan|${what}|${m3s.toFixed(2)}|${pa}`;
    const same = out.find((q) => q.key === key);
    if (same) same.qty += qty;
    else out.push({ key, title: `${what}, ${m3s.toFixed(2)} m³/s at ${pa} Pa, ${kw} kW, with starter`, qty, basis: 'Enter a quotation. The ducts and dampers of the fan are not in the quantity' });
  };
  for (const g of p.smoke?.garages ?? []) {
    const r = designGarage(g);
    const n = Math.max(1, Math.round(g.exhaustFans));
    fan('Garage smoke exhaust fan, 250 °C 2 h', r.fanM3s, g.fanPa, r.fanKw, n);
    if (r.supplyM3s) fan('Garage supply fan', r.supplyM3s / n, g.fanPa, r.supplyFanKw, n);
  }
  for (const s of p.smoke?.stairs ?? []) {
    const r = designStair(s, summer);
    fan('Stair pressurization fan', r.fanM3s, s.fanPa, r.fanKw, 1);
  }
  return out;
}

/** Insulated steel pipe by size, and the valve set of each coil, with quantities. */
export function chwRates(d: ChwDesign): { rate: Rate; qty: number }[] {
  const nice = (v: number): number => Math.round(v / 5) * 5;
  const units = d.levels.reduce((a, l) => a + l.units.length, 0);
  return [
    ...d.lengths.map(({ dn, m }) => {
      const kg = STEEL_KG[dn];
      const skin = (Math.PI * (STEEL.find((p) => p.dn === dn)!.od + 2 * d.insulationMm)) / 1000;
      const at = (steel: number, rubber: number): number => nice(kg * steel + skin * rubber);
      return { qty: m, rate: { key: `chw${dn}`, title: `Chilled water pipe DN ${dn}, steel, with fittings, hangers and ${d.insulationMm} mm insulation`, unit: 'm', low: at(100, 400), mid: at(140, 650), high: at(190, 1000), kind: 'assumed' as const, basis: `${kg} kg/m x 100 to 190 EGP/kg in place, and insulation at 400 to 1,000 EGP/m². No published price found` } };
    }),
    { qty: units, rate: { key: 'chwValves', title: 'Valve set of a coil: isolating valves, strainer, control and balancing valve, flexible connectors', unit: 'no.', low: 6000, mid: 11000, high: 18000, kind: 'assumed', basis: 'No published price found' } }
  ];
}
