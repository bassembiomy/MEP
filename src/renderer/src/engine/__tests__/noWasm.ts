/** The stores name the file of the DWG reader for the bundler; in tests it is only a path. Import this first. */
import Module from 'module';

const m = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = m._load;
m._load = (request, ...rest) => (/\.wasm(\?|$)/.test(request) ? { __esModule: true, default: request } : load(request, ...rest));
