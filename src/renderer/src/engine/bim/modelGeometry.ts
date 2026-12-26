/** Triangles and edges of the solids as plain arrays, for the 3D view: one set per system and level. */
import { type BimElement, type BimModel, type SystemId, type V3, boxOfElement } from './bimTypes';
import { partMesh } from './mesh';

export interface Solids { pos: Float32Array; normal: Float32Array; edge: Float32Array; /** First triangle of each element. */ from: Uint32Array }
export interface GeoGroup extends Solids { system: SystemId; levelId: string; support: boolean; /** Places of the elements in the list of the model. */ owner: Uint32Array }
export interface ModelGeometry { center: V3; groups: GeoGroup[] }

export function solidsOf(list: readonly BimElement[], c: V3): Solids {
  const pos: number[] = [];
  const normal: number[] = [];
  const edge: number[] = [];
  const from = new Uint32Array(list.length);
  list.forEach((e, n) => {
    from[n] = pos.length / 9;
    for (const p of e.parts) {
      const m = partMesh(p, 12);
      const v = m.v.map((q): V3 => [q[0] - c[0], q[1] - c[1], q[2] - c[2]]);
      const line = (a: V3, b: V3): void => { edge.push(a[0], a[1], a[2], b[0], b[1], b[2]); };
      for (const f of m.faces) for (let i = 1; i + 1 < f.length; i++) {
        const [a, b, d] = [v[f[0]], v[f[i]], v[f[i + 1]]];
        const [ux, uy, uz, wx, wy, wz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], d[0] - a[0], d[1] - a[1], d[2] - a[2]];
        const [x, y, z] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
        const l = Math.hypot(x, y, z) || 1;
        for (const q of [a, b, d]) { pos.push(q[0], q[1], q[2]); normal.push(x / l, y / l, z / l); }
      }
      if (p.k === 'prism') for (const f of m.faces.slice(-(m.v.length / 2))) { line(v[f[0]], v[f[1]]); line(v[f[1]], v[f[2]]); line(v[f[2]], v[f[3]]); }
      else for (const f of m.faces.slice(0, 2)) f.forEach((a, i) => line(v[a], v[f[(i + 1) % f.length]]));
    }
  });
  return { pos: new Float32Array(pos), normal: new Float32Array(normal), edge: new Float32Array(edge), from };
}

export function modelGeometry(model: BimModel): ModelGeometry {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const sets = new Map<string, number[]>();
  model.elements.forEach((e, i) => {
    if (e.disc !== 'BUILDING') { const b = boxOfElement(e); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[3]); y1 = Math.max(y1, b[4]); }
    const k = `${e.system}|${e.levelId}|${e.cat === 'support'}`;
    const list = sets.get(k);
    if (list) list.push(i); else sets.set(k, [i]);
  });
  const center: V3 = x1 >= x0 ? [(x0 + x1) / 2, (y0 + y1) / 2, 0] : [0, 0, 0];
  const groups = [...sets.values()].map((owner): GeoGroup => {
    const e = model.elements[owner[0]];
    return { system: e.system, levelId: e.levelId, support: e.cat === 'support', owner: new Uint32Array(owner), ...solidsOf(owner.map((i) => model.elements[i]), center) };
  });
  return { center, groups };
}
