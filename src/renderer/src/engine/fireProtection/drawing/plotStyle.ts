/**
 * MEP-MONO.ctb: every colour plots black with the lineweight of its layer; grey background colours plot at 50 %.
 * File format: PIA header, then checksum, plain length and packed length (little endian), then a zlib stream.
 */
export const CTB_NAME = 'MEP-MONO.ctb';

const SCREENED = new Set([8, 9, 250, 251, 252, 253, 254, 255]);
const BLACK = -1040187392; // 0xC2000000: true colour, RGB 0,0,0
const LINEWEIGHTS = [0, 0.05, 0.09, 0.1, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.53, 0.6, 0.65, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11];

function content(): string {
  const names = Array.from({ length: 255 }, (_, i) => `Color_${i + 1}`);
  const styles = names.map((n, i) =>
    [
      ` ${i}{`, `  name="${n}`, `  localized_name="${n}`, '  description="', `  color=${BLACK}`, `  mode_color=${BLACK}`, '  color_policy=1',
      '  physical_pen_number=0', '  virtual_pen_number=0', `  screen=${SCREENED.has(i + 1) ? 50 : 100}`, '  linepattern_size=0.5', '  linetype=31',
      '  adaptive_linetype=TRUE', '  lineweight=0', '  fill_style=73', '  end_style=4', '  join_style=5', ' }'
    ].join('\n')
  );
  return [
    'description="Monochrome, layer lineweights', 'aci_table_available=TRUE', 'scale_factor=1.0', 'apply_factor=FALSE', 'custom_lineweight_display_units=0',
    'aci_table{', ...names.map((n, i) => ` ${i}="${n}`), '}', 'plot_style{', ...styles, '}',
    'custom_lineweight_table{', ...LINEWEIGHTS.map((w, i) => ` ${i}=${w.toFixed(2)}`), '}', '\0'
  ].join('\n');
}

function adler32(d: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const v of d) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib stream with stored (uncompressed) blocks: valid for every zlib reader and needs no library. */
function zlibStored(d: Uint8Array): Uint8Array {
  const max = 65535;
  const n = Math.ceil(d.length / max);
  const out = new Uint8Array(2 + n * 5 + d.length + 4);
  const v = new DataView(out.buffer);
  out.set([0x78, 0x01]);
  let o = 2;
  for (let i = 0; i < n; i++) {
    const part = d.subarray(i * max, (i + 1) * max);
    out[o] = i === n - 1 ? 1 : 0;
    v.setUint16(o + 1, part.length, true);
    v.setUint16(o + 3, ~part.length & 0xffff, true);
    out.set(part, o + 5);
    o += 5 + part.length;
  }
  v.setUint32(o, adler32(d), false);
  return out;
}

export function monochromeCtb(): Uint8Array {
  const enc = new TextEncoder();
  const plain = enc.encode(content());
  const packed = zlibStored(plain);
  const head = enc.encode('PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec');
  const out = new Uint8Array(head.length + 12 + packed.length);
  const v = new DataView(out.buffer);
  out.set(head);
  v.setUint32(head.length, adler32(packed), true);
  v.setUint32(head.length + 4, plain.length, true);
  v.setUint32(head.length + 8, packed.length, true);
  out.set(packed, head.length + 12);
  return out;
}
