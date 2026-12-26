/** An architect's flat as DXF text: double walls, door blocks, windows, furniture, sanitary blocks and room names. */
export interface PlanOptions { layered?: boolean; angle?: number; metres?: boolean; arabic?: boolean; single?: boolean; doors?: boolean }

type R = [number, number, number, number];
const ROOMS: { en: string; ar: string; p: number[]; at?: [number, number] }[] = [
  { en: 'LIVING ROOM', ar: 'صالة', p: [0, 0, 6000, 0, 6000, 5000, 0, 5000] },
  { en: 'KITCHEN', ar: 'مطبخ', p: [6120, 0, 9000, 0, 9000, 3000, 6120, 3000] },
  { en: 'BATHROOM', ar: 'حمام', p: [6120, 3120, 9000, 3120, 9000, 5000, 6120, 5000] },
  { en: 'CORRIDOR', ar: 'طرقة', p: [0, 5120, 9000, 5120, 9000, 6320, 0, 6320] },
  { en: 'BEDROOM 1', ar: 'غرفة نوم 1', p: [0, 6440, 4400, 6440, 4400, 10000, 0, 10000] },
  { en: 'BEDROOM 2', ar: 'غرفة نوم 2', p: [4520, 6440, 9000, 6440, 9000, 9000, 8000, 9000, 8000, 10000, 4520, 10000] },
  { en: 'SHAFT', ar: 'منور', p: [8120, 9120, 9000, 9120, 9000, 10000, 8120, 10000], at: [8200, 9500] }
];
export const PLAN_ROOMS = ROOMS.map((r) => {
  let a = 0;
  for (let i = 0, j = r.p.length - 2; i < r.p.length; j = i, i += 2) a += r.p[j] * r.p[i + 1] - r.p[i] * r.p[j + 1];
  return { en: r.en, ar: r.ar, areaM2: Math.abs(a) / 2e6 };
});
const OUTER = [-200, -200, 9200, -200, 9200, 10200, -200, 10200];
/** Holes in the walls, with the hinge and the turn of the door. */
const HOLES: { r: R; door?: [number, number, number, number] }[] = [
  { r: [2000, 5000, 2900, 5120], door: [2000, 5120, 0, 1] },
  { r: [6000, 1000, 6120, 1900] },
  { r: [7000, 5000, 7800, 5120], door: [7800, 5000, 180, 1] },
  { r: [1000, 6320, 1900, 6440], door: [1000, 6440, 0, 1] },
  { r: [6000, 6320, 6900, 6440], door: [6900, 6440, 0, -1] },
  { r: [-200, 3000, 0, 4000], door: [0, 3000, 90, -1] }
];
const WINDOWS: R[] = [[2000, -200, 4000, 0], [1000, 10000, 3000, 10200], [9000, 1000, 9200, 2200]];

export function architectPlan(o: PlanOptions = {}): string {
  const { layered = true, angle = 0, metres = false, arabic = false, single = false, doors = true } = o;
  const k = metres ? 0.001 : 1;
  const a = (angle * Math.PI) / 180;
  const at = (x: number, y: number): [number, number] => [(x * Math.cos(a) - y * Math.sin(a)) * k, (x * Math.sin(a) + y * Math.cos(a)) * k];
  const L = (name: string): string => (layered ? name : '0');
  const out: (string | number)[] = [];
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number, f = at): void => {
    const [p, q] = [f(x1, y1), f(x2, y2)];
    out.push(0, 'LINE', 8, layer, 10, p[0], 20, p[1], 11, q[0], 21, q[1]);
  };
  const raw = (x: number, y: number): [number, number] => [x * k, y * k];

  out.push(0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, metres ? 6 : 4, 0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS');
  const block = (name: string, draw: () => void): void => {
    out.push(0, 'BLOCK', 2, name, 10, 0, 20, 0);
    draw();
    out.push(0, 'ENDBLK');
  };
  const rect = (x1: number, y1: number, x2: number, y2: number): void => {
    line('0', x1, y1, x2, y1, raw);
    line('0', x2, y1, x2, y2, raw);
    line('0', x2, y2, x1, y2, raw);
    line('0', x1, y2, x1, y1, raw);
  };
  // leaf of 1 m, open at 90 degrees, hinge at the base point
  block('DOOR-1', () => {
    line('0', 0, 0, 0, 1000, raw);
    out.push(0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 1000 * k, 50, 0, 51, 90);
  });
  block('WC-01', () => rect(-190, 0, 190, 700));
  block('BASIN_50', () => rect(-250, 0, 250, 450));
  block('KITCHEN SINK', () => rect(-400, 0, 400, 500));
  block('A$C5F2', () => rect(0, 0, 1700, 750));
  block('BED-160', () => rect(0, 0, 1600, 2000));
  out.push(0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');

  // wall faces with the holes cut out
  const holes: R[] = [...HOLES.map((h) => h.r), ...WINDOWS];
  const face = (x1: number, y1: number, x2: number, y2: number): void => {
    const vertical = x1 === x2;
    let from = vertical ? Math.min(y1, y2) : Math.min(x1, x2);
    const to = vertical ? Math.max(y1, y2) : Math.max(x1, x2);
    const cuts = holes.filter((h) => (vertical ? h[0] <= x1 && h[2] >= x1 && h[1] < to && h[3] > from : h[1] <= y1 && h[3] >= y1 && h[0] < to && h[2] > from)).map((h) => (vertical ? [h[1], h[3]] : [h[0], h[2]])).sort((p, q) => p[0] - q[0]);
    const put = (s: number, e: number): void => (vertical ? line(L('A-WALL'), x1, s, x1, e) : line(L('A-WALL'), s, y1, e, y1));
    for (const [s, e] of cuts) {
      put(from, s);
      from = e;
    }
    put(from, to);
  };
  const ring = (p: number[]): void => p.forEach((_, i) => i % 2 === 0 && face(p[i], p[i + 1], p[(i + 2) % p.length], p[(i + 3) % p.length]));
  if (single) {
    const walls: R[] = [[0, 0, 9000, 0], [9000, 0, 9000, 10000], [9000, 10000, 0, 10000], [0, 10000, 0, 0], [6060, 0, 6060, 5060], [6060, 3060, 9000, 3060], [0, 5060, 9000, 5060], [0, 6380, 9000, 6380], [4460, 6380, 4460, 10000], [8060, 9060, 9000, 9060], [8060, 9060, 8060, 10000]];
    walls.forEach((w) => face(...w));
  } else {
    ring(OUTER);
    ROOMS.forEach((r) => ring(r.p));
    for (const h of holes) {
      // jambs across the wall
      if (h[2] - h[0] > h[3] - h[1]) for (const x of [h[0], h[2]]) line(L('A-WALL'), x, h[1], x, h[3]);
      else for (const y of [h[1], h[3]]) line(L('A-WALL'), h[0], y, h[2], y);
    }
  }
  for (const w of WINDOWS) {
    if (w[2] - w[0] > w[3] - w[1]) for (const y of [w[1], w[1] + 100, w[3]]) line(L('A-GLAZ'), w[0], y, w[2], y);
    else for (const x of [w[0], w[0] + 100, w[2]]) line(L('A-GLAZ'), x, w[1], x, w[3]);
  }
  const insert = (name: string, layer: string, x: number, y: number, rot: number, sx = 1, sy = 1): void => {
    const p = at(x, y);
    out.push(0, 'INSERT', 8, L(layer), 2, name, 10, p[0], 20, p[1], 41, sx, 42, sy, 50, rot + angle);
  };
  if (doors) for (const h of HOLES) if (h.door) {
    const size = Math.max(h.r[2] - h.r[0], h.r[3] - h.r[1]) / 1000;
    insert('DOOR-1', 'A-DOOR', h.door[0], h.door[1], h.door[2], size * h.door[3], size);
  }
  // sanitary: closet with its back on the east wall, basin on the south wall, bath without a telling name, kitchen sink
  insert('WC-01', 'A-SANR', 9000, 4000, 90);
  insert('BASIN_50', 'A-SANR', 8000, 3120, 0);
  insert('A$C5F2', 'A-SANR', 6120, 3120, 0);
  insert('KITCHEN SINK', 'A-SANR', 7500, 0, 0);
  insert('BED-160', 'A-FURN', 1000, 7900, 0);
  // furniture that touches the wall lines, sizes and marks
  line(L('A-FURN'), 0, 1000, 800, 1000);
  line(L('A-FURN'), 800, 1000, 800, 2500);
  // on one layer a grid line cannot be told from a wall
  if (layered) line(L('A-GRID'), 4460, -3000, 4460, 13000);
  const text = (layer: string, x: number, y: number, t: string): void => {
    const p = at(x, y);
    out.push(0, 'TEXT', 8, L(layer), 10, p[0], 20, p[1], 40, 200 * k, 1, t);
  };
  for (const r of ROOMS) text('A-ANNO-TEXT', ...(r.at ?? [r.p[0] + 1200, r.p[1] + 500]), arabic ? r.ar : r.en);
  text('A-ANNO-TEXT', 1200, 300, '6.00 x 5.00');
  text('A-ANNO-TEXT', 3000, 4600, 'D1');
  out.push(0, 'ENDSEC', 0, 'EOF');
  const lines: string[] = [];
  for (const v of out) lines.push(String(v));
  return lines.join('\n');
}
