/**
 * FP-202 — Zone control valve assembly and FDC, typical details (NTS): the floor control valve assembly elevation with
 * its trim in flow order (control valve with tamper switch, waterflow switch, pressure gauge, test and drain with sight
 * glass and orifice), the variant with a pressure-regulating valve and relief valve, the fire department connection
 * hookup (FDC, ball drip, check valve, feed main, riser isolation valve) and the trim schedule per level.
 * NFPA 13-2019 §16.9, §16.10, §16.11, §16.12.5, §16.14; NFPA 14-2019 §6.3.5.1, §6.4; NFPA 72.
 */
import { ballValve, checkValve, gateValve, gateValveTS, pressureGauge, reliefValve } from './symbols';
import { type Ctx, FRAME, PX, PY, drawNotes, drawTable, notesHeight, sheetTitle } from './sheetKit';
import { prvSymbol } from './sheetStandpipe';
import type { SystemRiserSheetData } from './sheetSystemRiser';

/** ASCII size tag: 1/4", 3/4", 1-1/4", 2-1/2", 4". */
function fmt(n: number): string {
  const whole = Math.floor(n + 1e-9);
  const frac = Math.round((n - whole) * 4) / 4;
  const f = frac === 0.25 ? '1/4' : frac === 0.5 ? '1/2' : frac === 0.75 ? '3/4' : '';
  return `${whole > 0 ? whole : ''}${whole > 0 && f ? '-' : ''}${f}"`;
}

export function drawValveDetailsSheet(c: Ctx, data: SystemRiserSheetData): void {
  const { b, sheet } = c;
  const S = sheet.scale;
  const sr = data.riser;
  const fm = sr.feedMain;
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  const ln = (layer: string, x1: number, y1: number, x2: number, y2: number): void => b.line(layer, X(x1), Y(y1), X(x2), Y(y2));
  const pipe = (x1: number, y1: number, x2: number, y2: number): void => ln('FP-PIPE-DISC', x1, y1, x2, y2);
  const drain = (x1: number, y1: number, x2: number, y2: number): void => ln('FP-PIPE-DRAN', x1, y1, x2, y2);
  const tx = (x: number, y: number, h: number, t: string, align: 'left' | 'center' | 'right' = 'left', layer = 'FP-ANNO'): void =>
    b.text(layer, X(x), Y(y), h, t, { align, vAlign: 'middle' });
  const lines = (x: number, y: number, h: number, ls: string[], align: 'left' | 'center' | 'right' = 'center'): void => {
    ls.forEach((t, i) => tx(x, y - i * h * 1.35, h, t, align));
  };
  const rect = (layer: string, x: number, y: number, w: number, h: number): void => b.rect(layer, X(x), Y(y), w * S, h * S);
  const circle = (layer: string, x: number, y: number, r: number): void => b.circle(layer, X(x), Y(y), r * S);

  const feedIn = sr.floorValves.length > 0 ? Math.max(...sr.floorValves.map((f) => f.feedSizeIn)) : 4;
  const tdIn = sr.floorValves.length > 0 ? sr.floorValves[0].testAndDrainIn : 2;
  const hasPrv = sr.floorValves.some((f) => f.prv);

  sheetTitle(c, 24, 572, 'ZONE CONTROL VALVE ASSEMBLY & FDC - TYPICAL DETAILS', 'NOT TO SCALE - NFPA 13-2019 SEC. 16.9 / 16.10 / 16.12 - NFPA 14-2019 SEC. 6.3 / 6.4');

  const heading = (x: number, y: number, t: string, sub: string): void => {
    tx(x, y, 3.6, t);
    tx(x, y - 5, 2.4, sub);
  };
  const TH = 2.3;

  // ──────────────────────────── A: typical floor control valve assembly ────────────────────────────
  heading(28, 545, 'A  TYPICAL FLOOR CONTROL VALVE ASSEMBLY - ELEVATION', 'FLOW LEFT TO RIGHT, INSIDE THE EXIT STAIR AT THE FLOOR RISER POINT (NFPA 13 SEC. 16.9.4)');
  const yA = 452;
  // riser, elbow and run
  pipe(50, 372, 50, yA);
  pipe(50, yA, 440, yA);
  lines(50, 362, TH, ['STANDPIPE / SPRINKLER', 'SUPPLY RISER'], 'center');
  // 1 control valve with tamper switch
  gateValveTS(b, X(105), Y(yA), 0, 12 * S);
  // 2 waterflow switch (vane type)
  rect('FP-ELEC', 164, yA + 3, 12, 8);
  tx(170, yA + 7, 2.0, 'FS', 'center');
  ln('FP-VALV', 170, yA + 3, 170, yA - 4);
  ln('FP-VALV', 167, yA - 4, 173, yA - 4);
  // 3 pressure gauge on a tee
  pressureGauge(b, X(235), Y(yA), 0, 12 * S);
  // 4 test and drain branch
  const xT = 305;
  pipe(xT, yA, xT, 398);
  ballValve(b, X(xT), Y(430), 270, 9 * S);
  circle('FP-VALV', xT, 413, 3.6);
  tx(xT, 413, 1.6, 'SG', 'center');
  ln('FP-VALV', xT - 3.2, 401.5, xT + 3.2, 401.5);
  ln('FP-VALV', xT - 3.2, 399.7, xT + 3.2, 399.7);
  drain(xT, 398, xT, 386);
  drain(xT, 386, xT - 30, 386);
  ln('FP-PIPE-DRAN', xT - 30, 386, xT - 30, 380);
  ln('FP-PIPE-DRAN', xT - 34, 380, xT - 26, 380);
  lines(xT - 30, 373, TH, ['TO DRAIN RISER', '(INDIRECT WASTE)'], 'center');
  // end of the run
  tx(438, yA - 6, TH, 'TO FLOOR SPRINKLER MAIN (FV)', 'right');
  // labels above the run with leaders
  const labelAbove = (x: number, yFrom: number, ls: string[]): void => {
    ln('FP-ANNO', x, yFrom, x, 490);
    lines(x, 500, TH, ls);
  };
  labelAbove(105, yA + 18, ['CONTROL VALVE WITH', 'TAMPER SWITCH', 'ZCV-<LVL> / TS-<LVL>']);
  labelAbove(170, yA + 11.5, ['WATERFLOW', '(FLOW SWITCH)', 'FS-<LVL>']);
  labelAbove(235, yA + 12.7, ['PRESSURE GAUGE', 'PG-<LVL> (1/4")']);
  // test and drain labels to the right of the branch
  lines(xT + 8, 440, TH, ['TEST & DRAIN WITH SIGHT GLASS', 'AND ORIFICE  TD-<LVL>'], 'left');
  tx(xT + 8, 430, TH, 'TEST VALVE (BALL, SUPERVISED OPEN)', 'left');
  tx(xT + 8, 413, TH, 'SIGHT GLASS', 'left');
  lines(xT + 8, 402, TH, ['TEST ORIFICE = SMALLEST K ON THE FLOOR', `DRAIN ${fmt(tdIn)} (TABLE 16.10.4.2)`], 'left');
  // sizes below the run
  tx(105, yA - 12, TH, `${fmt(feedIn)}`, 'center');
  tx(170, yA - 12, TH, `${fmt(feedIn)}`, 'center');
  tx(235, yA - 12, TH, 'SYSTEM SIDE', 'center');
  lines(105, yA - 20, 2.0, ['SUPERVISED OS&Y', 'GATE VALVE + TS'], 'center');

  // ──────────────────────────── B: PRV / relief variant ────────────────────────────
  heading(28, 322, 'B  ASSEMBLY WITH PRESSURE-REGULATING VALVE AND RELIEF VALVE', `WHERE STATIC EXCEEDS 175 PSI: PRV SET 165 PSI, 1/2" RELIEF VALVE SET 175 PSI, GAUGES BOTH SIDES (NFPA 13 SEC. 16.11)${hasPrv ? '' : ' (VARIANT)'}`);
  const yB = 238;
  pipe(50, 160, 50, yB);
  pipe(50, yB, 440, yB);
  gateValveTS(b, X(85), Y(yB), 0, 12 * S);
  pressureGauge(b, X(130), Y(yB), 0, 12 * S);
  prvSymbol(b, X(180), Y(yB), 12 * S);
  pressureGauge(b, X(230), Y(yB), 0, 12 * S);
  // relief valve on a tee below the run
  pipe(275, yB, 275, 214);
  reliefValve(b, X(275), Y(204), 90, 10 * S);
  drain(275, 192, 275, 182);
  ln('FP-PIPE-DRAN', 271, 182, 279, 182);
  // flow switch
  rect('FP-ELEC', 320, yB + 3, 12, 8);
  tx(326, yB + 7, 2.0, 'FS', 'center');
  ln('FP-VALV', 326, yB + 3, 326, yB - 4);
  ln('FP-VALV', 323, yB - 4, 329, yB - 4);
  // test and drain (as A)
  const xB = 385;
  pipe(xB, yB, xB, 194);
  ballValve(b, X(xB), Y(222), 270, 8 * S);
  circle('FP-VALV', xB, 208, 3.2);
  tx(xB, 208, 1.6, 'SG', 'center');
  ln('FP-VALV', xB - 3, 198, xB + 3, 198);
  ln('FP-VALV', xB - 3, 196.2, xB + 3, 196.2);
  drain(xB, 194, xB, 184);
  drain(xB, 184, xB + 22, 184);
  tx(xB + 24, 184, TH, 'TO DRAIN', 'left');
  tx(438, yB - 6, TH, 'TO FLOOR SPRINKLER MAIN', 'right');
  const labelB = (x: number, yFrom: number, ls: string[]): void => {
    ln('FP-ANNO', x, yFrom, x, 276);
    lines(x, 286, TH, ls);
  };
  labelB(85, yB + 18, ['CONTROL VALVE', 'WITH TAMPER SWITCH']);
  labelB(130, yB + 12.7, ['PRESSURE GAUGE', '(INLET SIDE)']);
  labelB(180, yB + 14, ['PRESSURE-REGULATING', 'VALVE  PRV-<LVL>']);
  labelB(230, yB + 12.7, ['PRESSURE GAUGE', '(OUTLET SIDE)']);
  labelB(326, yB + 11.5, ['WATERFLOW', '(FLOW SWITCH)']);
  lines(283, 214, TH, ['RELIEF VALVE', 'RV-<LVL> 1/2"', 'SET 175 PSI'], 'left');
  lines(275, 172, TH, ['DISCHARGE TO DRAIN'], 'center');
  lines(xB - 8, 214, TH, ['TEST & DRAIN WITH', 'SIGHT GLASS AND ORIFICE'], 'right');
  tx(xB + 8, 222, TH, 'TEST VALVE', 'left');
  tx(50, 150, TH, 'RISER IN STAIR', 'center');

  // ──────────────────────────── C: FDC hookup ────────────────────────────
  const x0C = 462;
  heading(x0C, 545, 'C  FIRE DEPARTMENT CONNECTION (FDC) HOOKUP - ELEVATION', 'NO SHUTOFF VALVE BETWEEN THE FDC AND THE SYSTEM (NFPA 14 SEC. 6.4; NFPA 13 SEC. 16.12.5)');
  const inlets = fm?.fdc.inlets ?? sr.fdc?.inlets ?? 2;
  const fdcIn = fm?.fdc.sizeIn ?? sr.fdc?.pipeSizeIn ?? 4;
  const mainIn = fm?.sizeIn ?? Math.max(4, ...sr.standpipes.map((s) => s.sizeIn));
  const grade = 366;
  const yF = 440; // FDC line
  const yM = 395; // feed main
  // grade and the exterior wall
  ln('FP-WALL', x0C, grade, 822, grade);
  rect('FP-WALL', 528, grade, 9, 168);
  b.hatchRect(X(528), Y(grade), 9 * S, 168 * S, 2);
  tx(x0C + 2, grade - 5, TH, 'GRADE', 'left');
  // FDC outside the wall: 2 inlets with caps on a body, 36 in above grade
  rect('FP-EQPM', 498, yF - 14, 30, 28);
  circle('FP-VALV', 507, yF + 5, 3.4);
  circle('FP-VALV', 507, yF - 5, 3.4);
  tx(517, yF + 5, 1.7, '2-1/2"', 'center');
  tx(517, yF - 5, 1.7, '2-1/2"', 'center');
  lines(x0C + 20, yF + 22, TH, [`FDC ${inlets} x 2-1/2" INLETS`, 'WITH CAPS AND CHAINS'], 'center');
  ln('FP-DIMS', x0C + 6, grade, x0C + 6, yF);
  ln('FP-DIMS', x0C + 3, grade, x0C + 9, grade);
  ln('FP-DIMS', x0C + 3, yF, x0C + 9, yF);
  lines(x0C + 9, 424, 2.0, ['18-48 IN', 'ABOVE', 'GRADE'], 'left');
  // FDC line through the wall: drip, check, tee to the feed main
  pipe(528, yF, 690, yF);
  pipe(690, yF, 690, yM);
  const xDrip = 553;
  pipe(xDrip, yF, xDrip, yF - 14);
  ballValve(b, X(xDrip), Y(yF - 8), 270, 8 * S);
  drain(xDrip, yF - 14, xDrip, yF - 22);
  tx(xDrip + 4, yF - 22, TH, 'TO DRAIN', 'left');
  checkValve(b, X(610), Y(yF), 0, 12 * S);
  // feed main and riser isolation valve to the riser
  pipe(x0C, yM, 538, yM);
  pipe(538, yM, 800, yM);
  gateValve(b, X(745), Y(yM), 0, 12 * S);
  pipe(800, yM, 800, 520);
  tx(800, 527, TH, 'TO STANDPIPE RISER', 'center');
  // labels
  lines(553, yF + 24, TH, ['AUTOMATIC', 'BALL DRIP'], 'center');
  ln('FP-ANNO', 553, yF + 16, 553, yF + 2);
  lines(610, yF + 24, TH, ['CHECK VALVE', 'CV-FDC'], 'center');
  ln('FP-ANNO', 610, yF + 17, 610, yF + 7);
  lines(745, yM - 20, TH, ['RISER ISOLATION VALVE', 'RIV-<ST> (OS&Y GATE,', 'SUPERVISED OPEN)'], 'center');
  tx(x0C + 2, yM + 6, TH, `FEED MAIN ${fmt(mainIn)} FROM PUMP ROOM`, 'left');
  tx(661, yF + 6, TH, `FDC LINE ${fmt(fdcIn)}`, 'center');
  lines(697, yM + 18, 2.0, ['TIE TO FEED MAIN', '(UPSTREAM OF THE', 'RISER ISOLATION VALVE)'], 'left');

  // ──────────────────────────── trim schedule ────────────────────────────
  const rows: string[][] = [['LEVEL', 'SYSTEM', 'ZCV', 'TS', 'CV', 'FS', 'PG', 'TD', 'PRV']];
  const tagOf = (r: SystemRiserSheetData['trimRows'][number], kind: string): string => {
    // the system gauge is the last gauge of the assembly (PRV floors also have a gauge on each side of the PRV)
    const t = kind === 'pressure-gauge' ? [...r.trim].reverse().find((q) => q.kind === kind) : r.trim.find((q) => q.kind === kind);
    return t ? `${t.tag}${t.sizeIn > 0 ? ` ${fmt(t.sizeIn)}` : ''}` : '-';
  };
  // PRV floors: the PRV with its set pressure, both gauges and the relief valve
  const prvOf = (r: SystemRiserSheetData['trimRows'][number]): string => {
    if (r.prv === null) return '-';
    const tag = (kind: string): string => r.trim.find((q) => q.kind === kind)?.tag ?? '';
    const gauges = r.trim.filter((q) => q.kind === 'pressure-gauge' && /-(IN|OUT)$/.test(q.tag)).map((q) => q.tag);
    return [`${tag('prv') || 'PRV'} ${r.prv} PSI`, ...gauges, tag('relief-valve')].filter((t) => t !== '').join(' ');
  };
  for (const r of [...data.trimRows].reverse()) {
    rows.push([
      r.levelName,
      r.systemName,
      tagOf(r, 'control-valve'),
      tagOf(r, 'tamper-switch'),
      tagOf(r, 'check-valve'),
      tagOf(r, 'flow-switch'),
      tagOf(r, 'pressure-gauge'),
      tagOf(r, 'test-drain'),
      prvOf(r)
    ]);
  }
  if (rows.length === 1) rows.push(['-', 'No floor sprinkler piping generated yet', '-', '-', '-', '-', '-', '-', '-']);
  const tth = rows.length > 24 ? 1.7 : rows.length > 16 ? 2.0 : 2.3;
  const nCol = rows[0].length;
  const cols: number[] = [];
  for (let i = 0; i < nCol; i++) {
    const m = Math.max(...rows.map((r) => r[i].length));
    cols.push(Math.max(10, m * 0.78 * tth + 3.2));
  }
  const totalW = cols.reduce((a, v) => a + v, 0);
  const xTbl = Math.max(x0C - 4, FRAME.x1 - 4 - totalW);
  const yTbl = 335;
  const tbl = drawTable(c, xTbl, yTbl, cols, rows, { title: 'ZONE CONTROL VALVE TRIM SCHEDULE (TAGS AND SIZES PER LEVEL)', th: tth });

  const yNotes = yTbl - tbl.h - 6;
  const notes = [
    'TRIM IN FLOW ORDER: INDICATING SUPERVISED CONTROL VALVE WITH TAMPER SWITCH (NFPA 13 SEC. 16.9.3), ON PRV FLOORS A PRV WITH A GAUGE EACH SIDE AND A RELIEF VALVE (SEC. 16.11), CHECK VALVE (COMBINED SYSTEM, SEC. 16.15.2.2), VANE-TYPE WATERFLOW ALARM SWITCH (SEC. 16.11; NFPA 72), SYSTEM-SIDE PRESSURE GAUGE (SEC. 16.13), THEN THE COMBINED INSPECTOR\'S TEST AND DRAIN WITH SIGHT GLASS AND ORIFICE (SEC. 16.14.1.3).',
    'TEST ORIFICE EQUALS THE SMALLEST K-FACTOR ON THE FLOOR; TEST AND DRAIN SIZE FROM TABLE 16.10.4.2 (2 IN OR SMALLER: 3/4 IN, 2-1/2 TO 3-1/2 IN: 1-1/4 IN, 4 IN AND LARGER: 2 IN) DISCHARGING TO THE DRAIN RISER OR AN APPROVED INDIRECT WASTE.',
    'FDC: AUTOMATIC BALL DRIP AND CHECK VALVE, NO SHUTOFF VALVE BETWEEN THE FDC AND THE SYSTEM; INLETS 18-48 IN ABOVE GRADE, SIGN "STANDPIPE AND AUTOSPKR"; HYDRANT WITHIN 100 FT (NFPA 14 SEC. 6.4; IFC SEC. 912).',
    'EVERY RISER HAS A LISTED INDICATING ISOLATION VALVE SUPERVISED IN THE OPEN POSITION (NFPA 14 SEC. 6.3.5.1). TAGS: <LVL> = LEVEL TAG (GROUND FLOOR = GF, LEVEL 1 = L1).'
  ];
  const nw = FRAME.x1 - xTbl - 4;
  if (yNotes - notesHeight(xTbl, Math.min(nw, 190), notes, 2.0) > 74) drawNotes(c, xTbl, yNotes, Math.min(nw, 190), 'NOTES', notes, 2.0);
  else drawNotes(c, xTbl, yNotes, Math.min(nw, 190), 'NOTES', notes.slice(0, 2), 2.0);
}
