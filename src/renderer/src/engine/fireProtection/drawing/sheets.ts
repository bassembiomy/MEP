/**
 * Fire pump room & tank drawing set (FP-101 … FP-105, plus FP-106 / FP-107 when a standpipe design exists) — A1 sheets laid out left to right.
 */
import type { FireDesignResult } from '../fpTypes';
import { DrawingBuilder } from './drawingBuilder';
import type { Drawing, SheetInfo } from './drawingTypes';
import { titleBlock } from './symbols';
import type { Ctx } from './sheetKit';
import { drawPlanSheet, pickPlanScale } from './sheetPlan';
import { drawSectionSheet, pickSectionScale } from './sheetSection';
import { drawTankSheet, pickTankScale } from './sheetTank';
import { drawSchematicSheet, schematicExtraWidth } from './sheetSchematic';
import { drawScheduleSheet } from './sheetSchedules';
import { drawPumpRoomDetailsSheet } from './sheetPumpRoomDetails';
import { drawStandpipeDetailSheet } from './sheetStandpipeDetail';
import { drawStandpipeRiserSheet, pickStandpipeScale } from './sheetStandpipe';
import { drawAgentScheduleSheet } from './sheetAgentSchedule';
import { drawAgentPlansSheet } from './sheetAgentPlans';
import type { AgentRoomDesign } from '../agent/agentTypes';
import { drawSprinklerPlanSheet, pickSprinklerPlanScale, type SprinklerPlanData } from './sheetSprinklerPlan';
import { drawSprinklerScheduleSheet } from './sheetSprinklerSchedule';
import { drawSystemRiserSheet, type SystemRiserSheetData } from './sheetSystemRiser';
import { drawValveDetailsSheet } from './sheetValveDetails';
import { drawLegendSheet } from './sheetLegend';
import { drawExtinguisherDetailSheet, drawExtinguisherLayoutSheet, extinguisherSheetNumber, planExtinguisherLayout } from './sheetExtinguishers';

const GAP = 5000;

/** Optional project-derived sheets (sub-project 3): one sprinkler plan per owner level with fresh floor piping, FP-111 …. */
export interface DrawingExtras {
  sprinklerPlans?: SprinklerPlanData[];
  /** Sub-project 4: the fresh system riser (FP-201; sub-project 7: the zone control valve details FP-202). */
  systemRiser?: SystemRiserSheetData | null;
  /** FM-200 / CO2 room designs (sub-project 5): FP-301 gaseous suppression schedule. */
  agentSchedule?: AgentRoomDesign[];
}

/** Generate the complete drawing set for a fire pump room and tank design, with the project-derived sheets in `extras`. */
export function generateFireDrawings(result: FireDesignResult, extras?: DrawingExtras, date = new Date().toISOString().slice(0, 10)): Drawing {
  const b = new DrawingBuilder(`Fire Pump Room & Tank - ${result.input.projectName}`);
  const sheets: SheetInfo[] = [];
  let ox = 0;
  const add = (number: string, title: string, scale: number, extraWidth = 0): SheetInfo => {
    const sh: SheetInfo = { number, title, scale, paper: 'A1', paperWidthMm: 841 + extraWidth, paperHeightMm: 594, originX: ox, originY: 0 };
    ox += (841 + extraWidth) * scale + GAP;
    sheets.push(sh);
    return sh;
  };
  const standards = 'NFPA 20 / NFPA 22 / NFPA 13 / NFPA 14 / NFPA 24 / NFPA 25 / NFPA 70 ART. 695 / IBC 913 / IPC / UPC';
  const frame = (sh: SheetInfo, scaleText: string, stds: string = standards): Ctx => {
    titleBlock(b, sh, {
      project: result.input.projectName,
      projectNumber: result.input.projectNumber,
      drawingTitle: sh.title,
      sheetNumber: sh.number,
      scaleText,
      date,
      drawnBy: result.input.designer,
      checkedBy: '',
      standards: stds
    });
    return { b, sheet: sh, r: result };
  };

  const planScale = pickPlanScale({ r: result });
  const s1 = add('FP-101', 'FIRE PUMP ROOM - PLAN', planScale);
  drawPlanSheet(frame(s1, `1:${planScale}`));
  const secScale = pickSectionScale({ r: result });
  const s2 = add('FP-102', 'SECTION A-A - SUCTION TRAIN AND SUMP', secScale);
  drawSectionSheet(frame(s2, `1:${secScale}`));
  const tankScale = pickTankScale({ r: result });
  const s3 = add('FP-103', 'FIRE WATER TANK - PLAN, SECTION B-B & SUMP DETAIL', tankScale);
  drawTankSheet(frame(s3, `1:${tankScale}`));
  const s4 = add('FP-104', 'FIRE PUMP SCHEMATIC', 10, schematicExtraWidth(result.boosters.length));
  drawSchematicSheet(frame(s4, 'NTS'));
  const s5 = add('FP-105', 'SCHEDULES & HYDRAULIC CALCULATIONS', 10);
  let schedulePages = 1;
  drawScheduleSheet(frame(s5, 'NTS'), () => {
    schedulePages++;
    return frame(add(`FP-105${String.fromCharCode(63 + schedulePages)}`, `SCHEDULES & HYDRAULIC CALCULATIONS (${schedulePages})`, 10), 'NTS');
  });
  if (result.standpipe) {
    const spScale = pickStandpipeScale({ r: result });
    const s6 = add('FP-106', 'STANDPIPE RISER DIAGRAM - ELEVATION', spScale);
    drawStandpipeRiserSheet(frame(s6, `1:${spScale}`));
    const s7 = add('FP-107', 'STANDPIPE FLOOR CONNECTION - DETAILS & SCHEDULE', 20);
    drawStandpipeDetailSheet(frame(s7, '1:20 (DETAILS)'));
  }
  if (result.extinguishers) {
    const feStandards = 'NFPA 10-2022 / IFC 906 / IBC 1003.3.3';
    const lay = planExtinguisherLayout(result);
    lay.pages.forEach((_, i) => {
      const sh = add(extinguisherSheetNumber(i), 'FIRE EXTINGUISHER LAYOUT - SCHEMATIC FLOOR PLANS', lay.scale);
      drawExtinguisherLayoutSheet(frame(sh, `1:${lay.scale}`, feStandards), lay, i);
    });
    const s9 = add('FP-109', 'EXTINGUISHER DETAILS, SCHEDULE & SPECIFICATIONS', 20);
    drawExtinguisherDetailSheet(frame(s9, '1:20 (DETAILS)', feStandards));
  }
  if (extras?.systemRiser) {
    const sr = add('FP-201', 'FIRE PROTECTION SYSTEM RISER DIAGRAM', 10);
    drawSystemRiserSheet(frame(sr, 'NTS', 'NFPA 14-2019 / NFPA 13-2019 / NFPA 20-2019 / IBC 913'), extras.systemRiser);
    const vd = add('FP-202', 'ZONE CONTROL VALVE ASSEMBLY & FDC - TYPICAL DETAILS', 10);
    drawValveDetailsSheet(frame(vd, 'NTS', 'NFPA 13-2019 / NFPA 14-2019 / NFPA 72 / IFC 912'), extras.systemRiser);
  }
  const s10 = add('FP-110', 'PUMP ROOM DETAILS', 20);
  drawPumpRoomDetailsSheet(frame(s10, '1:10 / 1:20 (DETAILS)'));
  if ((extras?.agentSchedule ?? []).length > 0) {
    const sh = add('FP-301', 'GASEOUS SUPPRESSION SCHEDULE', 10);
    drawAgentScheduleSheet(frame(sh, 'NTS', 'NFPA 2001-2018 / NFPA 12-2018'), extras!.agentSchedule!);
    const sh2 = add('FP-302', 'GASEOUS SUPPRESSION PLANS', 10);
    drawAgentPlansSheet(frame(sh2, 'NTS', 'NFPA 2001-2018 / NFPA 12-2018'), extras!.agentSchedule!);
  }
  (extras?.sprinklerPlans ?? []).forEach((plan, i) => {
    const spScale = pickSprinklerPlanScale(plan);
    const sh = add(`FP-${111 + i}`, `SPRINKLER PLAN — ${plan.levelName.toUpperCase()}`, spScale);
    drawSprinklerPlanSheet(frame(sh, `1:${spScale}`, 'NFPA 13-2019 / NFPA 25 / IBC 714'), plan, extras?.systemRiser ? 'FP-202' : undefined);
  });
  const scheduled = (extras?.sprinklerPlans ?? []).filter((q) => q.schedule.length > 0);
  if (scheduled.length > 0) {
    let n = 0;
    const open = (): Ctx => frame(add(`FP-203${n ? String.fromCharCode(64 + n) : ''}`, `SPRINKLER SCHEDULE${n++ ? ` (${n})` : ''}`, 10), 'NTS', 'NFPA 13-2019');
    drawSprinklerScheduleSheet(open(), scheduled.map((q) => ({ levelName: q.typicalFor.length ? `${q.levelName} + ${q.typicalFor.length} typical` : q.levelName, floors: 1 + q.typicalFor.length, rows: q.schedule })), open);
  }
  // FP-001 legend: first sheet of the set, built last so that it lists every block the other sheets use. Its frame is
  // laid out to the left of the first sheet (model space) so that no sheet frames collide.
  const leg: SheetInfo = { number: 'FP-001', title: 'LEGEND, SYMBOLS, ABBREVIATIONS & GENERAL NOTES', scale: 10, paper: 'A1', paperWidthMm: 841, paperHeightMm: 594, originX: -(841 * 10 + GAP), originY: 0 };
  const usedBlocks = [...new Set(b.entities.filter((e) => e.kind === 'insert').map((e) => (e as { block: string }).block))];
  const usedLayers = [...new Set(b.entities.map((e) => e.layer))];
  drawLegendSheet(frame(leg, 'NTS', 'NFPA 170-2021 / NFPA 13-2019 / NFPA 14-2019 / NFPA 20-2019'), usedBlocks, usedLayers);
  sheets.unshift(leg);
  return b.build(sheets);
}
