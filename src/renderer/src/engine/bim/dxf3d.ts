/** 3D DXF in millimetres (AutoCAD R12 format, opens in every version): one polyface mesh per element, a layer per system. */
import { type BimModel, SYSTEMS } from './bimTypes';
import { partMesh } from './mesh';

export function writeDxf3d(m: BimModel): string {
  const out: string[] = [];
  const g = (...a: (string | number)[]): void => { for (let i = 0; i < a.length; i += 2) out.push(String(a[i]), String(a[i + 1])); };
  const f = (v: number): string => (v * 1000).toFixed(2);
  const layers = [...new Set(m.elements.map((e) => e.system))].map((s) => ({ name: SYSTEMS[s].layer, aci: SYSTEMS[s].aci }));
  if (m.elements.some((e) => e.cat === 'support')) layers.push({ name: 'M-HANG-SUPT', aci: 8 });
  g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC');
  g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0, 0, 'ENDTAB');
  g(0, 'TABLE', 2, 'LAYER', 70, layers.length + 1, 0, 'LAYER', 2, '0', 70, 0, 62, 7, 6, 'CONTINUOUS');
  for (const l of layers) g(0, 'LAYER', 2, l.name, 70, 0, 62, l.aci, 6, 'CONTINUOUS');
  g(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  for (const e of m.elements) {
    const layer = e.cat === 'support' ? 'M-HANG-SUPT' : SYSTEMS[e.system].layer;
    const v: string[][] = [];
    const faces: number[][] = [];
    const flush = (): void => {
      if (!faces.length) return;
      g(0, 'POLYLINE', 8, layer, 66, 1, 10, 0, 20, 0, 30, 0, 70, 64, 71, v.length, 72, faces.length);
      for (const q of v) g(0, 'VERTEX', 8, layer, 10, q[0], 20, q[1], 30, q[2], 70, 192);
      for (const q of faces) { g(0, 'VERTEX', 8, layer, 10, 0, 20, 0, 30, 0, 70, 128); q.forEach((i, k) => g(71 + k, i)); }
      g(0, 'SEQEND', 8, layer);
      v.length = 0;
      faces.length = 0;
    };
    for (const p of e.parts) {
      const q = partMesh(p, 12);
      if (v.length + q.v.length > 8000) flush();
      const at = v.length;
      v.push(...q.v.map((w) => w.map(f)));
      for (const face of q.faces) for (let i = 1; i + 1 < face.length; i += 2) {
        // up to four corners a face; inner edges are invisible (negative)
        const last = i + 2 >= face.length;
        const c = last ? [face[0], face[i], face[i + 1]] : [face[0], face[i], face[i + 1], face[i + 2]];
        const ids = c.map((k) => k + at + 1);
        if (i > 1) ids[0] = -ids[0];
        if (!last && i + 3 < face.length) ids[3] = -ids[3];
        faces.push(ids);
      }
    }
    flush();
  }
  g(0, 'ENDSEC', 0, 'EOF');
  return out.join('\r\n') + '\r\n';
}
