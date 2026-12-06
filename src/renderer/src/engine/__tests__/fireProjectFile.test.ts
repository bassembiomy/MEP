/**
 * Acceptance tests — .mepfire project file: save/open round-trip and rejection of bad files.
 * Run: npx tsx <file>
 */
import {
  serializeFireProject,
  parseFireProjectFile,
  FIRE_PROJECT_FILE_EXTENSION
} from '../fireProtection/project/projectFile';
import { setFloorFinished, resolveLevel } from '../fireProtection/project/fireProjectModel';
import { assert, assertThrows, buildFixture } from './fireProjectFixture';

assert(FIRE_PROJECT_FILE_EXTENSION === 'mepfire', 'extension');

// 1. Round trip
{
  const { project, ids } = buildFixture();
  const p = setFloorFinished(project, ids.l1, true);
  const text = serializeFireProject(p);
  assert(typeof text === 'string' && text.includes('"schemaVersion": 1'), 'pretty JSON with schemaVersion');
  const back = parseFireProjectFile(text);
  assert(JSON.stringify(back) === JSON.stringify(p), 'round trip is exact');
  assert(resolveLevel(back, ids.l3).status === 'finished' && resolveLevel(back, ids.l3).rooms.length === 2, 'typical + status survive');
  assert(back.levels.find((l) => l.id === ids.b1)!.drawing!.entities.length === 2, 'drawing entities stored inline');
  console.log('✓ round trip');
}

// 2. Rejections
{
  assertThrows(() => parseFireProjectFile('not json at all'), /not a fire project file/i, 'non-JSON');
  assertThrows(() => parseFireProjectFile('{}'), /not a fire project file/i, 'missing schemaVersion');
  assertThrows(() => parseFireProjectFile('[1,2]'), /not a fire project file/i, 'array');
  assertThrows(() => parseFireProjectFile('{"schemaVersion":2,"levels":[]}'), /newer/i, 'newer schema');
  assertThrows(() => parseFireProjectFile('{"schemaVersion":1,"info":{}}'), /levels/i, 'missing levels');
  console.log('✓ rejections');
}

console.log('\nAll fire project file tests passed.');
