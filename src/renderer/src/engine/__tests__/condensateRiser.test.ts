/** Coordination moves the condensate riser when the sloped drain meets other services, but never one placed by the user. */
import { useProjectStore } from '../../store/projectStore';
import type { BimSettings, BimSources } from '../bim/bimLevels';
import { levelsFromProjects } from '../bim/bimLevels';
import { coordinate } from '../bim/resolve';
import { createFireProject } from '../fireProtection/project/fireProjectModel';
import { lacksReturn, unitsWithoutReturn } from '../hvacEdit/returnPath';
import { designPlumbing } from '../plumbing/design';
import { newProject } from '../plumbing/plumbingFile';
import { officeFloor } from './officeFloor';

const assert = (c: boolean, m: string): void => { if (!c) throw new Error(`Assertion failed: ${m}`); };
const st = useProjectStore;
const zones = officeFloor();
st.setState({ zones, levels: [] });
st.getState().designRooms(zones.map((z) => z.id));
const done = st.getState().zones;
const project = st.getState().project;
for (const z of done) assert(!lacksReturn(z, project) && unitsWithoutReturn(z, project) === 0, `${z.name}: return air`);

const plumbing = newProject('residential');
const sources = (riser?: { x: number; y: number }): BimSources => ({
  hvac: { project: { ...project, condensateRiser: riser }, levels: [{ id: 'g', name: 'Ground Floor', elevation: 0, zones: done, dxfEntities: [], dxfBoundingBox: null, dxfLayers: {}, underlay: null }] },
  fire: createFireProject({ name: 'x' }), plumbing: { project: plumbing, design: designPlumbing(plumbing) }
} as unknown as BimSources);
const run = (s: BimSources, low = true): ReturnType<typeof coordinate> => coordinate(s, { levels: levelsFromProjects(s).map((l) => (low ? { ...l, height: 3.2, ceiling: 2.8 } : l)), shift: { hvac: { x: 0, y: 0 }, fire: { x: 0, y: 0 }, plumbing: { x: 0, y: 0 } }, clearance: 0.025, supports: true, review: {}, offsets: {} } as BimSettings);

const roomy = run(sources(), false);
assert(roomy.before === 0 && !roomy.riser, `with a normal ceiling void the drain finds its own way: ${roomy.before}`);
// a shallow void leaves no way for the drain to the first riser
const free = run(sources());
assert(free.before > 0 && free.after === 0 && !!free.riser, `clashes ${free.before} to ${free.after}`);
const again = run(sources(free.riser));
assert(again.before === 0 && again.riser === undefined, 'the found place holds in a new model');
const fixed = run(sources({ x: 480, y: 676 }));
assert(fixed.riser === undefined && fixed.after > 0, 'a riser placed by the user stays');
console.log(`condensate riser: ${free.before} clashes before, ${free.after} after`);
