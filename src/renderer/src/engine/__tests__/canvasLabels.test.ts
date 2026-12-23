/** Canvas labels never cover each other or a symbol, at any zoom. */
import { placeLabels, rectsOverlap } from '../../canvas/labelLayout';
import { zoneLabels } from '../../canvas/zoneLabels';
import { designAirDistributionForZone } from '../zoneAirDistribution';
import type { AnnotationVisibility, ProjectMetadata, Zone } from '../../store/projectStore';

function assert(c: boolean, m: string): void {
  if (!c) throw new Error(`Assertion failed: ${m}`);
}
const project: ProjectMetadata = { name: '', location: '', scale: 10, units: 'imperial', outdoorDb: 95, indoorDb: 75, equipmentScale: 1.5 };
const show = new Proxy({}, { get: () => true }) as AnnotationVisibility;
const room: Zone = { id: 'z1', name: 'Hall', points: [0, 0, 500, 0, 500, 300, 0, 300], spaceTypeId: 'conference', ceilingHeight: 10, occupants: 60, systemType: 'concealed', diffusers: [], ducts: [] };
const z1 = { ...room, ...designAirDistributionForZone(room, project).payload } as Zone;
const z2 = { ...z1, id: 'z2', name: 'Hall 2' };

const counts: number[] = [];
for (const zoom of [0.3, 0.6, 1, 2, 4]) {
  const { labels, obstacles } = zoneLabels([z1], project, zoom, show, 'z1');
  const placed = placeLabels(labels, obstacles);
  placed.forEach((a, i) => {
    assert(!placed.slice(i + 1).some((b) => rectsOverlap(a, b)), `zoom ${zoom}: ${a.request.id} overlaps a label`);
    assert(!obstacles.some((o) => rectsOverlap(a, o)), `zoom ${zoom}: ${a.request.id} covers a symbol`);
  });
  assert(placed.some((p) => p.request.id === 'zone-z1'), `zoom ${zoom}: room name shown`);
  if (zoom === 4) for (const d of z1.diffusers) if (d.type === 'supply') assert(placed.some((p) => p.request.id === `dif-${z1.id}-${d.id}`), `zoomed in: ${d.id} is labelled`);
  counts.push(placed.length / labels.length);
}
// two zones on the same spot still do not collide
const both = zoneLabels([z1, z2], project, 1, show, 'z1');
const p2 = placeLabels(both.labels, both.obstacles);
assert(p2.every((a, i) => !p2.slice(i + 1).some((b) => rectsOverlap(a, b))), 'zones do not collide');
console.log('✓ canvas labels', counts.map((c) => c.toFixed(2)).join(' '));
