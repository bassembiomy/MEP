/** FP-203 — sprinkler schedule: every sprinklered room with its heads, spacing and area against the NFPA 13 limits, and the head count by type. */
import type { SprinklerRoomRow } from './sheetSprinklerPlan';
import { type SheetCtx, type Tbl, autoCols, drawNotes, packTables, sheetTitle } from './sheetKit';

export interface ScheduleLevel {
  levelName: string;
  /** Number of floors with this layout. */
  floors: number;
  rows: SprinklerRoomRow[];
}

const f2 = (n: number): string => n.toFixed(2);
const TEMP = { ordinary: '68 °C / 155 °F', intermediate: '93 °C / 200 °F' } as const;
const ROWS = 32;

export function drawSprinklerScheduleSheet(first: SheetCtx, levels: ScheduleLevel[], next: () => SheetCtx): void {
  const th = 2.5;
  const head = ['LEVEL', 'ROOM', 'HAZARD', 'SYSTEM', 'HEADS', 'S x L, m', 'MAX. S, m', 'AREA, m2', 'MAX. AREA, m2', 'NFPA 13'];
  const body = levels.flatMap((l) =>
    l.rows.map((r) => [l.levelName.toUpperCase(), r.name.toUpperCase(), r.hazard.toUpperCase(), r.system.toUpperCase(), String(r.heads), `${f2(r.s)} x ${f2(r.l)}`, f2(r.maxSpacing), f2(r.area), f2(r.maxArea), r.ok ? 'OK' : 'CHECK'])
  );
  const cols = autoCols([head, ...body], th);
  const tables: Tbl[] = [];
  for (let i = 0; i < body.length; i += ROWS) {
    tables.push({ title: i === 0 ? 'SPRINKLERS BY ROOM' : 'SPRINKLERS BY ROOM (CONTINUED)', cols, rows: [head, ...body.slice(i, i + ROWS)], th });
  }
  const types = new Map<string, number>();
  for (const l of levels) {
    for (const r of l.rows) {
      const key = [r.orientation.toUpperCase(), `K${r.k}`, TEMP[r.temp]].join('|');
      types.set(key, (types.get(key) ?? 0) + r.heads * l.floors);
    }
  }
  const total = [...types.values()].reduce((a, b) => a + b, 0);
  const count = [['TYPE', 'K-FACTOR', 'TEMPERATURE', 'QTY'], ...[...types].map(([k, n]) => [...k.split('|'), String(n)]), ['TOTAL', '', '', String(total)]];
  tables.push({ title: 'SPRINKLER COUNT, WHOLE BUILDING', cols: autoCols(count, th), rows: count, th });

  sheetTitle(first, 32, 572, 'SPRINKLER SCHEDULE', 'NTS');
  const notes = [
    'S and L are the largest distances between sprinklers along and across the lines, or twice the distance to the wall where that is larger (NFPA 13-2019 §9.5.2.1).',
    'Area is the largest floor area nearest to one sprinkler. The limits are those of the room hazard, or lower ones set in the project.',
    'The count includes every typical floor. Add the spare sprinklers of NFPA 13-2019 §16.2.7: at least 6 up to 300 sprinklers, 12 up to 1000, 24 above that, with a wrench for each type.',
    'Confirm the model, listing and finish with the manufacturer before ordering.'
  ];
  let { page, y } = packTables(first, tables, next, 556);
  if (y - 40 < 20) {
    page = next();
    y = 574;
  }
  drawNotes(page, 28, y, 400, 'NOTES', notes, 2.5);
}
