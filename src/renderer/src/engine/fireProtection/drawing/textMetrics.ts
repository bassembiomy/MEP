/** Real text widths: Arial at the width factor of the text style, so that layout, preview and AutoCAD agree. */

/** Width factor (DXF group 41) of every text in the drawings. */
export const TEXT_WIDTH_FACTOR = 0.85;
/** Arial em size per unit of capital height (AutoCAD text height = capital height). */
export const EM_PER_CAP_HEIGHT = 1.397;
/** Fonts that stand in for Arial (Liberation Sans) have lower capitals and so plot up to 4 % wider. */
const FONT_MARGIN = 1.04;

/** Arial advance widths for ASCII 32..126, 1/1000 em. */
const ARIAL = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584
];

/** Transliteration of the non-ASCII symbols used by the drawing generators. */
const TRANSLIT: Record<string, string> = {
  'Ø': '%%c', 'ø': '%%c', '⌀': '%%c', '°': '%%d', '±': '%%p',
  '½': '1/2', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '²': '2', '³': '3',
  '×': 'x', '·': '.', '•': '*', '—': '-', '–': '-', '−': '-', '‐': '-',
  '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '§': 'SEC.', '≥': '>=', '≤': '<=', '≈': '~',
  '→': '->', '←': '<-', '↑': '^', '↓': 'v', 'µ': 'u', 'Δ': 'D', 'é': 'e', 'è': 'e', 'ü': 'u', 'ö': 'o', 'ä': 'a'
};

/** 7-bit ASCII text for TEXT group 1 (≤ 250 chars). AutoCAD %%-codes are kept. */
export function cleanText(t: string): string {
  let out = '';
  for (const ch of t) {
    const cp = ch.codePointAt(0) ?? 0x20;
    if (cp < 0x20) out += ' ';
    else if (cp <= 0x7e) out += ch;
    else {
      const tr = TRANSLIT[ch] ?? '?';
      // Mixed number: 2½ → 2-1/2 (not 21/2)
      out += /^\d\/\d$/.test(tr) && /\d$/.test(out) ? '-' + tr : tr;
    }
  }
  out = out.replace(/\s+$/, '');
  if (out.length === 0) out = ' ';
  return out.length > 250 ? out.slice(0, 250) : out;
}

/** Width of a text of capital height h, in the unit of h. %%c, %%d and %%p count as one character. */
export function measureText(h: number, s: string): number {
  const t = cleanText(s).replace(/%%[uUoO]/g, '').replace(/%%[cC]/g, 'O').replace(/%%[dDpP]/g, '+').replace(/%%%/g, '%');
  let w = 0;
  for (const ch of t) {
    const k = ch.charCodeAt(0) - 32;
    w += k >= 0 && k < ARIAL.length ? ARIAL[k] : 722;
  }
  return (w / 1000) * EM_PER_CAP_HEIGHT * FONT_MARGIN * TEXT_WIDTH_FACTOR * h;
}

/** Largest height not above h at which the text fits the width (never below min). */
export const fitTextHeight = (s: string, h: number, width: number, min = 1.2): number => Math.max(min, Math.min(h, width / Math.max(measureText(1, s), 1e-6)));
