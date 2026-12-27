/** M-501: typical installation details, drawn at 1:10. Only the details the design uses are drawn. */
import { type DuctRun, type Pt, type TerminalBox, type UnitBox, buildDuctGeometry } from '../ducts/ductGeometry';
import { type Box, FRAME, PX, PY, Placer, type SheetCtx, sheetTitle } from '../fireProtection/drawing/sheetKit';
import type { PlanModel } from './hvacPlan';

type P2 = [number, number];
type Draw = (d: D) => void;

/** One detail cell: local model mm, origin at the lower left of the drawing area. */
class D {
  readonly P: Placer;
  constructor(readonly c: SheetCtx, readonly x0: number, readonly y0: number, box: Box) {
    this.P = new Placer(c, box);
  }
  p = (x: number, y: number): P2 => [this.x0 + x, this.y0 + y];
  line(x1: number, y1: number, x2: number, y2: number, layer = 'M-DETL'): void {
    this.c.b.line(layer, this.x0 + x1, this.y0 + y1, this.x0 + x2, this.y0 + y2);
    this.P.addSoft({ x0: this.x0 + Math.min(x1, x2) - 5, y0: this.y0 + Math.min(y1, y2) - 5, x1: this.x0 + Math.max(x1, x2) + 5, y1: this.y0 + Math.max(y1, y2) + 5 });
  }
  rect(x: number, y: number, w: number, h: number, layer = 'M-DETL'): void {
    this.c.b.rect(layer, this.x0 + x, this.y0 + y, w, h);
    this.P.addHard({ x0: this.x0 + x, y0: this.y0 + y, x1: this.x0 + x + w, y1: this.y0 + y + h });
  }
  circle(x: number, y: number, r: number, layer = 'M-DETL'): void {
    this.c.b.circle(layer, this.x0 + x, this.y0 + y, r);
  }
  hatch(x: number, y: number, w: number, h: number): void {
    this.rect(x, y, w, h);
    this.c.b.entities.push({ kind: 'hatch', layer: 'FP-WALL-HTCH', points: [this.p(x, y), this.p(x + w, y), this.p(x + w, y + h), this.p(x, y + h)], spacing: 45 });
  }
  /** Threaded rod with nuts below the slab. */
  rod(x: number, yTop: number, yBottom: number): void {
    this.line(x - 5, yTop, x - 5, yBottom);
    this.line(x + 5, yTop, x + 5, yBottom);
    this.c.b.rect('M-DETL', this.x0 + x - 15, this.y0 + yBottom - 12, 30, 24);
  }
  note(x: number, y: number, lines: string[], prefer?: number[]): void {
    const at = this.p(x, y);
    if (!this.P.callout(at, lines, 2.5, prefer) && !this.P.callout(at, lines, 2.5, [...UP, ...DOWN])) throw new Error(`HVAC detail: no room for "${lines[0]}"`);
  }
  dim(x1: number, y1: number, x2: number, y2: number, off: number, text?: string): void {
    this.c.b.dimLinear(...this.p(x1, y1), ...this.p(x2, y2), off, text);
  }
}

const UP = [90, 60, 120, 45, 135, 30, 150, 0, 180];
const DOWN = [270, 300, 240, 315, 225, 330, 210, 0, 180];

const ductedUnit: Draw = (d) => {
  d.hatch(0, 1500, 2400, 200);
  d.rect(900, 800, 900, 320, 'M-HVAC-EQPM');
  for (const x of [980, 1720]) {
    d.rod(x, 1500, 1090);
    d.c.b.rect('M-DETL', d.x0 + x - 30, d.y0 + 1300, 60, 60);
  }
  for (const [x, w] of [[800, 100], [1800, 100]]) {
    d.rect(x, 850, w, 240);
    for (let i = 1; i < 5; i++) d.line(x + (w * i) / 5, 850, x + (w * i) / 5, 1090);
  }
  d.rect(1900, 850, 500, 240, 'M-DUCT-SUPL');
  d.rect(250, 850, 550, 240, 'M-DUCT-RETN');
  d.rect(870, 740, 960, 40);
  d.line(870, 755, 560, 750, 'M-CNDS-PIPE');
  d.line(0, 400, 2400, 400);
  d.line(0, 385, 2400, 385);
  d.rect(1000, 385, 700, 15);
  d.note(980, 1400, ['M10 THREADED ROD WITH', 'DOUBLE NUTS (TYP. 4)'], [180, 200, 160, 210]);
  d.note(1720, 1330, ['VIBRATION ISOLATOR (TYP.)'], [0, 340, 20]);
  d.note(850, 850, ['FLEXIBLE CONNECTOR (TYP.)'], DOWN);
  d.note(2250, 850, ['SUPPLY DUCT,', 'INSULATED'], DOWN);
  d.note(400, 1090, ['RETURN PLENUM'], UP);
  d.note(650, 751, ['CONDENSATE DRAIN,', '1 % MIN. SLOPE'], DOWN);
  d.note(1500, 740, ['AUXILIARY DRAIN PAN'], DOWN);
  d.note(1400, 385, ['ACCESS PANEL, FULL UNIT SIZE'], DOWN);
};

const diffuserConnection: Draw = (d) => {
  d.hatch(0, 1500, 2400, 200);
  d.rect(300, 1000, 500, 300, 'M-DUCT-SUPL');
  d.rect(800, 1050, 300, 200, 'M-DUCT-SUPL');
  d.line(950, 1000, 950, 1300, 'M-DUCT-DAMP');
  d.line(890, 1080, 1010, 1220, 'M-DUCT-DAMP');
  // flexible duct
  const mid: P2[] = [[1100, 1150], [1500, 1150], [1720, 1090], [1850, 960], [1880, 800]];
  mid.slice(1).forEach((q, i) => {
    const p = mid[i];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const nx = (-(q[1] - p[1]) / l) * 100;
    const ny = ((q[0] - p[0]) / l) * 100;
    for (let k = 0; k <= 5; k++) {
      const [x, y] = [p[0] + ((q[0] - p[0]) * k) / 5, p[1] + ((q[1] - p[1]) * k) / 5];
      d.line(x - nx, y - ny, x + nx, y + ny, 'M-DUCT-SUPL');
    }
  });
  d.rect(1680, 560, 400, 240);
  d.line(1580, 480, 1680, 560, 'M-HVAC-SDFF');
  d.line(2180, 480, 2080, 560, 'M-HVAC-SDFF');
  d.line(1580, 480, 2180, 480, 'M-HVAC-SDFF');
  d.line(0, 495, 1580, 495);
  d.line(2180, 495, 2400, 495);
  d.rod(1500, 1500, 1270);
  d.note(550, 1000, ['MAIN SUPPLY DUCT'], DOWN);
  d.note(950, 1030, ['VOLUME DAMPER WITH', 'LOCKING QUADRANT'], DOWN);
  d.note(1750, 1140, ['INSULATED FLEXIBLE DUCT,', '1.5 m MAX., NO SHARP BENDS'], [0, 20, 340, 45]);
  d.note(1500, 1400, ['HANGER, 25 mm WIDE STRAP'], [0, 20, 180]);
  d.note(2080, 700, ['INSULATED PLENUM BOX'], [0, 20, 340]);
  d.note(1880, 480, ['SUPPLY DIFFUSER, SEE M-601'], DOWN);
  d.note(500, 495, ['FALSE CEILING'], DOWN);
};

const ductHanger: Draw = (d) => {
  d.hatch(300, 1500, 2000, 200);
  d.rect(900, 800, 800, 400, 'M-DUCT-SUPL');
  d.c.b.rect('M-DETL', d.x0 + 875, d.y0 + 775, 850, 450);
  d.rect(750, 735, 1100, 40);
  for (const x of [800, 1800]) d.rod(x, 1500, 735);
  d.dim(900, 735, 1700, 735, -9, 'DUCT WIDTH');
  d.note(800, 1400, ['THREADED ROD AND', 'ANCHOR IN SLAB'], [180, 160, 200, 0]);
  d.note(1300, 1200, ['SHEET METAL DUCT'], UP);
  d.note(1712, 1000, ['EXTERNAL INSULATION,', 'VAPOUR BARRIER OUTSIDE'], [0, 20, 340]);
  d.note(780, 755, ['TRAPEZE ANGLE. SIZE AND SPACING', 'TO SMACNA, CHAPTER 5'], [240, 210, 180, 270]);
};

const condensateTrap: Draw = (d) => {
  d.rect(200, 900, 900, 600, 'M-HVAC-EQPM');
  d.rect(250, 920, 800, 60);
  const pipe = (pts: P2[]): void => pts.slice(1).forEach((q, i) => {
    const p = pts[i];
    const h = Math.abs(q[0] - p[0]) > Math.abs(q[1] - p[1]);
    for (const o of [-16, 16]) d.line(p[0] + (h ? 0 : o), p[1] + (h ? o : 0), q[0] + (h ? 0 : o), q[1] + (h ? o : 0), 'M-DETL');
  });
  pipe([[1100, 950], [1400, 950], [1400, 650], [1650, 650], [1650, 850], [2400, 838]]);
  d.line(1400, 950, 1400, 1080);
  d.rect(1380, 1080, 40, 25);
  d.dim(1400, 650, 1400, 950, 14, 'A');
  d.dim(1650, 650, 1650, 850, -12, 'B');
  d.note(1400, 1095, ['CLEANOUT WITH PLUG'], [45, 60, 90]);
  d.note(650, 980, ['UNIT DRAIN PAN'], [250, 270, 300]);
  d.note(2200, 842, ['DRAIN, 20 mm (3/4 in) MIN.,', '1 % MIN. SLOPE, TO APPROVED DISPOSAL'], [100, 90, 110]);
  d.c.b.text('FP-ANNO', ...d.p(900, 420), 2.5, 'A AND B: TO THE UNIT MANUFACTURER\'S DATA FOR THE FAN PRESSURE AT THE DRAIN PAN');
};

const outdoorUnit: Draw = (d) => {
  d.hatch(300, 300, 1700, 150);
  d.rect(700, 550, 900, 800, 'M-HVAC-EQPM');
  d.circle(1050, 950, 300, 'M-HVAC-EQPM');
  d.circle(1050, 950, 60, 'M-HVAC-EQPM');
  for (const x of [800, 1400]) d.rect(x, 450, 100, 100);
  for (const y of [650, 700]) d.line(1600, y, 2300, y, 'M-REFG-PIPE');
  d.line(2300, 200, 2300, 1500);
  d.line(2450, 200, 2450, 1500);
  d.note(850, 500, ['VIBRATION PAD (TYP. 4)'], [180, 200, 160]);
  d.note(1100, 300, ['CONCRETE BASE, LEVEL,', '100 mm MIN. ABOVE FINISHED ROOF'], DOWN);
  d.note(2000, 700, ['INSULATED REFRIGERANT LINES,', 'UV PROTECTED OUTSIDE'], [90, 100, 80, 110]);
  d.note(2300, 640, ['SLEEVE, SEALED', 'WEATHERTIGHT'], [250, 230, 270]);
  d.note(1300, 1350, ['CONDENSING UNIT. SERVICE AND AIRFLOW', 'CLEARANCES TO MANUFACTURER\'S DATA'], UP);
};

const cassette: Draw = (d) => {
  d.hatch(0, 1500, 2400, 200);
  d.rect(900, 700, 840, 290, 'M-HVAC-EQPM');
  d.rect(845, 645, 950, 55, 'M-HVAC-EQPM');
  for (const x of [870, 1770]) d.rod(x, 1500, 900);
  d.line(0, 660, 845, 660);
  d.line(1795, 660, 2400, 660);
  for (const y of [860, 900]) d.line(1740, y, 2400, y, 'M-REFG-PIPE');
  d.line(900, 930, 700, 930, 'M-CNDS-PIPE');
  d.line(700, 930, 700, 1150, 'M-CNDS-PIPE');
  d.line(700, 1150, 100, 1140, 'M-CNDS-PIPE');
  d.note(870, 1350, ['M10 THREADED ROD (TYP. 4)'], [180, 200, 0, 20]);
  d.note(300, 1143, ['CONDENSATE LIFT, THEN', '1 % MIN. SLOPE'], [270, 300, 240]);
  d.note(2150, 900, ['INSULATED REFRIGERANT', 'LINES'], UP);
  d.note(1320, 645, ['DECORATION PANEL, FLUSH WITH CEILING'], DOWN);
  d.note(300, 660, ['FALSE CEILING'], DOWN);
};

export function drawHvacDetails(c: SheetCtx, m: PlanModel): void {
  const has = (...t: string[]): boolean => m.zones.some((z) => t.includes(z.systemType ?? 'concealed'));
  const ducted = m.zones.some((z) => z.ducts.length > 0);
  const list: [string, Draw][] = [
    ...(has('concealed', 'fcu', 'vrf') && ducted ? ([['CONCEALED DUCTED UNIT - INSTALLATION', ductedUnit]] as [string, Draw][]) : []),
    ...(ducted ? ([['DIFFUSER CONNECTION', diffuserConnection], ['DUCT SUPPORT', ductHanger]] as [string, Draw][]) : []),
    ...(has('cassette') ? ([['CEILING CASSETTE - INSTALLATION', cassette]] as [string, Draw][]) : []),
    ['CONDENSATE DRAIN TRAP', condensateTrap],
    ...([...m.cuTags.values()].some((t) => t.length > 0) ? ([['CONDENSING UNIT BASE', outdoorUnit]] as [string, Draw][]) : [])
  ];
  drawCells(c, list);
}

function drawCells(c: SheetCtx, list: readonly [string, Draw][]): void {
  const s = c.sheet.scale;
  const W = 268;
  list.forEach(([title, draw], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = FRAME.x0 + 4 + col * W;
    const top = 580 - row * 250;
    const bottom = top - 245;
    const cell: Box = { x0: PX(c, x + 2), y0: PY(c, bottom + (row === 1 ? 14 : 16)), x1: PX(c, x + W - 4), y1: PY(c, top - 2) };
    draw(new D(c, PX(c, x + 12), PY(c, bottom + 45), cell));
    sheetTitle(c, x + 4, bottom + 9, `${i + 1}. ${title}`, `SCALE 1:${s}`);
  });
}

/** Fittings as on the plans, made by the same rules, at 1:10. */
const fitting = (runs: DuctRun[], units: UnitBox[], terminals: TerminalBox[], notes: [number, number, string[], number[]][], dims: [number, number, number, number, number, string][] = []): Draw => (d) => {
  const at = ([x, y]: Pt): Pt => [d.x0 + x, d.y0 + y];
  const g = buildDuctGeometry(runs, units, terminals, 5);
  for (const q of g.pieces) {
    const soft = q.kind === 'flex' || q.kind === 'connector';
    for (const w of q.walls) {
      const line = w.map(at);
      d.c.b.polyline(soft ? 'M-DUCT-FLEX' : 'M-DUCT-SUPL', line);
      line.slice(1).forEach((b, i) => d.P.addHard({ x0: Math.min(line[i][0], b[0]) - 5, y0: Math.min(line[i][1], b[1]) - 5, x1: Math.max(line[i][0], b[0]) + 5, y1: Math.max(line[i][1], b[1]) + 5 }));
    }
    for (const w of q.detail) d.c.b.polyline(soft ? 'M-DUCT-FLEX' : 'M-DUCT-FITG', w.map(at));
  }
  for (const c of g.centres) d.c.b.polyline('FP-CNTR', c.points.map(at));
  for (const q of g.dampers) d.c.b.insert('M-DAMP-VOLU', ...at([q.x, q.y]), (Math.atan2(q.dir[1], q.dir[0]) * 180) / Math.PI, { TAG: 'VD' }, q.widthMm, 'M-DUCT-DAMP');
  for (const u of units) d.rect(u.x - u.halfX, u.y - u.halfY, 2 * u.halfX, 2 * u.halfY, 'M-HVAC-EQPM');
  for (const t of terminals) d.c.b.insert('M-DIFF-SUPL', ...at([t.x, t.y]), 0, {}, 2 * t.half, 'M-HVAC-SDFF');
  for (const q of dims) d.dim(...q);
  for (const [x, y, text, dirs] of notes) d.note(x, y, text, dirs);
};
const duct = (id: string, points: Pt[], widthMm: number, heightMm: number, branch = false): DuctRun => ({ id, service: 'supply', branch, points, widthMm, heightMm });

/** Sheet of the duct fittings; only for rooms with ductwork. */
export function drawFittingDetails(c: SheetCtx): void {
  const list: [string, Draw][] = [
    ['RADIUS ELBOW', fitting([duct('a', [[200, 1200], [1500, 1200]], 400, 250), duct('b', [[1500, 1200], [1500, 0]], 400, 250)], [], [], [[1290, 850, ['CENTRE LINE RADIUS R = 1.5 x W', '(1.0 x W MIN.)'], [225, 200, 210]], [500, 1400, ['FLANGED JOINT (TYP.)'], UP]], [[200, 1000, 200, 1400, 8, 'W']])],
    ['SQUARE ELBOW WITH TURNING VANES', fitting([duct('a', [[700, 1100], [1300, 1100]], 500, 250), duct('b', [[1300, 1100], [1300, 500]], 500, 250)], [], [], [[1330, 1130, ['TURNING VANES, 50 mm RADIUS,', 'USED WHERE A RADIUS ELBOW HAS NO ROOM'], [45, 60, 30, 90]]], [[700, 850, 700, 1350, 8, 'W']])],
    ['REDUCER', fitting([duct('a', [[100, 900], [1000, 900]], 600, 300), duct('b', [[1000, 900], [2200, 900]], 350, 250)], [], [], [[1200, 1160, ['SLOPE 15 DEG MAX. EACH SIDE', 'WHERE SPACE ALLOWS'], UP]], [[100, 600, 100, 1200, 8, 'W1'], [2200, 725, 2200, 1075, -8, 'W2']])],
    ['BRANCH TAKE-OFF', fitting([duct('a', [[100, 1200], [1100, 1200]], 500, 250), duct('b', [[1100, 1200], [2300, 1200]], 350, 250), duct('c', [[1100, 1200], [1100, 100]], 300, 200, true)], [], [], [[900, 900, ['45 DEG ENTRY ON THE UPSTREAM SIDE,', 'LENGTH W / 4, 100 mm MIN.'], [200, 225, 180]], [1250, 720, ['VOLUME DAMPER WITH', 'LOCKING QUADRANT'], [0, 330, 30]], [1700, 1390, ['REDUCER AFTER THE TAKE-OFF'], UP]], [[950, 100, 1250, 100, -8, 'W']])],
    ['CONNECTION TO UNIT', fitting([duct('a', [[300, 900], [2200, 900]], 350, 250)], [{ x: 300, y: 900, halfX: 300, halfY: 500 }], [], [[675, 1300, ['CANVAS CONNECTOR 150 mm'], UP], [900, 1160, ['TRANSITION, 30 DEG MAX.', 'EACH SIDE'], [45, 30, 60]], [300, 900, ['UNIT'], [270, 240, 300]]])],
    ['FLEXIBLE DUCT TO DIFFUSER', fitting([duct('a', [[0, 900], [2100, 900]], 300, 200)], [], [{ x: 2100, y: 900, half: 225, service: 'supply' }], [[1200, 1050, ['INSULATED FLEXIBLE DUCT, 1.5 m MAX.'], UP], [600, 760, ['SPIGOT, RECTANGULAR TO ROUND'], DOWN], [2100, 675, ['DIFFUSER WITH PLENUM BOX'], DOWN]])]
  ];
  drawCells(c, list);
}
