/**
 * Minimal ZIP writer (sub-project 6): stored (uncompressed) entries, CRC-32, UTF-8 names (general purpose flag
 * bit 11), fixed DOS time 1980-01-01 00:00 so the same files always give the same bytes, central directory and
 * end-of-central-directory record. No dependency: runs in the renderer, in the browser and under Node.
 */

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const FLAG_UTF8 = 0x0800;
const VERSION = 20;

export function makeZip(files: { name: string; data: string | Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const entries = files.map((f) => {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    return { name, data, crc: crc32(data) };
  });
  if (entries.length > 0xffff) throw new Error('makeZip: too many files');

  let total = 22;
  for (const e of entries) {
    if (e.data.length > 0xfffffffe) throw new Error('makeZip: file too large (ZIP64 is not supported)');
    total += 30 + e.name.length + e.data.length + 46 + e.name.length;
  }
  if (total > 0xfffffffe) throw new Error('makeZip: archive too large (ZIP64 is not supported)');

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let o = 0;
  const offsets: number[] = [];

  for (const e of entries) {
    offsets.push(o);
    dv.setUint32(o, 0x04034b50, true);
    dv.setUint16(o + 4, VERSION, true);
    dv.setUint16(o + 6, FLAG_UTF8, true);
    dv.setUint16(o + 8, 0, true); // stored
    dv.setUint16(o + 10, DOS_TIME, true);
    dv.setUint16(o + 12, DOS_DATE, true);
    dv.setUint32(o + 14, e.crc, true);
    dv.setUint32(o + 18, e.data.length, true);
    dv.setUint32(o + 22, e.data.length, true);
    dv.setUint16(o + 26, e.name.length, true);
    dv.setUint16(o + 28, 0, true);
    out.set(e.name, o + 30);
    out.set(e.data, o + 30 + e.name.length);
    o += 30 + e.name.length + e.data.length;
  }

  const cdStart = o;
  entries.forEach((e, i) => {
    dv.setUint32(o, 0x02014b50, true);
    dv.setUint16(o + 4, VERSION, true); // version made by
    dv.setUint16(o + 6, VERSION, true); // version needed
    dv.setUint16(o + 8, FLAG_UTF8, true);
    dv.setUint16(o + 10, 0, true);
    dv.setUint16(o + 12, DOS_TIME, true);
    dv.setUint16(o + 14, DOS_DATE, true);
    dv.setUint32(o + 16, e.crc, true);
    dv.setUint32(o + 20, e.data.length, true);
    dv.setUint32(o + 24, e.data.length, true);
    dv.setUint16(o + 28, e.name.length, true);
    dv.setUint16(o + 30, 0, true); // extra
    dv.setUint16(o + 32, 0, true); // comment
    dv.setUint16(o + 34, 0, true); // disk
    dv.setUint16(o + 36, 0, true); // internal attrs
    dv.setUint32(o + 38, 0, true); // external attrs
    dv.setUint32(o + 42, offsets[i], true);
    out.set(e.name, o + 46);
    o += 46 + e.name.length;
  });

  dv.setUint32(o, 0x06054b50, true);
  dv.setUint16(o + 4, 0, true);
  dv.setUint16(o + 6, 0, true);
  dv.setUint16(o + 8, entries.length, true);
  dv.setUint16(o + 10, entries.length, true);
  dv.setUint32(o + 12, o - cdStart, true);
  dv.setUint32(o + 16, cdStart, true);
  dv.setUint16(o + 20, 0, true);
  return out;
}
