/**
 * Acceptance tests — treeToFireInput(): the project tree feeds the existing NFPA engines.
 * Run: npx tsx <file>
 */
import { treeToFireInput } from '../fireProtection/project/treeToFireInput';
import { createFireProject } from '../fireProtection/project/fireProjectModel';
import { designFireProtectionSystem } from '../fireProtection/fireProtectionEngine';
import { assert, buildFixture } from './fireProjectFixture';

// 1. No levels → the settings are the input, untouched
{
  const p = createFireProject();
  const p2 = { ...p, settings: { ...p.settings, sprinklerK: 8.0 } };
  const input = treeToFireInput(p2);
  assert(JSON.stringify(input) === JSON.stringify(p2.settings), 'empty tree → settings as-is');
  console.log('✓ empty tree');
}

// 2. Reference building
const { project, ids } = buildFixture();
const p = {
  ...project,
  info: { ...project.info, name: 'Fixture Tower' },
  settings: { ...project.settings, sprinklerK: 8.0 },
  building: { ...project.building, sprinklered: true }
};
const input = treeToFireInput(p);

{
  const b = input.building!;
  assert(!!b, 'building present');
  assert(b.floors.map((f) => f.name).join(',') === 'B1,Ground Floor,Level 1,Level 2,Level 3,Roof', 'floors in order, covered levels included');
  assert(b.floors.map((f) => f.id).join(',') === [ids.b1, ids.gf, ids.l1, ids.l2, ids.l3, ids.roof].join(','), 'floor ids = level ids');
  assert(b.floors.map((f) => f.elevationM).join(',') === '-3.5,0,4,7.5,11,14.5', 'elevations');
  assert(b.floors[5].isRoof && b.floors.filter((f) => f.isRoof).length === 1, 'one roof, last');
  assert(Math.abs(b.floors[0].areaM2 - 800) < 1e-6, `B1 area 800 m², got ${b.floors[0].areaM2}`);
  assert(Math.abs(b.floors[1].areaM2 - 700) < 1e-6, `GF area 700 m², got ${b.floors[1].areaM2}`);
  assert(b.floors[3].areaM2 === b.floors[2].areaM2 && Math.abs(b.floors[2].areaM2 - 800) < 1e-6, 'typical levels share area');
  assert(b.floors[0].usage === 'Parking garage' || /park/i.test(b.floors[0].usage), `B1 usage from room type, got ${b.floors[0].usage}`);
  assert(b.floors[3].usage === b.floors[2].usage, 'typical usage');
  assert(b.floors.every((f) => f.sprinklered), 'every level has sprinklered rooms');
  assert(b.floors.every((f) => f.hoseConnection), 'every level has a stair with a standpipe');
  assert(b.pumpRoomFloorElevationM === -3.5, 'pump room defaults to the lowest level');
  assert(b.roofSlopeLessThan4in12 === p.building.roofSlopeLessThan4in12, 'roof slope from building info');
  assert(b.fireDeptAccessElevationM === p.building.fireDeptAccessElevationM, 'FD access from building info');
  console.log('✓ building floors');
}

{
  assert(input.hazard === 'ordinary-2', `most demanding sprinklered hazard = OH2 (storage), got ${input.hazard}`);
  assert(input.sprinklerK === 8.0, 'settings carried over');
  assert(input.projectName === 'Fixture Tower' && input.projectNumber === 'FX-01' && input.designer === 'QA', 'project info');
  assert(input.buildingSprinklered === true, 'buildingSprinklered from building info');
  console.log('✓ hazard & settings');
}

{
  const sd = input.standpipeDesign!;
  assert(!!sd, 'standpipe design present');
  assert(input.standpipeClass === 'I' && input.standpipeCount === 2, `Class I × 2, got ${input.standpipeClass} × ${input.standpipeCount}`);
  assert(sd.systemType === 'automatic-wet' && sd.combinedWithSprinklers, 'wet, combined with sprinklers');
  assert(sd.locations.map((l) => l.tag).join(',') === 'ST-1,ST-2', 'one location per stair tag');
  assert(sd.locations[0].servesRoof && !sd.locations[1].servesRoof, 'ST-1 serves the roof');
  assert(sd.locations[0].horizontalRunToPumpM === 25 && sd.locations[1].horizontalRunToPumpM === 40, 'runs from default standpipe settings by tag');
  console.log('✓ standpipes from stair areas');
}

{
  const zones = input.extinguishers!.zones;
  assert(zones.length === 10, `10 extinguisher zones (B1 1, GF 3, L1–L3 2 each), got ${zones.length}`);
  assert(new Set(zones.map((z) => z.id)).size === 10, 'unique zone ids');
  assert(zones.filter((z) => z.floorId === ids.l2).length === 2, 'covered level gets its own zones');
  assert(!zones.some((z) => z.floorId === ids.roof), 'roof has no extinguisher system');
  const elec = zones.find((z) => z.floorId === ids.gf && /elec/i.test(z.name))!;
  assert(!!elec && elec.classC && !elec.sensitiveElectronics && elec.hazard === 'ordinary', 'electrical zone');
  const server = zones.find((z) => z.floorId === ids.l1 && /server/i.test(z.name))!;
  assert(!!server && server.classC && server.sensitiveElectronics && server.hazard === 'light', 'server zone');
  const office = zones.find((z) => z.floorId === ids.gf && /office/i.test(z.name))!;
  assert(office.lengthM === 30 && office.widthM === 20 && office.hazard === 'light', 'office 30 × 20 m light');
  assert(zones.every((z) => z.classA && z.classB === 'none' && !z.classD && z.fryers === 0 && z.mounting === 'bracket'), 'zone defaults');
  console.log('✓ extinguisher zones');
}

// 3. The engines run on the derived input
{
  const r = designFireProtectionSystem(input);
  const fails = r.checks.filter((c) => c.status === 'fail');
  assert(fails.length === 0, `no failing checks, got: ${fails.map((c) => `${c.id} ${c.title}`).join('; ')}`);
  assert(r.standpipe !== null && r.standpipe.risers.length === 2, 'two standpipe risers designed');
  assert(r.extinguishers !== null && r.extinguishers.zones.length === 10, 'extinguishers designed');
  console.log('✓ engines run on the tree');
}

// 4. No standpipe / extinguisher systems → those parts are off
{
  const bare = {
    ...p,
    levels: p.levels.map((l) => ({ ...l, systems: l.systems.filter((s) => s.kind === 'sprinkler' || s.kind === 'fm200') }))
  };
  const i2 = treeToFireInput(bare);
  assert(i2.standpipeClass === 'none' && i2.standpipeDesign === undefined, 'no standpipe system → standpipeClass none');
  assert(i2.extinguishers === undefined, 'no extinguisher system → no zones');
  assert(i2.building!.floors.every((f) => !f.hoseConnection), 'no hose connections');
  console.log('✓ systems switch engine parts');
}

console.log('\nAll fire tree adapter tests passed.');
