/**
 * Acceptance tests — sub-project 3: NFPA 13-2019 §28.5 pipe schedule starting sizes.
 * Run: npx tsx <file>
 */
import { scheduleSizeIn } from '../fireProtection/floor/pipeSchedule';
import { assert } from './fireProjectFixture';

const lightTable: [number, number][] = [[1, 1], [2, 1], [3, 1.25], [5, 1.5], [6, 2], [10, 2], [11, 2.5], [30, 2.5], [31, 3], [60, 3], [61, 3.5], [100, 3.5], [101, 4], [500, 4]];
for (const [n, size] of lightTable) assert(scheduleSizeIn(n, 'light') === size, `light ${n} heads → ${size}", got ${scheduleSizeIn(n, 'light')}`);
console.log('✓ light hazard (Table 28.5.2.2.1)');

const ordTable: [number, number][] = [[2, 1], [3, 1.25], [5, 1.5], [10, 2], [11, 2.5], [20, 2.5], [21, 3], [40, 3], [41, 3.5], [65, 3.5], [66, 4], [100, 4], [101, 5], [160, 5], [161, 6], [275, 6], [276, 8]];
for (const hz of ['ordinary-1', 'ordinary-2', 'extra-1', 'extra-2'] as const) {
  for (const [n, size] of ordTable) assert(scheduleSizeIn(n, hz) === size, `${hz} ${n} heads → ${size}", got ${scheduleSizeIn(n, hz)}`);
}
console.log('✓ ordinary table (Table 28.5.3.4), extra hazard starts from it');

assert(scheduleSizeIn(0, 'light') === 1, '0 heads (dead end) → minimum 1"');
console.log('\nAll pipe schedule tests passed.');
