/** The renderer runs in a window without Node: nothing of Node may be used there, and every tab's engine must work without it. */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '../..');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? (f.name === '__tests__' ? [] : files(join(dir, f.name))) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []));
const wrong = files(root).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((line, i) =>
  /(^|[^.\w'"])(process\.|Buffer\.|__dirname|__filename|global\.|setImmediate\(|require\()/.test(line.replace(/\/\/.*$|^\s*\/?\*.*$/, '').replace(/'[^']*'|"[^"]*"/g, "''")) || /from '(node:|fs|path|os|crypto|child_process)('|\/)/.test(line) ? [`${f.slice(root.length + 1)}:${i + 1}`] : []));
if (wrong.length) throw new Error(`Assertion failed: Node only names in the window code: ${wrong.join(', ')}`);
console.log('window code: no Node names');
