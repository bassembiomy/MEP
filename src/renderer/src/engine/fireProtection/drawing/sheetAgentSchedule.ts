/**
 * FP-109 — Gaseous suppression schedule (sub-project 5): one row per FM-200 (NFPA 2001-2018) or CO2 (NFPA 12-2018)
 * room design, then the notes and the listed-flow-calculation note.
 */
import type { AgentRoomDesign } from '../agent/agentTypes';
import { type Ctx, autoCols, drawNotes, drawTable, measureTable, sheetTitle, wrapText } from './sheetKit';

/** Worst status of a design's checks, ignoring the always-present listed-flow-calculation reminder. */
function designStatus(d: AgentRoomDesign): string {
  const cs = d.checks.filter((c) => c.id !== 'agent-flow-calc');
  if (cs.some((c) => c.status === 'fail')) return 'FAIL';
  if (cs.some((c) => c.status === 'warn')) return 'WARN';
  return 'PASS';
}

export const AGENT_SCHEDULE_NOTES: string[] = [
  "Final pipe sizes, nozzle orifices and discharge time must be verified with the manufacturer's listed flow calculation. Pipe sizes shown are estimates from a sizing table.",
  'FM-200 (HFC-227ea) systems are designed to NFPA 2001-2018: design concentration §5.4.2, flooding quantity §5.5.1 with the altitude correction of §5.5.3.3, 95 % discharge within 10 s (§5.7.1.2), 10-minute hold time and enclosure integrity test per §5.6 and Annex C.',
  'FM-200 maximum concentration is checked against NOAEL 9.0 % (unrestricted) and LOAEL 10.5 % (egress within 5 minutes) per NFPA 2001-2018 §1.5.1.2.',
  'CO2 systems are designed to NFPA 12-2018: surface fires per Table 5.3.3(b), deep-seated fires per Table 5.4.2.1, altitude correction §5.3.5; discharge within 1 minute (surface) or 30 % in 2 minutes and the design concentration in 7 minutes (deep-seated).',
  'CO2 total flooding is not permitted in normally occupied enclosures (NFPA 12-2018 §4.3). Normally unoccupied enclosures require a lockout valve, a pneumatic pre-discharge time delay of at least 20 s, pre-discharge alarms, an odorizer and warning signs.',
  'Openings must be closed or compensated before discharge (NFPA 12-2018 §5.3.5.1); HVAC is shut down and dampers close on release. Add separate nozzles for voids > 0.3 m (raised floor, ceiling void).',
  'A connected CO2 reserve is shown where required by the Authority Having Jurisdiction (NFPA 12-2018 §4.6).'
];

export function drawAgentScheduleSheet(c: Ctx, designs: AgentRoomDesign[]): void {
  const th = 2.5;
  sheetTitle(c, 32, 572, 'GASEOUS SUPPRESSION SCHEDULE', 'NOT TO SCALE');
  const rows: string[][] = [['LEVEL', 'ROOM', 'AGENT', 'VOLUME m3', 'CONC. %', 'QUANTITY kg', 'CYLINDERS', 'NOZZLES', 'DISCHARGE', 'STATUS']];
  for (const d of designs) {
    rows.push([
      d.levelName.toUpperCase(),
      d.roomName.toUpperCase(),
      d.agent === 'fm200' ? 'FM-200' : 'CO2',
      d.volumeM3.toFixed(1),
      d.designConcentrationPct.toFixed(2),
      d.agentMassKg.toFixed(1),
      d.agent === 'fm200' ? `${d.cylinders.count} X ${d.cylinders.sizeL} L` : `${d.cylinders.count} X ${d.cylinders.fillKgEach} kg`,
      String(d.nozzles.length),
      `${d.dischargeTimeS} s`,
      designStatus(d)
    ]);
  }
  const cols = autoCols(rows, th);
  const topY = 556;
  const m = measureTable(cols, rows, { title: 'GASEOUS SUPPRESSION SCHEDULE (FM-200 / CO2)', th });
  drawTable(c, 28, topY, cols, rows, { title: 'GASEOUS SUPPRESSION SCHEDULE (FM-200 / CO2)', th, alignRight: rows[0].map((_, i) => i === 3 || i === 4 || i === 5 || i === 7) });
  // failing / warning checks below the table
  const issues: string[] = [];
  for (const d of designs) {
    for (const k of d.checks) {
      if (k.id === 'agent-flow-calc' || k.status === 'pass') continue;
      issues.push(`${d.levelName} / ${d.roomName} — ${k.status.toUpperCase()}: ${k.title}. ${k.detail}`);
    }
  }
  const notes = [...AGENT_SCHEDULE_NOTES, ...issues.map((s) => wrapText(s, 400).join(' '))];
  drawNotes(c, 28, topY - m.h - 8, 790, 'NOTES', notes, 2.4);
}
