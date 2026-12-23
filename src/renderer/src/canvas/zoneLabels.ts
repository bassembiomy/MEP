/** Labels of the HVAC canvas: what is written, and where it may go. */
import type { AnnotationVisibility, ProjectMetadata, Zone } from '../store/projectStore';
import { calculateZoneLoad } from '../engine/loadCalc';
import { getPolygonCentroid } from '../engine/geometry';
import { flowForDisplay, flowUnit, pixelsPerFoot } from '../engine/units';
import { labelSize, type LabelRequest, type Rect } from './labelLayout';

const FONT_PX = 11;

/** Symbol unit in drawing pixels: a 24-unit diffuser symbol is a 2 ft (600 mm) face, times the user's symbol size. */
export function symbolScale(project: ProjectMetadata, stageScale: number): number {
  return Math.max((pixelsPerFoot(project) / 12) * (project.equipmentScale || 1.5), 0.4 / stageScale);
}

const SYSTEM: Record<string, string> = {
  cassette: 'Cassette split', 'high-wall': 'High wall split', packaged: 'Packaged unit', ahu: 'Air handling unit', fcu: 'Ducted fan coil', vrf: 'VRF', concealed: 'Concealed split'
};

export const unitsOf = (z: Zone): { x: number; y: number }[] => (z.unitPositions?.length ? z.unitPositions : z.unitPos ? [z.unitPos] : []);
export const unitTag = (z: Zone, i: number): string => `${z.systemType === 'packaged' ? 'RTU' : z.systemType === 'ahu' ? 'AHU' : 'FCU'}-${String(i + 1).padStart(2, '0')}`;

export function zoneLabels(zones: readonly Zone[], project: ProjectMetadata, stageScale: number, show: AnnotationVisibility, selectedZoneId: string | null): { labels: LabelRequest[]; obstacles: Rect[] } {
  const labels: LabelRequest[] = [];
  const obstacles: Rect[] = [];
  const fs = FONT_PX / stageScale;
  const k = symbolScale(project, stageScale);
  const flow = (cfm: number): string => `${flowForDisplay(cfm, project.units).toLocaleString()} ${flowUnit(project.units)}`;
  const px = pixelsPerFoot(project);

  for (const z of zones) {
    const load = calculateZoneLoad(z, project);
    const selected = z.id === selectedZoneId;
    const xs = z.points.filter((_, i) => i % 2 === 0);
    const ys = z.points.filter((_, i) => i % 2 === 1);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const supply = z.diffusers.filter((d) => d.type !== 'return');
    const units = unitsOf(z);

    for (const u of units) obstacles.push({ x: u.x - 32 * k, y: u.y - 18 * k, w: 64 * k, h: 36 * k });
    for (const d of z.diffusers) obstacles.push({ x: d.x - 14 * k, y: d.y - 14 * k, w: 28 * k, h: 28 * k });

    if (show.zoneLabels) {
      const c = getPolygonCentroid(z.points);
      const lines = [z.name, `${load.supplyCfm.toLocaleString()} ${flowUnit(project.units)}`];
      const step = labelSize(lines, fs * 1.15).h;
      labels.push({
        id: `zone-${z.id}`, lines, color: selected ? '#93c5fd' : '#e5e5e5', fontSize: fs * 1.15, priority: selected ? 0 : 1,
        anchors: [0, 1, -1, 2, -2, 3, -3].map((n) => ({ x: c.x, y: c.y + n * step })).concat([{ x: c.x, y: box.y0 - step }])
      });
    }
    if (show.indoorUnits) units.forEach((u, i) => {
      const up = 18 * k + fs;
      labels.push({ id: `unit-${z.id}-${i}`, lines: [unitTag(z, i)], color: '#fecaca', fontSize: fs, priority: 2, anchors: [{ x: u.x, y: u.y - up }, { x: u.x, y: u.y + up }, { x: u.x - 32 * k - 3 * fs, y: u.y }, { x: u.x + 32 * k + 3 * fs, y: u.y }] });
    });
    if (show.leaderCallout && selected && units.length > 0) {
      const lines = [
        `${z.catalogQty || units.length} x ${SYSTEM[z.systemType ?? 'concealed'] ?? 'Unit'}${z.catalogModel ? ` ${z.catalogModel}` : ''}`,
        `Load ${load.totalLoad.toLocaleString()} ${project.units === 'metric' ? 'W' : 'Btu/h'}`,
        `Supply ${flow(supply.reduce((s, d) => s + d.cfm, 0) || z.ducts.find((d) => d.type === 'trunk')?.cfm || 0)}`,
        `Outdoor air ${load.oaCfm.toLocaleString()} ${flowUnit(project.units)}`
      ].filter((l) => l !== `Supply ${flow(0)}`);
      const { w, h } = labelSize(lines, fs);
      const gap = 2 * fs;
      labels.push({
        id: `callout-${z.id}`, lines, color: '#fde047', fontSize: fs, priority: 3, leaderTo: units[0],
        anchors: [{ x: box.x1 - w / 2, y: box.y0 - h / 2 - gap }, { x: box.x0 + w / 2, y: box.y0 - h / 2 - gap }, { x: box.x1 + w / 2 + gap, y: box.y0 + h / 2 }, { x: box.x0 - w / 2 - gap, y: box.y0 + h / 2 }]
      });
    }
    for (const d of z.diffusers) {
      const ret = d.type === 'return';
      const lines: string[] = [];
      if (show.diffuserTags && d.size) lines.push(`${ret ? 'RG' : 'CD'} ${d.size}`);
      if (show.diffuserCfm) lines.push(flow(d.cfm));
      if (!lines.length) continue;
      const { w, h } = labelSize(lines, fs);
      const r = 14 * k;
      labels.push({
        id: `dif-${d.id}`, lines, color: ret ? '#e9d5ff' : '#a7f3d0', fontSize: fs, priority: 4,
        anchors: [{ x: d.x, y: d.y + r + h / 2 }, { x: d.x + r + w / 2, y: d.y }, { x: d.x - r - w / 2, y: d.y }, { x: d.x, y: d.y - r - h / 2 }]
      });
    }
    for (const d of z.ducts) {
      const text = [show.ductSizeBadges ? d.sizeLabel : '', show.ductCfm ? flow(d.cfm) : ''].filter(Boolean).join('  ');
      if (!text) continue;
      const [x1, y1, x2, y2] = d.points;
      const len = Math.hypot(x2 - x1, y2 - y1);
      const { w, h } = labelSize([text], fs);
      if (len < h) continue;
      const off = (d.widthIn / 24) * px + h / 2;
      const horizontal = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
      const side = horizontal ? { x: 0, y: off } : { x: off + w / 2, y: 0 };
      labels.push({
        id: `duct-${d.id}`, lines: [text], color: d.type === 'return' ? '#cbd5e1' : '#a5f3fc', fontSize: fs, priority: d.type === 'trunk' ? 5 : 6,
        anchors: [0.5, 0.3, 0.7].flatMap((t) => [-1, 1].map((s) => ({ x: x1 + (x2 - x1) * t + s * side.x, y: y1 + (y2 - y1) * t + s * side.y })))
      });
    }
  }
  return { labels, obstacles };
}
