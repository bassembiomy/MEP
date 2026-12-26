/** M-801 chilled water schematic, M-802 plant schedules, M-803 plant layout. */
import type { ChwDesign } from '../chilledWater/chwDesign';
import { type Block, plantLayout } from '../chilledWater/plantLayout';
import { chunk } from '../plumbing/drawing/plKit';
import { PX, PY, type SheetCtx, arrowLine, drawNotes, fitsSheet, notesHeight, packTables } from '../fireProtection/drawing/sheetKit';

type Open = (number: string, title: string, scale: number, scaleText?: string) => SheetCtx;
const S = 'M-CHWS-PIPE';
const R = 'M-CHWR-PIPE';

export function drawChilledWaterSheets(open: Open, d: ChwDesign, levels: { name: string; elevation: number }[]): void {
  schematic(open('M-801', 'CHILLED WATER SCHEMATIC', 10, 'NTS'), d, levels);
  plantPlan(open, d);
  const f = (v: number, n = 1): string => v.toFixed(n);
  const s = d.settings;
  const tables = [
    ...chunk('CHILLERS', ['TAG', 'QTY', 'DUTY EACH\nkW', 'DUTY EACH\nTR', 'WATER\ndeg C', 'FLOW EACH\nL/s', 'MAX. DROP\nkPa', 'TYPE'], [[`CH-1${d.chillersTotal > 1 ? ` TO ${d.chillersTotal}` : ''}`, String(d.chillersTotal), String(d.chillerKw), f(d.chillerKw / 3.517), `${s.supplyC} / ${s.returnC}`, f(d.pumps.flow, 2), String(s.chillerKpa), `AIR COOLED, ON THE ${s.place.toUpperCase()}`]]),
    ...chunk('CHILLED WATER PUMPS', ['TAG', 'QTY', 'FLOW EACH\nL/s', 'HEAD\nm', 'MOTOR\nkW', 'CONTROL'], [[`CHWP-1 TO ${d.pumps.total}`, `${d.pumps.total} (1 SPARE)`, f(d.pumps.flow, 2), f(d.pumps.headM), String(d.pumps.motorKw), 'VARIABLE SPEED, REMOTE DP SENSOR']]),
    ...chunk('EXPANSION AND BUFFER', ['ITEM', 'VOLUME\nL', 'FILL\nkPa', 'MAXIMUM\nkPa', 'REMARK'], [
      ['ET-1 DIAPHRAGM TANK', String(d.expansion.tankL), f(d.expansion.fillKpa, 0), f(d.expansion.maxKpa, 0), `${f(d.expansion.grownL)} L OF EXPANSION, 45 deg C AT REST`],
      ['BUFFER TANK', d.bufferL ? String(d.bufferL) : 'NONE', '-', '-', `WATER IN THE SYSTEM ${f(d.volumeL, 0)} L`]
    ]),
    ...chunk('PUMP HEAD, INDEX CIRCUIT', ['PART', 'LOSS\nkPa'], [...d.losses.map((q) => [q.item.toUpperCase(), f(q.kpa)]), ['RESERVE 10 %', f(d.headKpa / 11)], ['TOTAL', f(d.headKpa)]]),
    ...chunk('PLANT LOAD', ['ITEM', 'kW', 'TR'], [['COILS CONNECTED', f(d.connectedKw), f(d.connectedKw / 3.517)], ['ROOM PEAKS ADDED TOGETHER', f(d.block.rooms / 3412.142), f(d.block.rooms / 12000)], [`BUILDING PEAK, MONTH ${d.block.month}, ${d.block.hour}:00 SOLAR TIME`, f(d.block.peak / 3412.142), f(d.block.peak / 12000)], [`WITH ${s.marginPct} % MARGIN`, f(d.plantKw), f(d.plantKw / 3.517)]]),
    ...chunk('PIPE QUANTITIES, SUPPLY AND RETURN', ['SIZE', 'LENGTH\nm', 'INSULATION\nmm'], d.lengths.map((q) => [`DN ${q.dn}`, f(q.m), String(d.insulationMm)])),
    ...chunk('COIL CONNECTIONS', ['LEVEL', 'ROOM', 'UNIT', 'DUTY\nkW', 'FLOW\nL/s', 'LOOP LOSS\nkPa'], d.levels.flatMap((l, i) => l.units.map((u) => [levels[i].name.toUpperCase(), u.name.toUpperCase(), String(u.index + 1), f(u.kw), f(u.flow, 2), f(u.lossKpa)])))
  ];
  let n = 1;
  const next = (): SheetCtx => open(n === 1 ? 'M-802' : `M-802${String.fromCharCode(63 + n)}`, `CHILLED WATER SCHEDULES${n++ === 1 ? '' : ' (CONT.)'}`, 10, 'NTS');
  let { page, y } = packTables(next(), tables, next);
  const notes = [
    'The chillers and pumps are sized for the largest building load at one hour (ASHRAE radiant time series method), not for the sum of the room peaks.',
    'The chiller duty is at the design outdoor temperature of the project. Select the machine at that temperature and at the site altitude.',
    'Pipe friction: Darcy-Weisbach, steel roughness 0.046 mm. Fittings are an allowance. Calculate the head again from the shop drawings.',
    'Coil, valve and chiller pressure drops are design allowances. Replace them with the data of the selected products.',
    'Interlock each chiller with its flow switch. Keep the minimum flow of the chiller with the bypass valve.',
    'Test the pipes at 1.5 times the working pressure before insulation. Treat the water against corrosion.'
  ];
  if (!fitsSheet(28, y, 600, notesHeight(28, 600, notes, 3))) { page = next(); y = 574; }
  drawNotes(page, 28, y, 600, 'NOTES', notes, 3);
}

/** Plant, risers and levels; millimetres on paper from the top left corner of the frame. */
function schematic(c: SheetCtx, d: ChwDesign, levels: { name: string; elevation: number }[]): void {
  const b = c.b;
  const k = c.sheet.scale;
  const X = (v: number): number => PX(c, 28 + v);
  const Y = (v: number): number => PY(c, 574 - v);
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number): void => b.line(layer, X(x1), Y(y1), X(x2), Y(y2));
  const box = (x: number, y: number, w: number, h: number): void => b.rect('M-HVAC-EQPM', X(x), Y(y + h), w * k, h * k);
  const text = (x: number, y: number, t: string, h = 2.5, align: 'left' | 'center' = 'left'): void => b.text('FP-ANNO', X(x), Y(y), h, t, { align });
  const valve = (layer: string, x: number, y: number): void => { b.solid(layer, [[X(x - 1.6), Y(y - 2.2)], [X(x + 1.6), Y(y - 2.2)], [X(x), Y(y)]]); b.solid(layer, [[X(x - 1.6), Y(y + 2.2)], [X(x + 1.6), Y(y + 2.2)], [X(x), Y(y)]]); };
  const roof = d.settings.place === 'roof';
  const shown = levels.map((l, i) => ({ ...l, i })).reverse();
  const PLANT = 150;
  const h = Math.min(34, (520 - PLANT - 40) / shown.length);
  const top = roof ? PLANT + 20 : 20;
  const p0 = roof ? 14 : top + shown.length * h + 16; // top of the plant
  const [sx, rx] = [110, 122];

  // plant: return header, pumps, chillers, supply header
  const nCh = d.chillersTotal;
  const nP = d.pumps.total;
  const cols = Math.max(nCh, nP);
  const step = Math.min(78, 400 / cols);
  const x0 = 200;
  const xEnd = x0 + step * (cols - 1) + 16;
  const [hs, hp, hr] = [p0 + 8, p0 + 66, p0 + 112];
  const main = `DN ${d.main.dn}`;
  line(S, sx, hs, xEnd + 14, hs);
  line(R, rx, hr, xEnd + 14, hr);
  line('M-HVAC-EQPM', x0, hp, x0 + step * (cols - 1), hp);
  text(140, hs - 2, `CHWS ${main}`);
  text(122, hr + 5, `CHWR ${main}`);
  for (let i = 0; i < nCh; i++) {
    const x = x0 + i * step;
    line(S, x, hs, x, hs + 16);
    box(x - Math.min(24, step / 2 - 2), hs + 16, Math.min(48, step - 4), 22);
    text(x, hs + 25, `CH-${i + 1}`, 3.5, 'center');
    text(x, hs + 32, `${d.chillerKw} kW`, 2.5, 'center');
    line('M-HVAC-EQPM', x, hs + 38, x, hp);
    valve(S, x, hs + 9);
    valve('M-HVAC-EQPM', x, hs + 47);
  }
  for (let i = 0; i < nP; i++) {
    const x = x0 + i * step;
    line('M-HVAC-EQPM', x, hp, x, hp + 16);
    b.circle('M-HVAC-EQPM', X(x), Y(hp + 21), 5 * k);
    b.solid('M-HVAC-EQPM', [[X(x - 3.5), Y(hp + 23)], [X(x + 3.5), Y(hp + 23)], [X(x), Y(hp + 16.5)]]);
    line(R, x, hp + 26, x, hr);
    valve('M-HVAC-EQPM', x, hp + 8);
    valve(R, x, hp + 37);
    text(x + 7, hp + 20, `CHWP-${i + 1}`);
    text(x + 7, hp + 24.5, i === nP - 1 ? 'SPARE' : `${d.pumps.flow.toFixed(1)} L/s`);
    if (step > 45) text(x + 7, hp + 29, i === nP - 1 ? '' : `${d.pumps.headM.toFixed(0)} m, ${d.pumps.motorKw} kW`);
  }
  line(S, xEnd + 14, hs, xEnd + 14, (hs + hr) / 2);
  line(R, xEnd + 14, (hs + hr) / 2, xEnd + 14, hr);
  valve(S, xEnd + 14, (hs + hr) / 2);
  text(xEnd + 18, (hs + hr) / 2, 'BYPASS, MINIMUM');
  text(xEnd + 18, (hs + hr) / 2 + 4.5, 'FLOW VALVE');
  // expansion tank, air separator and buffer on the return
  line('M-HVAC-EQPM', 150, hr, 150, hr - 14);
  box(144, hr - 36, 12, 22);
  text(150, hr - 39, 'ET-1', 2.5, 'center');
  text(150, hr - 24, `${d.expansion.tankL} L`, 2.5, 'center');
  b.circle('M-HVAC-EQPM', X(172), Y(hr), 3.5 * k);
  text(172, hr + 8, 'AIR SEPARATOR', 2.5, 'center');
  if (d.bufferL) text(150, hr + 14, `BUFFER TANK ${d.bufferL} L ON THE RETURN HEADER`);
  text(0, p0 + 8, roof ? 'PLANT ON ROOF' : 'PLANT ON GROUND', 3.5);
  text(0, p0 + 14, `BUILDING PEAK ${(d.block.peak / 3412.142).toFixed(0)} kW`);
  text(0, p0 + 19, `${d.settings.supplyC} / ${d.settings.returnC} deg C`);

  // risers and levels
  const mid = (n: number): number => top + n * h + h * 0.5;
  const far = shown.findIndex((q) => q.i === d.risers[d.risers.length - 1].to);
  const end = mid(far);
  line(S, sx, hs, sx, end - (roof ? 1.5 : 1.5));
  line(R, rx, hr, rx, end + 1.5);
  shown.forEach((l, n) => {
    const q = d.levels[l.i];
    const y = mid(n);
    line('M-DETL', 0, top + (n + 1) * h, 560, top + (n + 1) * h);
    text(0, top + (n + 1) * h - 2, `${l.name.toUpperCase()}  ${l.elevation >= 0 ? '+' : ''}${l.elevation.toFixed(2)}`);
    const r = d.risers.find((x) => x.to === l.i);
    if (r) text(88, y + (h > 14 ? 3 : 1), `DN ${r.pipe.dn}`);
    if (!q.units.length) return;
    const dn = Math.max(...q.pipes.map((x) => x.dn));
    line(S, sx, y - 1.5, 210, y - 1.5);
    line(R, rx, y + 1.5, 210, y + 1.5);
    valve(S, 140, y - 1.5);
    text(148, y - 3.5, `DN ${dn}, ${q.flow.toFixed(2)} L/s`);
    arrowLine(b, [X(190), Y(y - 1.5)], [X(204), Y(y - 1.5)], k, S);
    box(210, y - 4, 26, 8);
    text(223, y + 1.2, `${q.units.length} UNIT${q.units.length > 1 ? 'S' : ''}`, 2.5, 'center');
    const most = q.units.reduce((a, u) => (u.lossKpa > a.lossKpa ? u : a));
    text(242, y + 1.2, `${q.units.reduce((a, u) => a + u.kw, 0).toFixed(1)} kW OF COILS. HIGHEST LOOP LOSS ${most.lossKpa.toFixed(0)} kPa AT ${most.name.toUpperCase()}`.slice(0, 95));
  });
}

/** Chillers, pumps and headers to scale. */
function plantPlan(open: Open, d: ChwDesign): void {
  const lay = plantLayout(d);
  const all = [...lay.chillers, ...lay.pumps, lay.tank];
  const [x0, x1] = [Math.min(...all.map((b) => b.x - b.w / 2)), Math.max(...all.map((b) => b.x + b.w / 2))];
  const [y0, y1] = [Math.min(...all.map((b) => b.y - b.d / 2)), Math.max(...all.map((b) => b.y + b.d / 2))];
  const scale = [20, 25, 50, 100, 200].find((n) => ((x1 - x0 + 5) * 1000) / n < 560 && ((y1 - y0 + 5) * 1000) / n < 420) ?? 250;
  const c = open('M-803', 'CHILLER PLANT LAYOUT', scale);
  const b = c.b;
  const cx = PX(c, 320);
  const cy = PY(c, 330);
  const X = (v: number): number => cx + (v - (x0 + x1) / 2) * 1000;
  const Y = (v: number): number => cy - (v - (y0 + y1) / 2) * 1000;
  const g = 60;
  for (const r of lay.runs) {
    const o = r.service === 'supply' ? g : r.service === 'return' ? -g : 0;
    b.line(r.service === 'supply' ? S : r.service === 'return' ? R : 'M-HVAC-EQPM', X(r.a[0]) + o, Y(r.a[1]) + o, X(r.b[0]) + o, Y(r.b[1]) + o);
  }
  const dn = `DN ${d.main.dn}`;
  const side = Math.sign(lay.entry);
  b.text('FP-ANNO', X(lay.entry) + side * 3 * scale, Y(0), 2.5, `CHWS AND CHWR ${dn}, FROM THE RISER`, { align: side < 0 ? 'right' : 'left' });
  const put = (q: Block, words: string[]): void => {
    b.rect('M-HVAC-EQPM', X(q.x - q.w / 2), Y(q.y + q.d / 2), q.w * 1000, q.d * 1000);
    words.forEach((t, i) => b.text('FP-ANNO', X(q.x), Y(q.y) + ((words.length - 1) / 2 - i) * 4 * scale, 2.5, t, { align: 'center' }));
  };
  for (const q of lay.chillers) put(q, [q.tag, `${d.chillerKw} kW`]);
  for (const q of lay.pumps) { put(q, []); b.text('FP-ANNO', X(q.x), Y(q.y + q.d / 2 + 0.75) - 2 * scale, 2.5, q.tag.replace('CHWP-', 'P-'), { align: 'center' }); }
  b.circle('M-HVAC-EQPM', X(lay.tank.x), Y(lay.tank.y), 250);
  b.text('FP-ANNO', X(lay.tank.x), Y(lay.tank.y + 0.45) - 2 * scale, 2.5, 'ET-1', { align: 'center' });
  const c0 = lay.chillers[0];
  const dim = (xa: number, xb: number, y: number): void => {
    b.line('FP-DIMS', X(xa), Y(y), X(xb), Y(y));
    for (const x of [xa, xb]) { b.line('FP-DIMS', X(x), Y(y) - 2 * scale, X(x), Y(y) + 2 * scale); b.line('FP-DIMS', X(x) - scale, Y(y) - scale, X(x) + scale, Y(y) + scale); }
    b.text('FP-DIMS', X((xa + xb) / 2), Y(y) + 2.2 * scale, 2.5, String(Math.round((xb - xa) * 1000)), { align: 'center' });
  };
  dim(c0.x - c0.w / 2, c0.x + c0.w / 2, y0 - 0.6);
  if (lay.chillers.length > 1) dim(c0.x + c0.w / 2, lay.chillers[1].x - c0.w / 2, y0 - 0.6);
  drawNotes(c, 28, 120, 560, 'NOTES', [
    `Plant on the ${d.settings.place}. ${d.settings.chillerSize && d.settings.pumpSize ? 'Equipment sizes are from the product data: check its service and air clearances.' : 'Equipment sizes are typical: replace them with the approved submittal, with its service and air clearances.'}`,
    'Set the chillers and the pumps on concrete bases with vibration isolators. The structural engineer confirms the load.',
    'P: chilled water pump. ET-1: expansion tank. Leave the full tube or fan withdrawal length free.'
  ], 3);
}
