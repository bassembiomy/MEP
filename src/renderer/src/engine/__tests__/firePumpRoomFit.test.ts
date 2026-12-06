/**
 * Acceptance tests — pump room fitted into the user's drawn area (givenPumpRoom).
 * Run: npx tsx <file>
 */
import { designFireProtectionSystem, DEFAULT_FIRE_INPUT } from '../fireProtection/fireProtectionEngine';
import type { FireDesignInput, PumpRoomLayout } from '../fireProtection/fpTypes';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion Failed: ${message}`);
}
const design = (patch: Partial<FireDesignInput>) => designFireProtectionSystem({ ...DEFAULT_FIRE_INPUT, ...patch });
const check = (r: ReturnType<typeof design>, id: string) => r.checks.find((c) => c.id === id);
function inside(room: PumpRoomLayout): string[] {
  const bad: string[] = [];
  for (const e of room.equipment) {
    const r = e.rect;
    if (r.x < -1 || r.y < -1 || r.x + r.w > room.lengthMm + 1 || r.y + r.h > room.widthMm + 1) bad.push(e.tag);
  }
  return bad;
}

// 1. No footprint → today's behaviour, fit not given
const base = designFireProtectionSystem(DEFAULT_FIRE_INPUT);
const Lmin = base.room.lengthMm;
const Wmin = base.room.widthMm;
const Hmin = base.room.clearHeightMm;
{
  const f = base.room.fit;
  assert(!f.given && f.fits, 'no footprint → not given, fits');
  assert(f.minLengthMm === Lmin && f.minWidthMm === Wmin && f.minClearHeightMm === Hmin, 'minimum = computed size');
  assert(f.governing.length === 0, 'nothing governing');
  const rc = check(base, 'room-fit');
  assert(!rc || rc.status === 'pass', 'room-fit absent or pass without a footprint');
  console.log(`✓ no footprint (min ${Lmin} × ${Wmin} × ${Hmin} mm)`);
}

// 2. Exactly the minimum → fits, identical layout
{
  const r = design({ givenPumpRoom: { lengthMm: Lmin, widthMm: Wmin, clearHeightMm: Hmin } });
  assert(r.room.fit.given && r.room.fit.fits, 'minimum room fits');
  assert(r.room.lengthMm === Lmin && r.room.widthMm === Wmin, 'same size');
  assert(JSON.stringify(r.room.equipment) === JSON.stringify(base.room.equipment), 'same equipment placement');
  assert(check(r, 'room-fit')?.status === 'pass', 'room-fit pass');
  console.log('✓ minimum room');
}

// 3. Larger room → uses the drawn size; controllers on the (new) east wall; everything inside
{
  const r = design({ givenPumpRoom: { lengthMm: Lmin + 2000, widthMm: Wmin + 1500, clearHeightMm: Hmin + 500 } });
  const room = r.room;
  assert(room.lengthMm === Lmin + 2000 && room.widthMm === Wmin + 1500 && room.clearHeightMm === Hmin + 500, 'drawn size used');
  assert(room.fit.fits && check(r, 'room-fit')?.status === 'pass', 'fits');
  const ctrls = room.equipment.filter((e) => e.kind === 'controller');
  assert(ctrls.length > 0 && ctrls.every((c) => Math.abs(c.rect.x + c.rect.w - room.lengthMm) < 1), 'controllers flush on the east wall');
  assert(inside(room).length === 0, `equipment inside the room: ${inside(room).join(',')}`);
  assert(room.doors.every((d) => d.x >= 0 && d.x + d.widthMm <= room.lengthMm + 1), 'doors on the room walls');
  const pumps0 = base.room.equipment.filter((e) => e.kind === 'fire-pump').map((e) => e.rect);
  const pumps1 = room.equipment.filter((e) => e.kind === 'fire-pump').map((e) => e.rect);
  assert(JSON.stringify(pumps0) === JSON.stringify(pumps1), 'pumps keep their suction-side position (tank wall)');
  assert(r.checks.filter((c) => c.status === 'fail').length === base.checks.filter((c) => c.status === 'fail').length, 'no new failures');
  console.log('✓ larger room');
}

// 4. Too small → room-fit fails, minimum reported, governing chains named
{
  const r = design({ givenPumpRoom: { lengthMm: 6000, widthMm: 4000, clearHeightMm: 2000 } });
  const f = r.room.fit;
  assert(f.given && !f.fits, 'does not fit');
  assert(f.minLengthMm === Lmin && f.minWidthMm === Wmin && f.minClearHeightMm === Hmin, 'minimum reported');
  const rc = check(r, 'room-fit');
  assert(rc?.status === 'fail', 'room-fit fails');
  assert(/NFPA 20/.test(rc!.reference) && /110\.26/.test(rc!.reference), `reference cites NFPA 20 and NFPA 70 §110.26: ${rc!.reference}`);
  assert(rc!.detail.includes(String(Lmin)) && rc!.detail.includes(String(Wmin)), 'detail gives the minimum size');
  assert(f.governing.length === 3, `length, width and height governing lines, got ${f.governing.length}`);
  assert(/length/i.test(f.governing[0]) && /10\s*D|10 ×|10x/i.test(f.governing[0]) && /110\.26/.test(f.governing[0]), `length chain: ${f.governing[0]}`);
  assert(/width/i.test(f.governing[1]) && /aisle|1\.2 m|1200/i.test(f.governing[1]), `width chain: ${f.governing[1]}`);
  assert(/height/i.test(f.governing[2]), `height chain: ${f.governing[2]}`);
  assert(r.room.lengthMm === Lmin && r.room.widthMm === Wmin, 'layout drawn at the minimum (shown dashed by the UI)');
  console.log('✓ too-small room');
}

// 5. Only one dimension short
{
  const r = design({ givenPumpRoom: { lengthMm: Lmin + 1000, widthMm: Wmin - 100, clearHeightMm: Hmin } });
  assert(!r.room.fit.fits && r.room.fit.governing.length === 1 && /width/i.test(r.room.fit.governing[0]), 'only width governs');
  assert(r.room.lengthMm === Lmin + 1000 && r.room.widthMm === Wmin, 'max(given, min) per axis');
  console.log('✓ one short dimension');
}

console.log('\nAll pump room fit tests passed.');
