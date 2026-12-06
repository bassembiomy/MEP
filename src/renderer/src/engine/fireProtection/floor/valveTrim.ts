/**
 * Naming and sizing rules shared by the zone control valve assembly (sub-project 7; since sub-project 9 the assembly itself
 * is built by `zoneAssembly.ts`, one model for every view). Pure.
 */

/**
 * Level tag built word by word: a word of digits stays whole, any other word gives its first letter in upper case plus
 * its digits. "Level 1" → L1, "Ground Floor" → GF, "B1" → B1, "Roof" → R.
 */
export function levelTag(name: string): string {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => (/^\d+$/.test(w) ? w : w[0].toUpperCase() + (w.match(/\d+/g)?.join('') ?? '')))
    .join('');
}

/** NFPA 13-2019 Table 16.10.4.2: drain size for the feed (riser) size. */
export function drainSizeIn(feedIn: number): number {
  if (feedIn <= 2) return 0.75;
  if (feedIn <= 3.5) return 1.25;
  return 2;
}
