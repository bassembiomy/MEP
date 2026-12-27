/** The 3D view turns about the picked point, zooms to the pointer and never gets stuck. */
import * as THREE from 'three';
import { Navigation } from '../../bim/navigation';

const assert = (c: boolean, m: string): void => { if (!c) throw new Error(`Assertion failed: ${m}`); };
const listeners: Record<string, (e: unknown) => void> = {};
const element = { style: {}, clientHeight: 600, focus: () => {}, setPointerCapture: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener: (k: string, f: (e: unknown) => void) => { listeners[k] = f; }, removeEventListener: () => {} } as unknown as HTMLElement;
const camera = new THREE.PerspectiveCamera(35, 800 / 600, 0.05, 500);
const box = new THREE.Box3(new THREE.Vector3(-10, -5, 0), new THREE.Vector3(10, 5, 3));
const nav = new Navigation({ camera, element, changed: () => {}, hit: (ray) => ray.intersectBox(box, new THREE.Vector3()), bounds: () => box.getBoundingSphere(new THREE.Sphere()) });
const onScreen = (p: THREE.Vector3): [number, number] => { camera.updateMatrixWorld(); const q = p.clone().project(camera); return [(q.x + 1) * 400, (1 - q.y) * 300]; };
const start = (): void => { nav.look(Math.atan2(0.75, -0.55), -0.53); nav.goTo(new THREE.Vector3(0, 0, 1.5), 50); };
const event = (o: object): object => ({ button: 0, pointerId: 1, preventDefault: () => {}, ...o });

// the part under the pointer keeps its place in the picture while the view turns
start();
listeners.pointerdown(event({ clientX: 480, clientY: 310 }));
const held = nav.pivot.clone();
assert(box.distanceToPoint(held) < 1e-6, 'the pivot is on the model');
listeners.pointermove(event({ clientX: 620, clientY: 260 }));
const [x, y] = onScreen(held);
assert(Math.hypot(x - 480, y - 310) < 0.5, `pivot moved to ${x},${y}`);
assert(Math.abs(new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).z) < 1e-9, 'the horizon stays level');
listeners.pointerup(event({}));

// the wheel brings the same part nearer, at the pointer
start();
const before = camera.position.clone();
listeners.pointerdown(event({ clientX: 300, clientY: 320 }));
listeners.pointerup(event({}));
const part = nav.pivot.clone();
const d0 = before.distanceTo(part);
for (let i = 0; i < 5; i++) listeners.wheel(event({ deltaY: -100, deltaMode: 0, clientX: 300, clientY: 320 }));
const [wx, wy] = onScreen(part);
assert(camera.position.distanceTo(part) < d0 * 0.5 && Math.hypot(wx - 300, wy - 320) < 1, `wheel: ${camera.position.distanceTo(part)} of ${d0}, at ${wx},${wy}`);
// it never stops in front of a part
for (let i = 0; i < 80; i++) listeners.wheel(event({ deltaY: -100, deltaMode: 0, clientX: 400, clientY: 300 }));
assert(camera.position.clone().sub(before).length() > d0 && Number.isFinite(camera.position.x), 'the view goes through');
// and out again, not without end
for (let i = 0; i < 200; i++) listeners.wheel(event({ deltaY: 100, deltaMode: 0, clientX: 400, clientY: 300 }));
assert(camera.position.length() > 40 && camera.position.length() < 400, `out to ${camera.position.length()}`);

// turning works from straight above, and does not turn over
nav.look(Math.PI / 2, -Math.PI / 2);
nav.goTo(new THREE.Vector3(0, 0, 1.5), 50);
nav.turn(0.4, 0.5);
assert(Math.abs(nav.elevation + Math.PI / 2 - 0.5) < 1e-9 && camera.position.z < 49 && camera.position.z > 30, 'from the top view');
nav.turn(0, 9);
assert(Math.abs(nav.elevation - Math.PI / 2) < 1e-9 && Number.isFinite(camera.position.x), 'limit');

// a right drag carries the part under the pointer along
start();
listeners.pointerdown(event({ clientX: 400, clientY: 300, button: 2 }));
const carried = nav.pivot.clone();
listeners.pointermove(event({ clientX: 500, clientY: 340 }));
const [cx, cy] = onScreen(carried);
assert(Math.hypot(cx - 500, cy - 340) < 1, `carried to ${cx},${cy}`);
console.log('model navigation: all checks passed');
