/**
 * FP-302 — Gaseous suppression plans (sub-project 10): one framed plan per FM-200 (NFPA 2001-2018) or CO2 (NFPA 12-2018)
 * enclosure showing the enclosure polygon, the nozzles and the cylinder bank as library block inserts with attributes,
 * the estimated pipes with their sizes, and the status of the design checks. The listed flow calculation governs.
 */
import type { AgentRoomDesign } from '../agent/agentTypes';
import { sizeTag } from '../floor/floorPipingOverlay';
import { type Ctx, PX, PY, sheetTitle, wrapText } from './sheetKit';

const SCALES = [10, 20, 25, 50, 100, 200, 250, 500, 1000];
const TOP = 546;
const BOTTOM = 78;
const LEFT = 28;
const RIGHT = 825;

function status(d: AgentRoomDesign): { text: string; worst: string } {
  const cs = d.checks.filter((c) => c.id !== 'agent-flow-calc');
  const fails = cs.filter((c) => c.status === 'fail');
  const warns = cs.filter((c) => c.status === 'warn');
  if (fails.length > 0) return { text: `FAIL: ${fails.map((c) => c.title).join('; ')}`, worst: 'FAIL' };
  if (warns.length > 0) return { text: `WARN: ${warns.map((c) => c.title).join('; ')}`, worst: 'WARN' };
  return { text: 'PASS: all design checks met (listed flow calculation still required)', worst: 'PASS' };
}

export function drawAgentPlansSheet(c: Ctx, designs: AgentRoomDesign[]): void {
  const { b } = c;
  sheetTitle(c, 32, 572, 'GASEOUS SUPPRESSION PLANS', 'FM-200 / CO2 ENCLOSURES');
  const n = designs.length;
  const cols = n <= 1 ? 1 : n <= 6 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const gap = 6;
  const cw = (RIGHT - LEFT - gap * (cols - 1)) / cols;
  const ch = (TOP - BOTTOM - gap * (rows - 1)) / rows;
  const P = (xp: number, yp: number): [number, number] => [PX(c, xp), PY(c, yp)];
  designs.forEach((d, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x0 = LEFT + col * (cw + gap);
    const yTop = TOP - row * (ch + gap);
    const y0 = yTop - ch;
    // cell frame
    const f0 = P(x0, y0);
    b.rect('FP-TABL', f0[0], f0[1], cw * c.sheet.scale, ch * c.sheet.scale);
    const title = `${d.levelName.toUpperCase()} / ${d.roomName.toUpperCase()} - ${d.agent === 'fm200' ? 'FM-200 (NFPA 2001-2018)' : 'CO2 (NFPA 12-2018)'}`;
    const tp = P(x0 + 3, yTop - 5);
    b.text('FP-ANNO', tp[0], tp[1], 3, title, { vAlign: 'middle' });
    // plan fit
    const poly = d.polygon;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let k = 0; k + 1 < poly.length; k += 2) {
      minX = Math.min(minX, poly[k]);
      maxX = Math.max(maxX, poly[k]);
      minY = Math.min(minY, poly[k + 1]);
      maxY = Math.max(maxY, poly[k + 1]);
    }
    const wM = Math.max((maxX - minX) * d.metresPerUnit, 0.1);
    const hM = Math.max((maxY - minY) * d.metresPerUnit, 0.1);
    const availW = cw - 24;
    const availH = ch - 30;
    const den = SCALES.find((s) => (wM * 1000) / s <= availW && (hM * 1000) / s <= availH) ?? SCALES[SCALES.length - 1];
    const wP = (wM * 1000) / den;
    const hP = (hM * 1000) / den;
    const ox = x0 + (cw - wP) / 2;
    const oy = y0 + 12 + (availH - hP) / 2;
    const T = (x: number, y: number): [number, number] => P(ox + ((x - minX) * d.metresPerUnit * 1000) / den, oy + ((y - minY) * d.metresPerUnit * 1000) / den);
    // enclosure
    const pts: [number, number][] = [];
    for (let k = 0; k + 1 < poly.length; k += 2) pts.push(T(poly[k], poly[k + 1]));
    if (pts.length >= 3) b.polyline('FP-AGENT', pts, true);
    // pipes with sizes
    for (const s of d.pipes) {
      const a = T(s.x1, s.y1);
      const z = T(s.x2, s.y2);
      if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6) continue;
      b.line('FP-AGENT', a[0], a[1], z[0], z[1]);
      b.text('FP-ANNO', (a[0] + z[0]) / 2, (a[1] + z[1]) / 2, 1.8, sizeTag(s.sizeIn), { align: 'center', vAlign: 'bottom' });
    }
    // nozzles: one symbol per plan position (tiers share the drop)
    const byPos = new Map<string, { x: number; y: number; tiers: number[]; elevs: number[] }>();
    for (const nz of d.nozzles) {
      const key = `${nz.x.toFixed(3)},${nz.y.toFixed(3)}`;
      const g = byPos.get(key) ?? { x: nz.x, y: nz.y, tiers: [], elevs: [] };
      g.tiers.push(nz.tier);
      g.elevs.push(nz.elevM);
      byPos.set(key, g);
    }
    let k = 0;
    for (const g of byPos.values()) {
      k++;
      const p = T(g.x, g.y);
      b.insert('FP-EQ-AGENT-NOZ', p[0], p[1], 0, {
        TAG: `N${k}`,
        SIZE: sizeTag(0.5),
        REMARKS: d.agent === 'fm200' ? 'FM-200 NOZZLE' : 'CO2 NOZZLE',
        TIER: g.tiers.join(','),
        ELEV: g.elevs.map((e) => e.toFixed(2)).join(' / ')
      }, undefined, 'FP-AGENT');
    }
    // cylinder bank
    const cp = T(d.cylinderAt.x, d.cylinderAt.y);
    b.insert('FP-EQ-AGENT-CYL', cp[0], cp[1], 0, {
      TAG: `AC-${d.roomName}`,
      AGENT: d.agent === 'fm200' ? 'FM-200' : 'CO2',
      SIZE: d.agent === 'fm200' ? `${d.cylinders.sizeL} L` : `${d.cylinders.fillKgEach} KG`,
      REMARKS: d.cylinders.label
    }, undefined, 'FP-AGENT');
    // scale + summary + status
    const st = status(d);
    const sp = P(x0 + cw - 3, yTop - 5);
    b.text('FP-ANNO', sp[0], sp[1], 2.5, `SCALE 1:${den}`, { align: 'right', vAlign: 'middle' });
    const sum = `${d.agent === 'fm200' ? 'FM-200' : 'CO2'} ${d.agentMassKg.toFixed(1)} kg, ${d.cylinders.label}, ${d.nozzles.length} nozzles (${byPos.size} per tier position), ${d.designConcentrationPct.toFixed(2)} %`;
    const lines = [...wrapText(sum, Math.floor((cw - 8) / (0.78 * 2.2))), ...wrapText(st.text, Math.floor((cw - 8) / (0.78 * 2.2)))];
    lines.slice(0, 4).forEach((ln, j) => {
      const lp = P(x0 + 3, y0 + 9 - j * 3.2);
      b.text('FP-ANNO', lp[0], lp[1], 2.2, ln, { vAlign: 'middle' });
    });
  });
}
