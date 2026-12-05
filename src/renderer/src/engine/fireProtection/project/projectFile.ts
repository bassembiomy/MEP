import type { FireProject } from './fireProjectTypes';
import { FireProjectError } from './fireProjectModel';

export const FIRE_PROJECT_FILE_EXTENSION = 'mepfire';

export function serializeFireProject(p: FireProject): string {
  return JSON.stringify(p, null, 2);
}

export function parseFireProjectFile(text: string): FireProject {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new FireProjectError('Not a fire project file (the content is not valid JSON)');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new FireProjectError('Not a fire project file (expected a JSON object)');
  }
  const o = data as Record<string, unknown>;
  if (typeof o.schemaVersion !== 'number') {
    throw new FireProjectError('Not a fire project file (schemaVersion is missing)');
  }
  if (o.schemaVersion > 1) {
    throw new FireProjectError('This project file was saved by a newer version of the app. Update the app to open it.');
  }
  if (!Array.isArray(o.levels)) {
    throw new FireProjectError('Project file is damaged: levels are missing');
  }
  return data as FireProject;
}
