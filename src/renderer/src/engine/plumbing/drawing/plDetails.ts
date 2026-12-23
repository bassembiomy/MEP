/** Pump room and tanks (P-501), sump, interceptor and chamber (P-502), typical details (P-503). */
import { clause } from '../codes';
import { drainLabel } from '../pipes';
import type { PumpSet, SumpPit, Tank } from '../plTypes';
import { type CellSpec, type PlSheetData, lvl } from './plKit';

const DOWN = [270, 300, 240, 315, 225, 330, 210, 0, 180];
const RIGHT = [0, 20, 340, 40, 320, 60, 300];
const LEFT = [180, 160, 200, 140, 220, 120, 240];

function tankPlan(t: Tank, sets: PumpSet[]): CellSpec {
  const L = t.length * 1000;
  const W = t.width * 1000;
  const wall = 200;
  const n = sets.reduce((a, q) => a + q.duty + q.standby, 0);
  const room = n * 800 + sets.length * 500;
  const w = Math.max(L + 2 * wall, room);
  const h = W + 2 * wall + (n ? 2900 : 600);
  return {
    title: `${t.tag} - PLAN`, sub: 'WATER TANK AND PUMPS', w, h,
    draw: (d) => {
      const y0 = h - W - 2 * wall;
      const x0 = (w - L - 2 * wall) / 2;
      d.rect(x0, y0, L + 2 * wall, W + 2 * wall, 'P-EQPM', false);
      d.rect(x0 + wall, y0 + wall, L, W, 'P-EQPM', false);
      const two = t.compartments > 1;
      if (two) d.rect(x0 + wall + L / 2 - 100, y0 + wall, 200, W, 'P-EQPM');
      d.dim(x0 + wall, y0 + W + 2 * wall, x0 + wall + L, y0 + W + 2 * wall, 16);
      d.dim(x0, y0 + wall, x0, y0 + wall + W, 8);
      const holes = two ? [L * 0.2, L * 0.8] : [L * 0.2];
      for (const q of holes) d.rect(x0 + wall + q - 300, y0 + W + wall - 700, 600, 600);
      d.note(x0 + wall + holes[holes.length - 1], y0 + W + wall - 100, ['MANHOLE 600 x 600', 'WITH LOCKED COVER'], [45, 60, 30, 75, 90, 120]);
      [t.tag, `${t.volumeM3} m3 NET`, two ? '2 COMPARTMENTS' : '1 COMPARTMENT'].forEach((q, i) => d.P.text('FP-ANNO', ...d.at(x0 + wall + (two ? L * 0.25 - 50 : L / 2), y0 + wall + W * 0.45 - i * 4.5 * d.c.sheet.scale), 2.5, q, { align: 'center' }));
      if (n === 0) return;
      const hy = y0 - 700;
      d.line(200, hy, w - 200, hy, 'P-DOMW-COLD');
      for (const q of two ? [L * 0.25, L * 0.75] : [L * 0.5]) {
        d.line(x0 + wall + q, y0 + wall + 150, x0 + wall + q, hy, 'P-DOMW-COLD');
        d.sym('P-VALV-GATE', x0 + wall + q, y0 - 300, 250, 90);
      }
      d.note(w - 200, hy, ['SUCTION HEADER'], [30, 45, 15, 60, 0, 90]);
      let x = (w - room) / 2 + 250;
      for (const s of sets) {
        const k = s.duty + s.standby;
        const dy = hy - 1750;
        for (let i = 0; i < k; i++) {
          const px = x + 400 + i * 800;
          d.line(px, hy, px, hy - 700, 'P-DOMW-COLD');
          d.sym('P-VALV-GATE', px, hy - 300, 200, 90);
          d.sym('P-PUMP', px, hy - 900, 450, 270, 'P-EQPM', s.tag);
          d.line(px, hy - 1125, px, dy, 'P-DOMW-COLD');
          d.sym('P-VALV-CHCK', px, hy - 1290, 180, 270);
          d.sym('P-VALV-GATE', px, hy - 1530, 180, 90);
        }
        d.line(x + 200, dy, x + k * 800, dy, 'P-DOMW-COLD');
        d.down(x + 400 + (k - 1) * 400, dy, [`${s.tag}  ${s.duty} DUTY + ${s.standby} STANDBY`, `${s.flowEach.toFixed(2)} L/s AT ${s.headM.toFixed(0)} m, ${s.motorKw} kW`, ...(s.vesselL ? [`PRESSURE VESSEL ${s.vesselL} L`] : [])]);
        x += k * 800 + 500;
      }
    }
  };
}

function tankSection(x: PlSheetData, t: Tank, sets: PumpSet[]): CellSpec {
  const L = Math.min(t.length * 1000, 5000);
  const D = t.depth * 1000;
  const H = D + 400;
  const wall = 200;
  return {
    title: `${t.tag} - SECTION`, sub: `TANK CONNECTIONS (${clause(x.p.code, x.p.settings, 'tank')})`, w: L + 2 * wall + 2600, h: H + 900,
    draw: (d) => {
      const y = 300;
      d.mass(0, y - 200, L + 2 * wall, 200);
      d.mass(0, y, wall, H);
      d.mass(L + wall, y, wall, H);
      d.mass(0, y + H, L + 2 * wall - 1000, 200);
      d.mass(L + 2 * wall - 300, y + H, 300, 200);
      d.water(wall, y + D, L);
      d.dim(wall + L * 0.3, y, wall + L * 0.3, y + D, 0, `${D} WATER`);
      // inlet with float valve
      d.path([[-900, y + D + 250], [wall + 300, y + D + 250], [wall + 300, y + D + 120]], 'P-DOMW-COLD');
      d.sym('P-VALV-GATE', -500, y + D + 250, 180);
      d.circle(wall + 550, y + D + 40, 80);
      d.line(wall + 300, y + D + 120, wall + 480, y + D + 60);
      d.note(-700, y + D + 250, ['INLET WITH FLOAT VALVE', 'AND ISOLATING VALVE'], [90, 120, 60, 135, 180]);
      // overflow and drain
      d.path([[wall + 150, y + D + 50], [-350, y + D + 50], [-350, y - 100]], 'P-SANR-PIPE');
      d.note(-350, y + D * 0.6, [`OVERFLOW ${drainLabel(t.overflowIn)}`, 'INSECT SCREEN, AIR GAP'], LEFT);
      d.path([[wall + 100, y + 60], [-600, y + 60]], 'P-SANR-PIPE');
      d.sym('P-VALV-GATE', -150, y + 60, 160);
      d.note(-600, y + 60, [`DRAIN ${drainLabel(t.drainIn)}`, 'TO FLOOR DRAIN'], [200, 180, 220, 240, 270]);
      // vent, cover, ladder
      d.path([[L * 0.45, y + H + 200], [L * 0.45, y + H + 550], [L * 0.45 + 200, y + H + 550], [L * 0.45 + 200, y + H + 430]], 'P-SANR-VENT');
      d.note(L * 0.45 + 100, y + H + 550, ['SCREENED VENT'], [90, 45, 135, 30, 150]);
      d.rect(L + 2 * wall - 1000, y + H + 200, 700, 40);
      d.note(L + 2 * wall - 650, y + H + 240, ['LOCKED COVER 600 x 600', 'ABOVE THE FLOOR LEVEL'], [60, 90, 45, 30, 120]);
      for (let k = 0; k < 5; k++) d.line(L + wall - 130, y + 300 + (k * (H - 500)) / 4, L + wall - 30, y + 300 + (k * (H - 500)) / 4);
      // level switches
      d.line(wall + L * 0.8, y + H, wall + L * 0.8, y + 300);
      d.circle(wall + L * 0.8, y + 300, 40);
      d.note(wall + L * 0.8, y + H, ['LEVEL SWITCHES: PUMP STOP, ALARM'], [90, 100, 80, 60, 45, 120, 110, 70]);
      // suction
      d.path([[L, y + 150], [L + 2 * wall + 1100, y + 150]], 'P-DOMW-COLD');
      d.rect(L + wall - 20, y + 50, 40, 200);
      d.sym('P-VALV-GATE', L + 2 * wall + 500, y + 150, 220);
      if (sets.length) d.sym('P-PUMP', L + 2 * wall + 1300, y + 150, 420, 0, 'P-EQPM');
      d.note(L + 2 * wall + 850, y + 150, [sets.length ? `SUCTION TO ${sets.map((s) => s.tag).join(', ')}` : 'OUTLET TO THE GRAVITY ZONES', 'PUDDLE FLANGE IN THE WALL'], [60, 45, 75, 30, 90]);
      d.down(L * 0.4, y - 200, ['WATERPROOF LINING APPROVED', 'FOR DRINKING WATER']);
    }
  };
}

export function pumpRoomCells(x: PlSheetData): CellSpec[] {
  const w = x.d.water;
  const low = [...(w.transfer ? [w.transfer] : []), ...w.zones.filter((z) => z.kind === 'booster').map((z) => z.pumps!)];
  const top = w.zones.filter((z) => z.kind === 'roof-booster').map((z) => z.pumps!);
  return [tankPlan(w.ground, low), tankSection(x, w.ground, low), ...(w.roof ? [tankPlan(w.roof, top), tankSection(x, w.roof, top)] : [])];
}

function sumpCell(x: PlSheetData, s: SumpPit): CellSpec {
  const W = s.width * 1000;
  const H = s.depth * 1000;
  const wall = 200;
  return {
    title: `${s.kind === 'garage' ? 'GARAGE SUMP PIT' : 'SEWAGE SUMP PIT'} ${s.tag}`, sub: `SECTION. SUBMERSIBLE PUMPS ${s.pumps.duty} DUTY + ${s.pumps.standby} STANDBY, ${s.pumps.flowEach.toFixed(2)} L/s AT ${s.pumps.headM.toFixed(0)} m, ${s.pumps.motorKw} kW (${clause(x.p.code, x.p.settings, 'sump')})`, w: W + 2 * wall + 900, h: H + 1400,
    draw: (d) => {
      const y = 250;
      const [fx, eff] = [W + wall, s.effectiveL / (s.width * s.width)];
      d.mass(0, y - 250, W + 2 * wall, 250);
      d.mass(0, y, wall, H);
      d.mass(fx, y, wall, H);
      d.mass(-700, y + H - 150, 700, 150);
      d.mass(W + 2 * wall, y + H - 150, 700, 150);
      d.rect(wall, y + H - 40, W, 40);
      const start = 400 + eff;
      d.water(wall, y + start, W);
      d.line(wall, y + 400, fx, y + 400, 'P-WATR');
      const px = [wall + W * 0.3, wall + W * 0.7];
      for (const q of px) {
        d.rect(q - 110, y + 30, 220, 330, 'P-EQPM');
        d.line(q, y + 360, q, y + H + 750, 'P-SANR-PUMP');
        d.sym('P-VALV-CHCK', q, y + H + 200, 160, 90);
        d.sym('P-VALV-GATE', q, y + H + 450, 160, 90);
      }
      d.path([[px[0], y + H + 750], [W + 2 * wall + 700, y + H + 750]], 'P-SANR-PUMP');
      d.path([[-700, y + H - s.inletDepth * 1000], [wall + 50, y + H - s.inletDepth * 1000]], 'P-SANR-PIPE');
      d.note(-400, y + H - s.inletDepth * 1000, ['INLET'], [225, 200, 250, 180, 270]);
      d.note(W + 2 * wall + 400, y + H + 750, [`DISCHARGE ${drainLabel(s.dischargeIn)}`], [90, 60, 45, 120]);
      for (const [at, t] of [[start, 'START'], [400, 'STOP']] as const) d.P.text('FP-ANNO', ...d.at(wall + W / 2, y + at + 40), 2.5, t, { align: 'center' });
      d.note(px[1] + 80, y + H + 200, ['CHECK AND ISOLATING', 'VALVE ON EACH PUMP'], [0, 20, 340, 30, 45]);
      d.note(wall + W * 0.08, y + H, [s.kind === 'garage' ? 'HEAVY DUTY GRATING' : 'GAS TIGHT COVER, VENT 50 mm MIN.'], [135, 120, 150, 110, 160]);
      d.dim(0, y, 0, y + H, 12);
      d.dim(wall, y + H - 40, fx, y + H - 40, -22);
      d.down(W * 0.2, y - 250, ['HIGH LEVEL ALARM AND', 'ALTERNATING DUTY']);
    }
  };
}

function interceptorCell(x: PlSheetData): CellSpec {
  const q = x.d.drainage.interceptor!;
  const L = q.length * 1000;
  const D = q.depth * 1000;
  const wall = 200;
  return {
    title: `SAND TRAP AND OIL INTERCEPTOR ${q.tag}`, sub: `SECTION, ${q.volumeM3} m3 (${clause(x.p.code, x.p.settings, 'oil')})`, w: L + 2500, h: D + 1300,
    draw: (d) => {
      const y = 250;
      const x1 = 1100;
      const H = D + 450;
      d.mass(0, y - 200, 1000, 200);
      d.mass(0, y, wall, H);
      d.mass(800, y, wall, H);
      d.water(wall, y + D, 600);
      d.path([[-600, y + D + 100], [wall + 60, y + D + 100]], 'P-SANR-PIPE');
      d.path([[740, y + D - 150], [740, y + D], [x1 + 300, y + D], [x1 + 300, y + D - 300]], 'P-SANR-PIPE');
      d.mass(x1, y - 200, L + 2 * wall, 200);
      d.mass(x1, y, wall, H);
      d.mass(x1 + L + wall, y, wall, H);
      d.water(x1 + wall, y + D - 60, L);
      d.rect(x1 + wall + L * 0.4, y + 300, 80, H - 300);
      d.rect(x1 + wall + L * 0.72, y, 80, D - 250);
      const xo = x1 + L + wall;
      d.path([[xo - 150, y + 350], [xo - 150, y + D - 60], [xo + 900, y + D - 60]], 'P-SANR-PIPE');
      for (const [a, w] of [[0, 1000], [x1, L + 2 * wall]]) d.rect(a, y + H, w, 60);
      d.path([[x1 + wall + L * 0.2, y + H + 60], [x1 + wall + L * 0.2, y + H + 400]], 'P-SANR-VENT');
      d.note(x1 + wall + L * 0.2, y + H + 400, ['VENT TO THE OPEN AIR'], [90, 60, 45, 120]);
      d.note(-400, y + D + 100, ['FROM GARAGE DRAINS'], [120, 135, 90, 150, 180]);
      d.note(500, y + H + 60, ['HEAVY DUTY COVERS'], [100, 120, 90, 135]);
      d.note(xo + 600, y + D - 60, ['TO THE SUMP PIT'], [60, 45, 90, 30, 300]);
      d.down(500, y - 200, ['SAND TRAP', x.d.drainage.interceptor!.sandTrap]);
      d.down(x1 + wall + L * 0.3, y - 200, [`${q.length} x ${q.width} x ${q.depth} m INSIDE`, 'OIL STAYS BEHIND THE BAFFLE']);
    }
  };
}

function chamberCell(x: PlSheetData): CellSpec {
  const list = x.d.drainage.chambers;
  const q = list[0];
  const W = q ? parseInt(q.size.replace(/^\D+/, ''), 10) : 600;
  const H = Math.max(600, Math.round((q?.depth ?? 0.6) * 1000));
  const wall = 200;
  const pipe = q ? q.next.sizeIn * 25.4 : 150;
  return {
    title: 'INSPECTION CHAMBER (IC)', sub: 'SECTION, SIZES IN THE CHAMBER SCHEDULE', w: W + 1700, h: H + 900,
    draw: (d) => {
      const y = 250;
      d.mass(-100, y - 200, W + 2 * wall + 200, 200);
      d.mass(0, y, wall, H - 100);
      d.mass(W + wall, y, wall, H - 100);
      d.rect(0, y + H - 100, W + 2 * wall, 100);
      d.path([[wall, y + pipe], [wall + W * 0.25, y + 20], [wall + W * 0.75, y], [wall + W, y + pipe - 20]]);
      for (const o of [0, pipe]) {
        d.line(-600, y + 20 + o, wall, y + 20 + o, 'P-SANR-PIPE');
        d.line(W + wall, y + o, W + 2 * wall + 600, y + o, 'P-SANR-PIPE');
      }
      for (let k = 1; k * 300 < H - 150; k++) d.rect(wall, y + k * 300, 120, 25);
      d.note(wall + W / 2, y + H, ['CAST IRON COVER AND FRAME', 'HEAVY DUTY IN ROADS', q ? `COVER ${lvl(q.ground)} (${q.tag})` : ''].filter(Boolean), [60, 45, 90, 30, 120]);
      d.note(W + 2 * wall + 300, y + pipe / 2, [q ? `INVERT ${lvl(q.invert)} (${q.tag})` : 'INVERT'], [45, 60, 30, 90]);
      d.note(-300, y + 20 + pipe, ['INLET, 20 mm ABOVE', 'THE OUTLET'], [120, 135, 90, 150]);
      d.down(wall + W * 0.4, y - 200, ['BENCHING WITH A FALL TO THE CHANNEL']);
      d.dim(wall, y + H * 0.62, wall + W, y + H * 0.62, 0, `${W}`);
      d.dim(0, y, 0, y + H, 14);
    }
  };
}

export function groundCells(x: PlSheetData): CellSpec[] {
  const g = x.d.drainage;
  return [...g.sumps.map((s) => sumpCell(x, s)), ...(g.interceptor ? [interceptorCell(x)] : []), ...(g.chambers.length ? [chamberCell(x)] : [])];
}

export function typicalCells(x: PlSheetData): CellSpec[] {
  const { p, d } = x;
  const ref = (k: Parameters<typeof clause>[2]): string => clause(p.code, p.settings, k);
  const out: CellSpec[] = [];
  out.push({
    title: 'WATER CLOSET CONNECTION', sub: ref('dfu'), w: 1500, h: 1500,
    draw: (d) => {
      d.mass(-200, 400, 700, 180);
      d.mass(720, 400, 700, 180);
      d.mass(-200, 580, 150, 850);
      d.rect(-50, 980, 180, 380, 'P-SANR-FIXT');
      d.path([[130, 980], [330, 980], [750, 960], [700, 700], [660, 582], [540, 582], [480, 760], [130, 850]], 'P-SANR-FIXT');
      for (const q of [555, 665]) d.line(q, 580, q, 180, 'P-SANR-PIPE');
      d.path([[555, 180], [-200, 160]], 'P-SANR-PIPE');
      d.path([[665, 180], [665, 60], [-200, 50]], 'P-SANR-PIPE');
      d.path([[130, 700], [40, 700], [40, 980]], 'P-DOMW-COLD');
      d.sym('P-VALV-GATE', 90, 700, 70);
      d.note(700, 700, ['WATER CLOSET WITH TRAP'], [45, 30, 60, 0]);
      d.note(125, 700, ['STOP VALVE AND', 'FLEXIBLE HOSE'], [330, 0, 300, 60]);
      d.note(665, 300, ['SLEEVE, FIRE COLLAR AT', 'FIRE RATED FLOORS'], RIGHT);
      d.note(-100, 100, [`${drainLabel(4)} TO THE STACK`], DOWN);
    }
  });
  out.push({
    title: 'FLOOR DRAIN', sub: 'WATER SEAL 50 mm MIN.', w: 1300, h: 1100,
    draw: (d) => {
      d.mass(-100, 600, 550, 180);
      d.mass(750, 600, 550, 180);
      d.line(-100, 840, 500, 815);
      d.line(700, 815, 1300, 840);
      d.line(-100, 800, 1300, 800);
      d.rect(500, 790, 200, 25);
      d.path([[520, 790], [540, 420], [560, 330], [600, 300], [660, 330], [680, 420], [700, 460], [760, 440], [780, 300], [1300, 280]], 'P-SANR-PIPE');
      d.path([[680, 790], [620, 440], [640, 420], [600, 400], [590, 430]], 'P-SANR-PIPE');
      d.note(600, 815, ['GRATING, 10 mm BELOW', 'THE FINISHED FLOOR'], [90, 60, 120]);
      d.note(0, 800, ['WATERPROOFING TURNED', 'INTO THE DRAIN BODY'], [90, 120, 60, 135]);
      d.note(1200, 283, [`${drainLabel(2)} TO THE BRANCH`], DOWN);
      d.note(560, 340, ['TRAP'], [180, 200, 225, 270]);
    }
  });
  if (p.settings.hot === 'local') out.push({
    title: 'ELECTRIC WATER HEATER', sub: ref('hot'), w: 1100, h: 1600,
    draw: (d) => {
      d.mass(-250, 0, 150, 1600);
      d.rect(-20, 700, 480, 800, 'P-EQPM');
      for (const q of [820, 1380]) d.line(-100, q, -20, q);
      d.path([[80, 700], [80, 300], [-100, 300]], 'P-DOMW-COLD');
      d.path([[360, 700], [360, 180], [-100, 180]], 'P-DOMW-HOTW');
      d.sym('P-VALV-GATE', 80, 420, 80, 90);
      d.sym('P-VALV-CHCK', 80, 580, 80, 90);
      d.sym('P-VALV-GATE', 360, 500, 80, 90);
      d.path([[460, 1300], [620, 1300], [620, 250]], 'P-SANR-PIPE');
      d.sym('P-VALV-GATE', 540, 1300, 90);
      d.note(540, 1345, ['TEMPERATURE AND PRESSURE', 'RELIEF VALVE'], [60, 45, 90, 30]);
      d.note(620, 700, ['DISCHARGE TO A', 'FLOOR DRAIN, AIR GAP'], RIGHT);
      d.note(120, 420, ['COLD: ISOLATING AND', 'CHECK VALVE'], [315, 300, 330, 270]);
      d.note(200, 1500, ['FIXED TO THE WALL FOR', 'ITS WEIGHT WHEN FULL'], [90, 60, 45, 120]);
    }
  });
  out.push({
    title: 'VENT THROUGH THE ROOF', sub: ref('vent'), w: 1200, h: 1300,
    draw: (d) => {
      d.mass(-150, 400, 650, 200);
      d.mass(700, 400, 650, 200);
      for (const q of [550, 650]) d.line(q, 0, q, 1150, 'P-SANR-VENT');
      d.path([[-150, 640], [440, 640], [500, 900], [550, 900]]);
      d.path([[1350, 640], [760, 640], [700, 900], [650, 900]]);
      d.rect(530, 1150, 140, 60);
      d.note(670, 1180, ['VENT COWL'], [30, 45, 0, 60]);
      d.note(710, 850, ['WATERPROOFING TURNED UP', 'AND SEALED TO THE PIPE'], RIGHT);
      d.dim(1000, 640, 1000, 1150, 0, '150 MIN.');
      d.note(550, 200, ['VENT STACK'], LEFT);
    }
  });
  const base = d.drainage.stacks[0];
  if (base) out.push({
    title: 'FOOT OF THE STACK', sub: ref('cleanout'), w: 1500, h: 1400,
    draw: (d) => {
      for (const q of [0, 110]) d.path([[300 + q, 1400], [300 + q, 700], [420 + q * 0.7, 420 + q * 0.6], [700, 300 + q], [1500, 270 + q]], 'P-SANR-PIPE');
      d.rect(260, 900, 190, 200, 'P-SANR-PIPE');
      d.mass(420, 0, 260, 190);
      d.line(550, 190, 550, 330);
      d.note(260, 1000, ['CLEANOUT WITH', 'ACCESS DOOR'], LEFT);
      d.note(450, 520, ['TWO 45 DEGREE BENDS'], [30, 45, 0, 60]);
      d.note(680, 100, ['SUPPORT UNDER THE BEND'], RIGHT);
      d.note(1300, 380, [`${drainLabel(base.baseIn)} TO THE CHAMBER`], [90, 60, 45, 120]);
    }
  });
  if (d.water.zones.some((z) => z.pumps)) out.push({
    title: 'BOOSTER SET', sub: 'CONNECTIONS OF ONE PUMP', w: 2300, h: 1500,
    draw: (d) => {
      d.mass(300, 0, 1100, 150);
      d.rect(600, 150, 300, 80, 'P-EQPM');
      d.sym('P-PUMP', 750, 420, 380, 0, 'P-EQPM');
      d.path([[-300, 420], [560, 420]], 'P-DOMW-COLD');
      d.sym('P-VALV-GATE', -50, 420, 160);
      d.rect(250, 360, 120, 120);
      d.path([[940, 420], [1250, 420], [1250, 1150], [2200, 1150]], 'P-DOMW-COLD');
      d.rect(1020, 360, 120, 120);
      d.sym('P-VALV-CHCK', 1250, 650, 160, 90);
      d.sym('P-VALV-GATE', 1250, 900, 160, 90);
      d.path([[1700, 1150], [1700, 900]], 'P-DOMW-COLD');
      d.rect(1530, 400, 340, 500, 'P-EQPM');
      d.note(310, 480, ['FLEXIBLE CONNECTORS'], [90, 60, 120, 75]);
      d.note(-50, 340, ['ISOLATING VALVE', 'AND STRAINER'], DOWN);
      d.note(1170, 650, ['CHECK VALVE'], LEFT);
      d.note(1870, 650, ['PRESSURE VESSEL'], RIGHT);
      d.note(2000, 1150, ['PRESSURE SENSOR TO THE', 'SPEED CONTROLLER'], [90, 60, 120, 45]);
      d.note(400, 60, ['BASE WITH VIBRATION PADS'], [200, 180, 225, 270, 240]);
    }
  });
  return out;
}

