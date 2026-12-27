/** Fire protection families: sprinkler pipework and heads, control valve assemblies, standpipes, agent systems, pump room, tank. */
import type { FireDesignResult } from '../fireProtection/fpTypes';
import type { FireProject, Level } from '../fireProtection/project/fireProjectTypes';
import { resolveLevel } from '../fireProtection/project/fireProjectModel';
import { standpipeAnchor } from '../fireProtection/riser/riserPlanOverlay';
import { tankParts } from './tankFamily';
import { pumpRoomFrame, tankPolygonUnits } from '../fireProtection/project/pumpRoomPlacement';
import { formatPipeSize } from '../fireProtection/standards/pipeData';
import { type BimElement, type BimLevel, type LevelZones, type Part, type V2, type V3, box, dist3, lerp, rod } from './bimTypes';
import { PlacedParts } from './clash';
import { segDist } from './geom2';
import type { ToWorld } from './fromHvac';
import { type PipeEdge, buildPipes, steelOd } from './pipeFamilies';

export const upright = (z: LevelZones): boolean => z.ceiling === null;
export function fireDepth(l: Level | null): number {
  const list = l?.generated.floorPiping?.systems.flatMap((s) => s.segments.filter((q) => q.role !== 'drop').map((q) => steelOd(q.nominalIn))) ?? [];
  return list.length ? Math.max(...list) : 0;
}
interface Floor { level: BimLevel; zones: LevelZones; at: ToWorld; mpu: number }
const size = (n: number): string => { try { return formatPipeSize(n); } catch { return n ? `${n} in` : ''; } };

export function fireElements(p: FireProject, result: FireDesignResult | null, floors: readonly Floor[], /** What stands already. */ there: readonly BimElement[] = []): BimElement[] {
  const out: BimElement[] = [];
  const main = (f: Floor): number => f.zones.bands.find((b) => b.band === 'sprinkler')?.z ?? f.zones.beamBottom - 0.15;
  const sr = p.generated.riser;
  /** Floors whose sprinklers have no standpipe to take water from. */
  const own: { f: Floor; at: V2; z: number; feed: number }[] = [];
  const near = new PlacedParts(there.filter((e) => e.cat !== 'wall'), 0.025);
  for (const f of floors) {
    const src = p.levels.find((l) => l.id === f.level.fire);
    if (!src) continue;
    const r = resolveLevel(p, src.id);
    const owner = p.levels.find((l) => l.id === r.ownerId)!;
    const zm = main(f);
    const elev = f.level.elev;
    const base = { disc: 'FIRE' as const, levelId: f.level.id };
    const roomName = new Map(r.rooms.map((q) => [q.id, q.name]));
    owner.generated.floorPiping?.systems.forEach((s, si) => {
      const net = `F-${f.level.id}-${si}`;
      const byId = new Map(s.nodes.map((n) => [n.id, n]));
      const up = upright(f.zones);
      // pendent heads at the ceiling, upright heads 0.1 m below the slab
      const headZ = up ? f.zones.soffit - 0.1 : f.zones.ceiling!;
      const pos = (id: string): V3 => {
        const n = byId.get(id)!;
        const [x, y] = f.at(n.x, n.y);
        return [x, y, n.kind === 'head' ? headZ + (up ? -0.05 : 0.05) : zm];
      };
      const edges: PipeEdge[] = [];
      for (const q of s.segments) {
        const [a, b] = [pos(q.to), pos(q.from)];
        const od = steelOd(q.nominalIn);
        const e = { od, nominalIn: q.nominalIn, label: size(q.nominalIn), props: { Role: q.role, Schedule: q.schedule } };
        const flat = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (flat > 0.02 && Math.abs(a[2] - b[2]) > 0.02) {
          // branch at the main level, then a drop or sprig to the head
          const c: V3 = [b[0], b[1], a[2]];
          edges.push({ id: q.id, a, b: c, ...e }, { id: `${q.id}-d`, a: c, b, ...e });
        } else edges.push({ id: q.id, a, b, ...e });
      }
      const fv = s.nodes.find((n) => n.kind === 'fcva');
      const fp = owner.generated.floorPiping!;
      if (fv) {
        const [x, y] = f.at(fp.riser.x, fp.riser.y);
        const v = pos(fv.id);
        const feed = s.segments.filter((q) => q.to === fv.id || q.from === fv.id).reduce((m, q) => Math.max(m, q.nominalIn), 2);
        // the floor takes its water from the standpipe of its stair, which stands beside the riser point of the plan
        const stair = r.stairAreas.find((q) => q.id === fp.riser.stairId);
        const pipe = stair && sr?.standpipes.some((q) => q.tag === stair.tag && q.levelIds.includes(src.id)) ? standpipeAnchor(owner, stair) : null;
        if (!pipe) own.push({ f, at: [x, y], z: v[2], feed });
        const from = pipe ? f.at(pipe.x, pipe.y) : ([x, y] as V2);
        // square to the building: along the side of the stair first, then to the valves
        const turn: V3 = Math.abs(from[1] - v[1]) > 0.05 && Math.abs(from[0] - v[0]) > 0.05 ? [from[0], v[1], zm] : [...from, zm];
        if (turn[1] !== from[1]) edges.push({ id: 'riser-side', a: [...from, zm], b: turn, od: steelOd(feed), nominalIn: feed, label: size(feed) });
        if (Math.hypot(from[0] - v[0], from[1] - v[1]) > 0.05) edges.push({ id: 'riser-link', a: turn, b: v, od: steelOd(feed), nominalIn: feed, label: size(feed) });
      }
      out.push(...buildPipes(edges, { prefix: `${net}-`, disc: 'FIRE', system: 'SPRINKLER', levelId: f.level.id, material: 'steel', nets: [net], soffit: f.zones.soffit }));
      for (const n of s.nodes) {
        if (n.kind !== 'head') continue;
        const [x, y] = f.at(n.x, n.y);
        const parts: Part[] = up
          ? [rod([x, y, headZ - 0.05], [x, y, headZ - 0.02], 0.013), rod([x, y, headZ - 0.02], [x, y, headZ], 0.006), rod([x, y, headZ], [x, y, headZ + 0.002], 0.014)]
          : [rod([x, y, headZ + 0.05], [x, y, headZ], 0.013), rod([x, y, headZ], [x, y, headZ - 0.006], 0.035), rod([x, y, headZ - 0.006], [x, y, headZ - 0.035], 0.006), rod([x, y, headZ - 0.035], [x, y, headZ - 0.037], 0.014)];
        out.push({ ...base, id: `${net}-${n.id}`, system: 'SPRINKLER', cat: 'sprinkler', family: up ? 'Upright sprinkler' : 'Pendent sprinkler with escutcheon', type: `K${n.k ?? 5.6}`, parts, nets: [net], ref: 'NFPA 13: deflector 1 to 12 in below the ceiling', props: { Mark: n.label, Room: roomName.get(n.roomId ?? '') ?? '', Hazard: n.hazard ?? '' } });
      }
      // the valves of the floor sit one after the other on the pipe from the riser
      const line: V3[] = [];
      const link = edges.find((e) => e.id === 'riser-link');
      if (link) line.push(link.a, link.b); else if (fv) line.push(pos(fv.id));
      for (let n = -1; line.length && n !== line.length && line.length < 12; ) {
        n = line.length;
        const last = line[n - 1];
        const next = edges.filter((e) => !e.id.startsWith('riser-') && !e.id.endsWith('-d') && Math.min(dist3(e.a, last), dist3(e.b, last)) < 0.01 && !(n > 1 && (dist3(e.a, line[n - 2]) < 0.01 || dist3(e.b, line[n - 2]) < 0.01))).sort((p, q) => q.od - p.od)[0];
        if (next) line.push(dist3(next.a, last) < 0.01 ? next.b : next.a);
      }
      const whole = line.slice(1).reduce((a, q, i) => a + dist3(q, line[i]), 0);
      const gap = Math.min(0.4, whole / (s.trim.length + 1));
      const onLine = (k: number): V2 | null => {
        let d = (k + 1) * gap;
        for (let i = 1; i < line.length; i++) { const l = dist3(line[i], line[i - 1]); if (d <= l) { const q = lerp(line[i - 1], line[i], d / l); return [q[0], q[1]]; } d -= l; }
        return null;
      };
      const big = steelOd(Math.max(2, ...s.trim.map((t) => t.sizeIn)));
      // the test and drain valve hangs below the pipe, or turns to a side where something is under it
      const drainValve = (x: number, y: number, od: number): Part[] => {
        const r = big / 2;
        const turns: Part[][] = [
          [rod([x, y, zm], [x, y, zm - r - 0.12], od / 2), box(x, y, od * 1.6, od * 1.6, zm - r - 0.2, zm - r - 0.12)],
          ...([[1, 0], [-1, 0], [0, 1], [0, -1]] as V2[]).map(([u, v]): Part[] => [rod([x, y, zm], [x + u * (r + 0.12), y + v * (r + 0.12), zm], od / 2), box(x + u * (r + 0.16), y + v * (r + 0.16), od * 1.6, od * 1.6, zm - od * 0.8, zm + od * 0.8)])
        ];
        // a side along the pipe itself is no way out
        const onPipe = (q: Part[]): boolean => q !== turns[0] && line.some((b, i) => i > 0 && segDist(q[0].k === 'rod' ? [q[0].b[0], q[0].b[1]] : [x, y], [line[i - 1][0], line[i - 1][1]], [b[0], b[1]]) < r);
        return turns.find((q) => !onPipe(q) && !near.count([{ ...base, id: 't', system: 'SPRINKLER', cat: 'valve', family: '', type: '', parts: q, nets: [], ref: '' }], false, 1)) ?? turns[0];
      };
      s.trim.forEach((t, i) => {
        const [x, y] = onLine(t.kind === 'tamper-switch' ? s.trim.findIndex((q) => q.kind === 'control-valve') : i) ?? f.at(t.x, t.y);
        const od = steelOd(t.sizeIn);
        const names: Record<string, string> = { 'control-valve': 'Zone control valve with tamper switch', 'tamper-switch': 'Tamper switch', 'check-valve': 'Check valve', 'flow-switch': 'Water flow switch', 'pressure-gauge': 'Pressure gauge', 'test-drain': 'Test and drain valve' };
        const small = t.kind === 'pressure-gauge' || t.kind === 'tamper-switch';
        out.push({ ...base, id: `${net}-trim${i}`, system: 'SPRINKLER', cat: 'valve', family: names[t.kind] ?? t.kind, type: size(t.sizeIn), parts: t.kind === 'tamper-switch' ? [box(x + big * 0.9, y, 0.08, 0.08, zm - 0.04, zm + 0.04)] : small ? [rod([x, y, zm], [x, y, zm + big / 2 + 0.05], 0.008), rod([x, y, zm + big / 2 + 0.05], [x, y, zm + big / 2 + 0.11], 0.04)] : t.kind === 'test-drain' ? drainValve(x, y, od) : [box(x, y, od * 1.4, od * 1.4, zm - od * 0.7, zm + od * 0.7), rod([x, y, zm + od * 0.7], [x, y, zm + od * 1.5], 0.012), rod([x, y, zm + od * 1.5], [x, y, zm + od * 1.5 + 0.02], od * 0.6)], nets: [net], ref: t.reference, props: { Tag: t.tag } });
      });
    });
    owner.generated.agents?.forEach((a) => {
      const net = `F-${f.level.id}-ag-${a.roomId}`;
      const nz = Math.max(zm, elev + a.heightM);
      const edges = a.pipes.map((q, i): PipeEdge => ({ id: `p${i}`, a: [...f.at(q.x1, q.y1), nz], b: [...f.at(q.x2, q.y2), nz], od: steelOd(q.sizeIn), nominalIn: q.sizeIn, label: size(q.sizeIn) }));
      a.nozzles.forEach((n, i) => {
        const q = f.at(n.x, n.y);
        const zn = f.zones.ceiling ?? nz - 0.2;
        const at = nearestSize(edges, [q[0], q[1], nz]);
        if (n.tier === 1) edges.push({ id: `n${i}`, a: [...q, nz], b: [...q, zn], od: at.od, nominalIn: at.nominalIn, label: at.label });
        out.push({ ...base, id: `${net}-n${i}`, system: 'AGENT', cat: 'nozzle', family: `${a.agent === 'co2' ? 'CO2' : 'Clean agent'} nozzle`, type: a.agent, parts: [rod([...q, zn], [...q, zn - 0.05], 0.02)], nets: [net], ref: a.agent === 'co2' ? 'NFPA 12' : 'NFPA 2001', props: { Room: a.roomName } });
      });
      const first = a.pipes[0];
      if (first) {
        const [x, y] = f.at(first.x1, first.y1);
        for (let i = 0; i < a.cylinders.count; i++) out.push({ ...base, id: `${net}-c${i}`, system: 'AGENT', cat: 'tank', family: 'Agent cylinder with valve', type: a.cylinders.label, parts: [rod([x + i * 0.45, y, elev], [x + i * 0.45, y, elev + 1.4], 0.19), rod([x + i * 0.45, y, elev + 1.4], [x + i * 0.45, y, elev + 1.6], 0.05)], nets: [net], ref: 'Typical cylinder size, confirm with the listed system maker', props: { Room: a.roomName } });
        edges.push({ id: 'up', a: [x, y, elev + 1.6], b: [x, y, nz], od: steelOd(first.sizeIn), nominalIn: first.sizeIn, label: size(first.sizeIn) });
      }
      out.push(...buildPipes(edges, { prefix: `${net}-`, disc: 'FIRE', system: 'AGENT', levelId: f.level.id, material: 'steel', nets: [net], soffit: f.zones.soffit }));
    });
    owner.extinguisherLayout?.units.forEach((u) => {
      const [x, y] = f.at(u.x, u.y);
      out.push({ ...base, id: `F-${f.level.id}-ext-${u.id}`, system: 'STANDPIPE', cat: 'extinguisher', family: 'Portable extinguisher on bracket', type: u.unitId, parts: [rod([x, y, elev + 0.85], [x, y, elev + 1.35], 0.08), rod([x, y, elev + 1.35], [x, y, elev + 1.45], 0.025)], nets: [`F-ext-${u.id}`], ref: 'NFPA 10: handle no higher than 1.53 m', props: { Tag: u.tag } });
    });
  }
  // standpipes through the floors
  sr?.standpipes.forEach((st) => {
    const on = floors.filter((f) => f.level.fire && st.levelIds.includes(f.level.fire));
    const edges: PipeEdge[] = [];
    let last: V3 | null = null;
    const od = steelOd(st.sizeIn);
    on.forEach((f, i) => {
      const r = resolveLevel(p, f.level.fire!);
      const stair = r.stairAreas.find((q) => q.tag === st.tag);
      const owner = p.levels.find((l) => l.id === r.ownerId)!;
      if (!stair) return;
      const a = standpipeAnchor(owner, stair);
      const [x, y] = f.at(a.x, a.y);
      const e = { od, nominalIn: st.sizeIn, label: size(st.sizeIn), props: { Tag: st.tag } };
      const z = f.level.elev;
      if (last && Math.hypot(last[0] - x, last[1] - y) > 0.02) {
        // the stair stands elsewhere on this floor: the pipe crosses under the slab, not inside it
        const under = Math.min(z - 0.3, main(on[i - 1]));
        const was = edges[edges.length - 1];
        was.b = [last[0], last[1], under];
        edges.push({ id: `o${i}`, a: was.b, b: [x, y, under], ...e }, { id: `w${i}`, a: [x, y, under], b: [x, y, z], ...e });
      }
      const top: V3 = [x, y, i === on.length - 1 ? Math.max(z + 1.5, owner.generated.floorPiping?.riser.stairId === stair.id && owner.generated.floorPiping.systems.some((q) => q.nodes.some((n) => n.kind === 'fcva')) ? main(f) : 0) : on[i + 1].level.elev];
      edges.push({ id: `v${i}`, a: [x, y, z], b: top, ...e });
      last = top;
      out.push({ id: `F-hv-${st.tag}-${f.level.id}`, disc: 'FIRE', system: 'STANDPIPE', cat: 'valve', family: 'Hose valve 2-1/2 in with cap', type: size(2.5), levelId: f.level.id, parts: [rod([x, y, z + 1.1], [x + 0.25, y, z + 1.1], steelOd(2.5) / 2), rod([x + 0.25, y, z + 1.1], [x + 0.25, y - 0.12, z + 1.1], 0.05), rod([x + 0.25, y, z + 1.1], [x + 0.25, y, z + 1.28], 0.012), rod([x + 0.25, y, z + 1.28], [x + 0.25, y, z + 1.3], 0.07)], nets: ['F-riser'], ref: 'NFPA 14: hose connection 0.9 to 1.5 m above the floor', props: { Tag: st.tag } });
    });
    if (on.length) out.push(...buildPipes(edges, { prefix: `F-sp-${st.tag}-`, disc: 'FIRE', system: 'STANDPIPE', levelId: on[0].level.id, material: 'steel', nets: ['F-riser', ...floors.flatMap((f) => [0, 1, 2].map((i) => `F-${f.level.id}-${i}`))] }));
  });
  // without a standpipe the sprinklers have a riser of their own, from the lowest of these floors to the highest
  const stages = own.filter((q, i) => own.findIndex((w) => w.f === q.f) === i).sort((a, b) => a.f.level.elev - b.f.level.elev);
  if (stages.length) {
    const edges: PipeEdge[] = [];
    const feed = Math.max(...stages.map((q) => q.feed));
    const e = { od: steelOd(feed), nominalIn: feed, label: size(feed), props: { Tag: 'Sprinkler riser' } };
    stages.forEach((q, i) => {
      const next = stages[i + 1];
      if (!i) edges.push({ id: 'foot', a: [...q.at, q.f.level.elev], b: [...q.at, q.z], ...e });
      if (!next) return;
      const apart = Math.hypot(next.at[0] - q.at[0], next.at[1] - q.at[1]) > 0.02;
      // where the riser point is elsewhere on the next floor, the pipe crosses at the height of the mains
      if (apart) edges.push({ id: `o${i}`, a: [...q.at, q.z], b: [...next.at, q.z], ...e });
      edges.push({ id: `v${i}`, a: [...next.at, q.z], b: [...next.at, next.z], ...e });
    });
    out.push(...buildPipes(edges, { prefix: 'F-riser-', disc: 'FIRE', system: 'STANDPIPE', levelId: stages[0].f.level.id, material: 'steel', nets: ['F-riser', ...stages.flatMap((q) => [0, 1, 2].map((i) => `F-${q.f.level.id}-${i}`))] }));
  }
  const fm = sr?.feedMain;
  const fmFloor = fm && floors.find((f) => f.level.fire === fm.levelId);
  if (fm && fmFloor) {
    const z = main(fmFloor);
    const edges = fm.segments.flatMap((s) => pts(s.points).slice(1).map((q, i): PipeEdge => ({ id: `${s.id}-${i}`, a: [...fmFloor.at(...pts(s.points)[i]), z], b: [...fmFloor.at(...q), z], od: steelOd(s.sizeIn), nominalIn: s.sizeIn, label: size(s.sizeIn), props: { Role: s.role } })));
    const f0 = fmFloor.at(fm.fdc.x, fm.fdc.y);
    edges.push({ id: 'fdc-drop', a: [...f0, z], b: [...f0, fmFloor.level.elev + 0.9], od: steelOd(fm.fdc.sizeIn), nominalIn: fm.fdc.sizeIn, label: size(fm.fdc.sizeIn) });
    // up from the discharge pipe of the pump room to the height of the main
    const room = pumpRoomFrame(p);
    const rf = room && floors.find((f) => f.level.fire === room.levelId);
    if (room && rf && result) for (const s of result.room.pipes.filter((q) => q.service === 'discharge')) for (const q of [s.points[0], s.points[s.points.length - 1]]) {
      const w = room.to(...q);
      const [x, y] = rf.at(w.x, w.y);
      const low = rf.level.elev + result.room.elevations.highLevelPipeM;
      if (Math.abs(low - z) > 0.03 && edges.some((e) => segDist([x, y], [e.a[0], e.a[1]], [e.b[0], e.b[1]]) < 0.01)) edges.push({ id: 'pump-up', a: [x, y, low], b: [x, y, z], od: steelOd(s.sizeIn), nominalIn: s.sizeIn, label: size(s.sizeIn) });
    }
    out.push(...buildPipes(edges, { prefix: 'F-main-', disc: 'FIRE', system: 'STANDPIPE', levelId: fmFloor.level.id, material: 'steel', nets: ['F-riser', 'F-pump'], soffit: fmFloor.zones.soffit }));
    fm.valves.forEach((v, i) => {
      const [x, y] = fmFloor.at(v.x, v.y);
      const od = steelOd(v.sizeIn);
      const zv = v.kind === 'fdc' ? fmFloor.level.elev + 0.9 : z;
      out.push({ id: `F-main-v${i}`, disc: 'FIRE', system: 'STANDPIPE', cat: 'valve', family: { 'riser-isolation': 'OS&Y gate valve, riser isolation', 'zone-isolation': 'OS&Y gate valve, zone isolation', check: 'Check valve', 'ball-drip': 'Automatic ball drip', fdc: 'Fire department connection' }[v.kind], type: size(v.sizeIn), levelId: fmFloor.level.id, parts: [box(x, y, od * 1.4, od * 1.4, zv - od * 0.7, zv + od * 0.7)], nets: ['F-riser', 'F-pump'], ref: 'NFPA 14 / NFPA 24', props: { Tag: v.tag } });
    });
  }
  // pump room and tank
  const frame = pumpRoomFrame(p);
  const pf = frame && floors.find((f) => f.level.fire === frame.levelId);
  if (frame && pf && result) {
    const e0 = pf.level.elev;
    const el = result.room.elevations;
    const W = (x: number, y: number): V2 => { const q = frame.to(x, y); return pf.at(q.x, q.y); };
    const base = { disc: 'FIRE' as const, system: 'FIRE-PUMP' as const, levelId: pf.level.id };
    const rect = (r: { x: number; y: number; w: number; h: number }): V2[] => [W(r.x, r.y), W(r.x + r.w, r.y), W(r.x + r.w, r.y + r.h), W(r.x, r.y + r.h)];
    const H: Record<string, number> = { 'fire-pump': 1.1, 'jockey-pump': 0.9, controller: 1.9, 'fuel-tank': 1.5, 'transfer-switch': 1.9 };
    for (const q of result.room.equipment) {
      const pit = q.kind === 'drain-pit';
      const z0 = e0 + (q.pad ? el.padTopM : 0);
      const parts: Part[] = pit ? [{ k: 'prism', pts: rect(q.rect as never), z0: e0 - 1, z1: e0 }] : [{ k: 'prism', pts: rect(q.rect as never), z0, z1: z0 + (H[q.kind] ?? 1) }];
      if (q.pad) parts.push({ k: 'prism', pts: rect(q.pad as never), z0: e0, z1: z0 });
      out.push({ ...base, id: `F-pr-${q.tag}`, cat: q.kind.includes('pump') ? 'pump' : 'equipment', family: { 'fire-pump': 'Fire pump with driver on common base', 'jockey-pump': 'Vertical multistage jockey pump', controller: 'Fire pump controller', 'fuel-tank': 'Diesel fuel tank', 'transfer-switch': 'Transfer switch', 'drain-pit': 'Drain pit' }[q.kind], type: q.label, parts, nets: ['F-pump'], ref: 'NFPA 20 layout; heights typical, confirm with the submittal', props: { Tag: q.tag } });
    }
    const zOf: Record<string, number> = { suction: el.pumpCLM, discharge: el.highLevelPipeM, test: el.highLevelPipeM, relief: el.highLevelPipeM, jockey: el.highLevelPipeM, sensing: 1.2, fuel: 0.4, exhaust: el.roofSoffitM - 0.4, drain: 0.1 };
    const segs = result.room.pipes.flatMap((s) => s.points.slice(1).map((q, i) => ({ s, i, a: W(...s.points[i]), b: W(...q), z: e0 + (zOf[s.service] ?? 1) })));
    const edges: PipeEdge[] = segs.map((g) => ({ id: `${g.s.id}-${g.i}`, a: [...g.a, g.z], b: [...g.b, g.z], od: steelOd(g.s.sizeIn), nominalIn: g.s.sizeIn, label: size(g.s.sizeIn), props: { Service: g.s.service } }));
    result.room.pipes.forEach((s) => [s.points[0], s.points[s.points.length - 1]].forEach((q, i) => {
      const w = W(...q);
      const z = e0 + (zOf[s.service] ?? 1);
      const nozzle = result.room.equipment.some((x) => x.kind.includes('pump') && [x.suctionNozzle, x.dischargeNozzle].some((n) => n && Math.hypot(n.x - q[0], n.y - q[1]) < 80));
      const other = segs.filter((g) => g.s !== s && Math.abs(g.z - z) > 0.1 && segDist(w, g.a, g.b) < 0.05)[0];
      const to = nozzle ? e0 + el.pumpCLM : other?.z;
      if (to !== undefined && Math.abs(to - z) > 0.1) edges.push({ id: `${s.id}-v${i}`, a: [...w, z], b: [...w, to], od: steelOd(s.sizeIn), nominalIn: s.sizeIn, label: size(s.sizeIn), props: { Service: s.service } });
    }));
    // engine exhaust from the top of the engine
    for (const s of result.room.pipes.filter((q) => q.service === 'exhaust')) edges.push({ id: `${s.id}-up`, a: [...W(...s.points[0]), e0 + el.padTopM + H['fire-pump'] - 0.05], b: [...W(...s.points[0]), e0 + zOf.exhaust], od: steelOd(s.sizeIn), nominalIn: s.sizeIn, label: size(s.sizeIn), props: { Service: s.service } });
    // drains fall into the pit; the pipe out of the pit lies under the floor
    const pit = result.room.equipment.find((q) => q.kind === 'drain-pit')?.rect;
    if (pit) for (const s of result.room.pipes.filter((q) => q.service === 'drain')) {
      const inPit = ([x, y]: readonly [number, number]): boolean => x > pit.x && x < pit.x + pit.w && y > pit.y && y < pit.y + pit.h;
      const end = s.points[s.points.length - 1];
      if (inPit(s.points[0])) { for (const e of edges) if (e.id.startsWith(`${s.id}-`)) { e.a = [e.a[0], e.a[1], e0 - 0.4]; e.b = [e.b[0], e.b[1], e0 - 0.4]; } continue; }
      const to: [number, number] = [Math.min(Math.max(end[0], pit.x + 80), pit.x + pit.w - 80), Math.min(Math.max(end[1], pit.y + 80), pit.y + pit.h - 80)];
      const e = { od: steelOd(s.sizeIn), nominalIn: s.sizeIn, label: size(s.sizeIn), props: { Service: s.service } };
      const corner = W(to[0], end[1]);
      edges.push({ id: `${s.id}-p0`, a: [...W(...end), e0 + zOf.drain], b: [...corner, e0 + zOf.drain], ...e }, { id: `${s.id}-p1`, a: [...corner, e0 + zOf.drain], b: [...W(...to), e0 + zOf.drain], ...e }, { id: `${s.id}-p2`, a: [...W(...to), e0 + zOf.drain], b: [...W(...to), e0 - 0.1], ...e });
    }
    // suction pipes go through the wall of the tank
    const wallOf = tankPolygonUnits(p)?.map(([x, y]) => pf.at(x, y));
    if (wallOf) for (const s of result.room.pipes.filter((q) => q.service === 'suction')) {
      const [a, b] = [W(...s.points[0]), W(...s.points[1])];
      const d = Math.min(...wallOf.map((q, i) => segDist(a, q, wallOf[(i + 1) % wallOf.length])));
      const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      if (d < 0.6) edges.push({ id: `${s.id}-in`, a: [a[0] + ((a[0] - b[0]) / l) * (d + 0.08), a[1] + ((a[1] - b[1]) / l) * (d + 0.08), e0 + zOf.suction], b: [...a, e0 + zOf.suction], od: steelOd(s.sizeIn), nominalIn: s.sizeIn, label: size(s.sizeIn), props: { Service: s.service } });
    }
    out.push(...buildPipes(edges, { prefix: 'F-pr-', disc: 'FIRE', system: 'FIRE-PUMP', levelId: pf.level.id, material: 'steel', nets: ['F-pump'] }));
    result.room.valves.forEach((v, i) => {
      if (v.kind === 'tamper-switch' || v.kind === 'pressure-gauge') return;
      const [x, y] = W(v.x, v.y);
      const od = steelOd(v.sizeIn);
      const z = e0 + (zOf[v.service] ?? 1);
      // a valve beside its pipe is on a short branch
      const near = edges.map((q) => { const l = Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]); const t = l < 1e-6 ? 0 : Math.min(1, Math.max(0, ((x - q.a[0]) * (q.b[0] - q.a[0]) + (y - q.a[1]) * (q.b[1] - q.a[1])) / (l * l))); const c = lerp(q.a, q.b, t); return { c, d: dist3(c, [x, y, z]) }; }).reduce((m, q) => (q.d < m.d ? q : m));
      const branch = near.d > od * 0.7 && near.d < 0.8 ? [rod(near.c, [x, y, z], od / 2)] : [];
      out.push({ ...base, id: `F-pr-v${i}`, cat: 'valve', family: v.kind.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), type: size(v.sizeIn), parts: [...branch, box(x, y, od * 1.5, od * 1.5, z - od * 0.75, z + od * 0.75), ...(v.kind === 'os&y-gate' ? [rod([x, y, z + od * 0.75], [x, y, z + od * 2], 0.015), rod([x, y, z + od * 2], [x, y, z + od * 2 + 0.02], od * 0.7)] : [])], nets: ['F-pump'], ref: 'NFPA 20 trim', props: { Tag: v.tag } });
    });
    const tank = tankPolygonUnits(p);
    if (tank) {
      const z0 = e0 + el.tankFloorM;
      out.push({ ...base, id: 'F-tank', cat: 'tank', family: `Fire water tank, ${result.tank.material.replace(/-/g, ' ').replace(/^grp\b/, 'GRP')}`, type: `${result.tank.providedEffectiveM3.toFixed(0)} m3`, parts: tankParts(tank.map(([x, y]) => pf.at(x, y)), { material: result.tank.material, wall: result.tank.material === 'reinforced-concrete' ? result.tank.wallThicknessMm / 1000 : 0.05, z0, height: result.tank.totalInternalHeightM, base: 0, compartments: result.tank.compartments, module: result.tank.material === 'steel-bolted' ? 1.22 : 1 }), nets: ['F-pump'], ref: 'NFPA 22', props: { 'Effective m3': Math.round(result.tank.providedEffectiveM3) } });
    }
  }
  return out;
}
const pts = (p: readonly number[]): V2[] => Array.from({ length: Math.floor(p.length / 2) }, (_, i) => [p[2 * i], p[2 * i + 1]]);
function nearestSize(edges: readonly PipeEdge[], p: V3): PipeEdge {
  return edges.reduce((b, e) => (segDist([p[0], p[1]], [e.a[0], e.a[1]], [e.b[0], e.b[1]]) < segDist([p[0], p[1]], [b.a[0], b.a[1]], [b.b[0], b.b[1]]) ? e : b), edges[0] ?? { id: '', a: p, b: p, od: 0.034, nominalIn: 1, label: size(1) });
}
