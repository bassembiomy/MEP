/**
 * FP-201 — Fire protection system riser diagram (NTS): level lines with name and FFL, the pump room at the bottom with
 * FP-1 and the series booster pumps, a band per pressure zone, one vertical riser per stair tag (express risers dashed),
 * hose valves with PRV tags, a floor control valve assembly per floor valve with its test-and-drain line to the drain
 * riser, the main drain and FDC at the base, and a per-level pressure table.
 * NFPA 14-2019 §7.2, §7.9, §7.11; NFPA 13-2019 §16.9–§16.11; NFPA 20-2019.
 */
import type { FireProject, Id } from '../project/fireProjectTypes';
import type { SystemRiser } from '../riser/riserTypes';
import { levelTag } from '../floor/valveTrim';
import { fractionTag } from '../riser/systemRiser';
import { hoseValve } from './symbols';
import { type Ctx, FRAME, PX, PY, drawNotes, drawTable, notesHeight, sheetTitle } from './sheetKit';
import { prvSymbol } from './sheetStandpipe';

/** Everything the sheet needs: the fresh riser plus the project levels (name, FFL) bottom-up. */
export interface SystemRiserSheetData {
  riser: SystemRiser;
  projectName: string;
  levels: { id: Id; name: string; elevationM: number; isRoof: boolean }[];
  /** Zone control valve trim per level and sprinkler system, bottom-up (FP-202 schedule); covered levels use their own level tag. */
  trimRows: { levelId: Id; levelName: string; systemName: string; trim: { kind: string; tag: string; sizeIn: number }[]; prv: number | null }[];
}

/** Sheet data; null unless a fresh riser exists. */
export function systemRiserSheetData(p: FireProject): SystemRiserSheetData | null {
  const riser = p.generated.riser;
  if (!riser || p.generated.stale) return null;
  const trimRows: SystemRiserSheetData['trimRows'] = [];
  for (const l of p.levels) {
    const owner = (l.typicalOf !== null ? p.levels.find((o) => o.id === l.typicalOf) : null) ?? l;
    const fp = owner.generated.floorPiping;
    if (!fp || owner.generated.stale) continue;
    const lt = levelTag(l.name);
    const ot = levelTag(owner.name);
    for (const sys of fp.systems) {
      if (!sys.trim || sys.trim.length === 0) continue;
      const systemName = owner.systems.find((x) => x.id === sys.systemId)?.name ?? sys.systemId;
      trimRows.push({
        levelId: l.id,
        levelName: l.name,
        systemName,
        trim: sys.trim.map((t) => ({ kind: t.kind, tag: t.tag.endsWith(`-${ot}`) ? `${t.tag.slice(0, t.tag.length - ot.length)}${lt}` : t.tag, sizeIn: t.sizeIn })),
        prv: riser.floorValves.find((f) => f.levelId === l.id && f.systemName === systemName)?.prv?.setPsi ?? null
      });
    }
  }
  return {
    riser,
    projectName: p.info.name,
    levels: p.levels.map((l) => ({ id: l.id, name: l.name, elevationM: l.elevationM, isRoof: l.isRoof })),
    trimRows
  };
}

const psi = (v: number): string => String(Math.round(v));

const X_LEVEL0 = 60;
const X_LEVEL1 = 498;
const TABLE_X = 512;

export function drawSystemRiserSheet(c: Ctx, data: SystemRiserSheetData): void {
  const { b, sheet } = c;
  const S = sheet.scale;
  const sr = data.riser;
  const levels = data.levels;
  const L = levels.length;
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  const ln = (layer: string, x1: number, y1: number, x2: number, y2: number): void => b.line(layer, X(x1), Y(y1), X(x2), Y(y2));
  const tx = (x: number, y: number, h: number, t: string, align: 'left' | 'center' | 'right' = 'left', layer = 'FP-ANNO'): void =>
    b.text(layer, X(x), Y(y), h, t, { align, vAlign: 'middle' });

  sheetTitle(c, 24, 572, 'FIRE PROTECTION SYSTEM RISER DIAGRAM', `NOT TO SCALE - ${sr.zones.length} PRESSURE ZONE${sr.zones.length > 1 ? 'S' : ''} - ${sr.strategy === 'prv' ? 'PRESSURE-REGULATING VALVES FITTED' : 'NO PRESSURE-REGULATING VALVES'}`);

  // ── geometry (paper mm) ────────────────────────────────────────────────────────────────────
  const yBase = 104;
  const yTopMax = 540;
  // Spread the levels over the full drawing height (the top level sits at yTopMax − one pitch for the roof outlet text).
  const pitch = Math.max(4.5, Math.min(70, (yTopMax - yBase) / Math.max(L, 1)));
  const yOf = (i: number): number => yBase + i * pitch;
  const liOf = new Map(levels.map((l, i) => [l.id, i]));
  const th = pitch >= 20 ? 3.0 : pitch >= 7 ? 2.2 : 1.8;

  // level lines with name and FFL
  levels.forEach((l, i) => {
    const y = yOf(i);
    ln('FP-LEVL', X_LEVEL0, y, X_LEVEL1 - 40, y);
    tx(22, y, th, `${l.name}  ${l.elevationM >= 0 ? '+' : '-'}${Math.abs(l.elevationM).toFixed(3)}`, 'left', 'FP-LEVL');
  });

  // zone bands
  const zoneBottomY = (zi: number): number => yOf(liOf.get(sr.zones[zi].levelIds[0]) ?? 0) - pitch / 2;
  const zoneTopY = (zi: number): number => yOf(liOf.get(sr.zones[zi].levelIds[sr.zones[zi].levelIds.length - 1]) ?? 0) + pitch / 2;
  sr.zones.forEach((z, zi) => {
    const y0 = zoneBottomY(zi);
    const y1 = zoneTopY(zi);
    b.rect('FP-HIDN', X(X_LEVEL0 - 2), Y(y0), (X_LEVEL1 - 40 - X_LEVEL0 + 4) * S, (y1 - y0) * S);
    tx(X_LEVEL1 - 42, y1 - 3, 2.4, `${z.name.toUpperCase()}  ${z.pump.tag} ${z.pump.ratedNetPressurePsi} PSI NET`, 'right');
    tx(X_LEVEL1 - 42, y1 - 6.5, 2.0, `MAX STATIC ${psi(z.maxStaticPsi)} PSI  HEIGHT ${psi(z.heightFt)} FT`, 'right');
  });

  // ── pump room and base ─────────────────────────────────────────────────────────────────────
  const yHdr = 82;
  b.rect('FP-EQPM', X(X_LEVEL0), Y(24), (200 * S), (48 * S));
  tx(X_LEVEL0 + 3, 68, 2.6, 'FIRE PUMP ROOM');
  sr.zones.forEach((z, zi) => {
    const bx = X_LEVEL0 + 6 + zi * 46;
    b.rect('FP-EQPM', X(bx), Y(34), 40 * S, 20 * S);
    tx(bx + 20, 48, 2.6, z.pump.tag, 'center');
    tx(bx + 20, 42, 1.9, `${psi(z.pump.ratedNetPressurePsi)} PSI NET`, 'center');
    tx(bx + 20, 37, 1.9, `${psi(z.pump.ratedFlowGpm)} GPM`, 'center');
    if (zi > 0) tx(bx - 3, 55.5, 1.7, 'IN SERIES', 'center');
  });
  tx(X_LEVEL0 + 3, 28, 1.9, `PUMP CENTRE LINE ${sr.pumpCLElevationM.toFixed(2)} M  SUCTION ${psi(sr.suction.at100Psi)} PSI @ RATED, MAX STATIC ${psi(sr.suction.maxStaticPsi)} PSI`);

  // main drain and FDC at the base
  const xDrainOut = X_LEVEL0 + 214;
  ln('FP-PIPE-DRAN', xDrainOut, yHdr - 6, xDrainOut + 24, yHdr - 6);
  tx(xDrainOut + 26, yHdr - 6, 2.0, `${sr.mainDrainIn}" MAIN DRAIN`);
  if (sr.fdc) {
    const fx = X_LEVEL1 - 28;
    b.rect('FP-EQPM', X(fx), Y(yHdr + 6), 10 * S, 7 * S);
    tx(fx + 5, yHdr + 9.5, 1.7, 'FDC', 'center');
    tx(fx + 5, yHdr + 3.3, 1.6, `${sr.fdc.inlets} x ${sr.fdc.inletSizeIn}" INLETS`, 'center');
    ln('FP-PIPE-DISC', fx, yHdr + 9.5, fx - 4, yHdr + 9.5);
  }

  // ── risers ─────────────────────────────────────────────────────────────────────────────────
  const stacks = sr.standpipes;
  const nZ = sr.zones.length;
  const zoneOfLevel = new Map<Id, number>();
  sr.zones.forEach((z, zi) => z.levelIds.forEach((id) => zoneOfLevel.set(id, zi)));
  const xStart = 250;
  const stackW = Math.max(14, Math.min(5 * nZ + 26, (X_LEVEL1 - 52 - xStart) / Math.max(stacks.length, 1)));
  const xr = (k: number, zi: number): number => xStart + k * stackW + zi * 5;
  const xDrain = 128;

  if (stacks.length > 0) {
    ln('FP-PIPE-DISC', X_LEVEL0 + 190, yHdr, xr(stacks.length - 1, nZ - 1) + 0, yHdr);
    ln('FP-PIPE-DISC', X_LEVEL0 + 190, yHdr, X_LEVEL0 + 190, 56);
  }
  stacks.forEach((st, k) => {
    sr.zones.forEach((z, zi) => {
      const x = xr(k, zi);
      const mine = z.elements.filter((e) => e.kind !== 'floor-valve' && e.tag === st.tag);
      const levelsY = mine.map((e) => yOf(liOf.get(e.levelId) ?? 0));
      if (zi > 0) {
        // express riser through the lower zones: dashed
        b.line('FP-HIDN', X(x), Y(yHdr), X(x), Y(zoneBottomY(zi)));
        tx(x + 1.6, (yHdr + zoneBottomY(zi)) / 2, 1.6, `XR ${z.pump.tag}`);
      }
      if (levelsY.length > 0) {
        const lo = zi === 0 ? yHdr : zoneBottomY(zi);
        ln('FP-PIPE-DISC', x, lo, x, Math.max(...levelsY));
      }
      for (const e of mine) {
        const y = yOf(liOf.get(e.levelId) ?? 0);
        hoseValve(b, X(x + 3), Y(y), 180, 3.2 * S);
        if (e.prv) {
          prvSymbol(b, X(x), Y(y - pitch * 0.25), 3 * S);
          tx(x + 6, y - pitch * 0.25, 1.7, `PRV ${e.prv.setPsi}`);
        }
        if (e.kind === 'roof-outlet') tx(x + 6, y + 1.8, 1.7, 'ROOF OUTLET');
      }
    });
    const topY = Math.max(...st.levelIds.map((id) => yOf(liOf.get(id) ?? 0)), yHdr);
    tx(xr(k, 0), Math.min(topY + 5, yTopMax + 4), 2.1, `${st.tag} ${fractionTag(st.sizeIn)}`, 'center');
  });
  if (stacks.length === 0) tx(260, 300, 2.6, 'NO STANDPIPE IN THE PROJECT: SPRINKLER FLOOR VALVES ONLY', 'left');

  // ── floor control valve assemblies and the drain riser ────────────────────────────────────────────
  const countAt = new Map<Id, number>();
  const xFcva = 152;
  let drainTop = -Infinity;
  for (const f of sr.floorValves) {
    const li = liOf.get(f.levelId) ?? 0;
    const j = countAt.get(f.levelId) ?? 0;
    countAt.set(f.levelId, j + 1);
    const y = yOf(li) + 0.9 + j * 2.2;
    const zi = f.zoneIndex - 1;
    const xFeed = stacks.length > 0 ? xr(0, zi) : xStart + zi * 5;
    ln('FP-PIPE-DISC', xFeed, y, xFcva + 10, y);
    b.rect('FP-VALV', X(xFcva), Y(y - 1.1), 10 * S, 2.2 * S);
    tx(xFcva + 5, y, 1.3, 'FCVA', 'center', 'FP-VALV');
    if (f.prv) {
      prvSymbol(b, X(xFcva + 22), Y(y), 2.6 * S);
      tx(xFcva + 22, y + 2.4, 1.5, `PRV ${f.prv.setPsi}`, 'center');
    }
    ln('FP-PIPE-DRAN', xFcva, y, xDrain, y);
    tx(xFcva - 2, y + 1.2, 1.4, `T&D ${fractionTag(f.testAndDrainIn)}`, 'right');
    drainTop = Math.max(drainTop, y);
  }
  const prvOutlets = sr.zones.flatMap((z) => z.elements.filter((e) => e.kind !== 'floor-valve' && e.prv));
  for (const e of prvOutlets) drainTop = Math.max(drainTop, yOf(liOf.get(e.levelId) ?? 0));
  if (Number.isFinite(drainTop)) {
    ln('FP-PIPE-DRAN', xDrain, yHdr - 6, xDrain, drainTop + 2);
    ln('FP-PIPE-DRAN', xDrain, yHdr - 6, xDrainOut, yHdr - 6);
    tx(xDrain - 2, drainTop + 4.5, 1.8, `${fractionTag(sr.drainRiser.sizeIn)} DRAIN RISER (${sr.drainRiser.stairTag})`, 'left');
  }

  // ── per-level table (top level first) ────────────────────────────────────────────────────────────
  const tth = L > 45 ? 1.7 : L > 30 ? 2.0 : 2.3;
  const rows: string[][] = [['LEVEL', 'FFL M', 'ZONE', 'HOSE OUTLET STATIC PSI', 'FLOOR VALVE STATIC / DEMAND PSI', 'PRV']];
  for (let i = L - 1; i >= 0; i--) {
    const l = levels[i];
    const zi = zoneOfLevel.get(l.id) ?? 0;
    const z = sr.zones[zi];
    const el = z.elements.filter((e) => e.levelId === l.id);
    const hose = el.filter((e) => e.kind !== 'floor-valve');
    const fvs = el.filter((e) => e.kind === 'floor-valve');
    const prv: string[] = [];
    for (const e of el) if (e.prv) prv.push(`${e.kind === 'floor-valve' ? 'FV' : e.tag} ${e.prv.setPsi}`);
    rows.push([
      l.name,
      l.elevationM.toFixed(2),
      z.name,
      hose.length ? psi(Math.max(...hose.map((e) => e.staticPsi))) : '-',
      fvs.length ? fvs.map((e) => `${psi(e.staticPsi)} / ${psi(sr.floorValves.find((f) => f.levelId === l.id && f.systemName === e.tag)?.demandPsi ?? 0)}`).join(', ') : '-',
      prv.length ? prv.join(', ') : '-'
    ]);
  }
  const cols = [30, 14, 22, 26, 36, 22].map((w) => w * (tth / 2.3));
  const yTop = 574;
  const tbl = drawTable(c, TABLE_X, yTop, cols.map((w) => Math.max(w, 12)), rows, { title: 'PRESSURES PER LEVEL', th: tth });

  const yNotes = yTop - tbl.h - 6;
  const notes = [
    `STATIC PRESSURES ARE AT PUMP CHURN (${psi(sr.zones[0].pump.churnPressurePsi)} PSI FOR ${sr.zones[0].pump.tag}) PLUS MAXIMUM STATIC SUCTION (${psi(sr.suction.maxStaticPsi)} PSI), LESS THE ELEVATION HEAD ABOVE THE PUMP CENTRE LINE (0.433 PSI/FT).`,
    'PRESSURE-REGULATING VALVES ARE USED ONLY WHERE NO SINGLE ZONE OR SERIES PRESSURE ZONE KEEPS EVERY ELEMENT AT OR BELOW 175 PSI STATIC (NFPA 14 SEC. 7.2.3; NFPA 13 SEC. 16.11).',
    'ZONES ABOVE THE FIRST ARE SUPPLIED BY DASHED EXPRESS RISERS FROM THE PUMP ROOM; BOOSTER PUMPS BP-2 ... ARE IN SERIES WITH FP-1 (NFPA 14 SEC. 7.9; NFPA 20).',
    'EACH FLOOR CONTROL VALVE ASSEMBLY (FCVA) HAS A SUPERVISED VALVE, WATERFLOW SWITCH AND TEST & DRAIN TO THE DRAIN RISER (NFPA 13 SEC. 16.9, 16.10). A FLOOR PRV NEEDS A 1/2" RELIEF VALVE SET AT 175 PSI AND GAUGES (NFPA 13 SEC. 16.11).',
    `DRAIN RISER ${fractionTag(sr.drainRiser.sizeIn)} (3" WHERE OUTLET PRVs ARE FITTED, NFPA 14 SEC. 7.11) DISCHARGES TO THE ${sr.mainDrainIn}" MAIN DRAIN AT THE BASE.`
  ];
  const nw = FRAME.x1 - TABLE_X - 4;
  if (yNotes - notesHeight(TABLE_X, nw, notes, 2.0) > 76) drawNotes(c, TABLE_X, yNotes, nw, 'GENERAL NOTES', notes, 2.0);
}
