/** Unit rates of the installation work, EGP without VAT. The user can change every rate. */
export type RateKind = 'published' | 'derived' | 'assumed';
export interface Rate {
  key: string;
  title: string;
  unit: string;
  low: number;
  mid: number;
  high: number;
  /** published: read from a dated page. derived: worked out from published figures. assumed: a program value to be replaced. */
  kind: RateKind;
  basis: string;
}
const COPPER = 'Cool-Fix (2026) and Agwa Barda (20 Aug 2026): pipe pair, insulation, control cable, labour';
const r = (key: string, title: string, unit: string, low: number, mid: number, high: number, kind: RateKind, basis: string): Rate => ({ key, title, unit, low, mid, high, kind, basis });

export const DEFAULT_RATES: readonly Rate[] = [
  r('sheet', 'Galvanised steel sheet', 'kg', 36, 40, 46, 'published', 'About 40,000 EGP per tonne, 2026 market pages'),
  r('ductwork', 'Duct fabrication, supports and erection', 'm²', 90, 135, 190, 'derived', 'Published 250 to 400 EGP/m² for uninsulated duct in place, less the sheet'),
  r('insulation', 'Duct insulation with vapour barrier', 'm²', 150, 225, 300, 'derived', 'Published insulated less uninsulated duct price'),
  r('flex', 'Insulated flexible duct', 'm', 120, 185, 250, 'published', 'Egyptian duct price page, 2026 (low reliability)'),
  r('copper12', 'Refrigerant pipe pair in place, to 12,000 Btu/h', 'm', 850, 950, 1100, 'published', COPPER),
  r('copper18', 'Refrigerant pipe pair in place, 18,000 Btu/h', 'm', 850, 1050, 1200, 'published', COPPER),
  r('copper24', 'Refrigerant pipe pair in place, 24,000 Btu/h', 'm', 1050, 1250, 1450, 'published', COPPER),
  r('copper36', 'Refrigerant pipe pair in place, 30,000 to 36,000 Btu/h', 'm', 1250, 1550, 1850, 'published', COPPER),
  r('copper60', 'Refrigerant pipe pair in place, 48,000 Btu/h and larger', 'm', 1600, 2000, 2400, 'assumed', 'Above the published sizes: raised from the 36,000 Btu/h rate'),
  r('drain', 'Condensate drain, uPVC', 'm', 100, 150, 200, 'published', 'Cool-Fix, 2026'),
  r('drainPump', 'Condensate drain pump at the unit, supplied and fitted', 'no.', 3000, 5500, 9500, 'assumed', 'No Egyptian dealer price found; one import shop asks about 9,200 EGP for a mini pump (Ubuy, 2026). Enter your price'),
  r('supplyTerminal', 'Supply diffuser with plenum box and damper', 'no.', 700, 1100, 1600, 'assumed', 'No published price found'),
  r('returnTerminal', 'Return or exhaust grille', 'no.', 500, 800, 1200, 'assumed', 'No published price found'),
  r('damper', 'Volume damper', 'no.', 350, 550, 800, 'assumed', 'No published price found'),
  r('connector', 'Canvas connector at the unit', 'no.', 300, 450, 700, 'assumed', 'No published price found'),
  r('install', 'Set, connect and start a unit to 60,000 Btu/h', 'no.', 2000, 3500, 5000, 'assumed', 'No published price found'),
  r('installLarge', 'Set, connect and start a larger unit', 'no.', 8000, 14000, 22000, 'assumed', 'No published price found'),
  r('stand', 'Outdoor unit stand and vibration mounts', 'no.', 800, 1300, 2000, 'assumed', 'No published price found'),
  r('power', 'Power supply, isolator and cable at the unit', 'no.', 2500, 4500, 7000, 'assumed', 'No published price found. Panels and risers are not included'),
  r('balance', 'Test and balance', 'no.', 100, 175, 300, 'assumed', 'Per air terminal. No published price found')
];
