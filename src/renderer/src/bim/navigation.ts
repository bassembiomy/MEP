/** Turning, moving and zooming the 3D view about the part under the pointer. */
import * as THREE from 'three'

const LIMIT = Math.PI / 2
/** Camera looking along azimuth and elevation, the vertical upright; also straight down. */
export function aim(azimuth: number, elevation: number): { q: THREE.Quaternion; dir: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } {
  const dir = new THREE.Vector3(Math.cos(elevation) * Math.cos(azimuth), Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation))
  const right = new THREE.Vector3(Math.sin(azimuth), -Math.cos(azimuth), 0)
  const up = new THREE.Vector3().crossVectors(right, dir)
  return { q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, dir.clone().negate())), dir, right, up }
}

export interface NavigationInput {
  camera: THREE.PerspectiveCamera
  element: HTMLElement
  /** Point of the model on this line of sight. */
  hit: (ray: THREE.Ray) => THREE.Vector3 | null
  /** Middle and radius of what is shown. */
  bounds: () => THREE.Sphere
  changed: () => void
}

export class Navigation {
  /** Direction of view. */
  azimuth = Math.PI / 2
  elevation = 0
  /** Last point the view turned about or zoomed to. */
  readonly pivot = new THREE.Vector3()
  private readonly held = new Map<number, { x: number; y: number }>()
  /** What the wheel is going to: found once while the pointer rests, as a search through a big model takes time. */
  private goal: { x: number; y: number; at: THREE.Vector3 } | null = null
  private mode: 'turn' | 'move' | null = null
  private readonly off: () => void

  constructor(private readonly o: NavigationInput) {
    const el = o.element
    el.style.touchAction = 'none'
    el.style.cursor = 'grab'
    el.tabIndex = 0
    el.style.outline = 'none'
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void): (() => void) => { el.addEventListener(k, f, { passive: false }); return () => el.removeEventListener(k, f) }
    const all = [on('pointerdown', this.down), on('pointermove', this.move), on('pointerup', this.up), on('pointercancel', this.up), on('wheel', this.wheel), on('contextmenu', (e) => e.preventDefault()), on('dblclick', (e) => this.closeUp(e.clientX, e.clientY)), on('keydown', this.key)]
    this.off = () => all.forEach((f) => f())
  }
  dispose(): void { this.off() }

  look(azimuth: number, elevation: number): void {
    this.goal = null
    this.azimuth = azimuth
    this.elevation = elevation
    this.o.camera.quaternion.copy(aim(azimuth, elevation).q)
    this.o.camera.updateMatrixWorld()
  }
  /** Looks at a point from a distance, in the present direction. */
  goTo(at: THREE.Vector3, distance: number): void {
    this.goal = null
    this.pivot.copy(at)
    this.o.camera.position.copy(at).addScaledVector(aim(this.azimuth, this.elevation).dir, -distance)
    this.done()
  }
  turn(byAzimuth: number, byElevation: number): void {
    const before = aim(this.azimuth, this.elevation).q
    const elevation = Math.min(LIMIT, Math.max(-LIMIT, this.elevation + byElevation))
    const after = aim(this.azimuth + byAzimuth, elevation).q
    const c = this.o.camera
    // the pivot stays where it is in the picture
    c.position.sub(this.pivot).applyQuaternion(before.invert()).applyQuaternion(after).add(this.pivot)
    this.look(this.azimuth + byAzimuth, elevation)
    this.done()
  }
  /** Moves the model with the pointer, pixels. */
  shift(dx: number, dy: number): void {
    this.goal = null
    const { right, up, dir } = aim(this.azimuth, this.elevation)
    const c = this.o.camera
    const depth = Math.max(this.least(), this.pivot.clone().sub(c.position).dot(dir))
    const perPixel = (2 * depth * Math.tan((c.fov * Math.PI) / 360)) / Math.max(1, this.o.element.clientHeight)
    c.position.addScaledVector(right, -dx * perPixel).addScaledVector(up, dy * perPixel)
    this.done()
  }
  /** Nearer (factor below 1) or farther, toward a place in the picture. */
  zoom(factor: number, x?: number, y?: number): void {
    const c = this.o.camera
    const b = this.o.element.getBoundingClientRect()
    const ray = this.ray(x ?? b.left + b.width / 2, y ?? b.top + b.height / 2)
    const { dir } = aim(this.azimuth, this.elevation)
    const [gx, gy] = [x ?? -1, y ?? -1]
    const at = this.goal && Math.hypot(this.goal.x - gx, this.goal.y - gy) < 3 ? this.goal.at : this.o.hit(ray) ?? this.onPlane(ray, dir)
    const way = at.clone().sub(c.position)
    const d = way.length()
    // close to a part each step still goes on, so the view passes it and reaches what is behind
    const step = factor < 1 ? Math.max(d * (1 - factor), this.least() * 4 * (1 - factor)) : -Math.max(d * (factor - 1), this.least() * 4 * (factor - 1))
    const { center, radius } = this.o.bounds()
    if (step < 0 && c.position.distanceTo(center) > radius * 12) return
    c.position.addScaledVector(d > 1e-6 ? way.divideScalar(d) : dir, step)
    this.goal = step < d * 0.98 ? { x: gx, y: gy, at: at.clone() } : null
    this.pivot.copy(step < d ? at : c.position.clone().addScaledVector(dir, this.least() * 2))
    this.done()
  }
  closeUp(x: number, y: number): void {
    const at = this.o.hit(this.ray(x, y))
    if (at) this.goTo(at, Math.max(this.least() * 2, Math.min(4, at.distanceTo(this.o.camera.position) * 0.4)))
  }

  /** The model or what is shown of it changed. */
  refresh(): void { this.goal = null }

  private least(): number { return Math.min(0.5, Math.max(0.1, this.o.bounds().radius * 0.01)) }
  private done(): void { this.o.camera.updateMatrixWorld(); this.o.changed() }
  private ray(x: number, y: number): THREE.Ray {
    const b = this.o.element.getBoundingClientRect()
    const r = new THREE.Raycaster()
    this.o.camera.updateMatrixWorld()
    r.setFromCamera(new THREE.Vector2(((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2), this.o.camera)
    return r.ray
  }
  /** The line of sight at the depth of the pivot, or of the middle of the model when the pivot is behind the camera. */
  private onPlane(ray: THREE.Ray, dir: THREE.Vector3): THREE.Vector3 {
    const depths = [this.pivot, this.o.bounds().center].map((p) => p.clone().sub(ray.origin).dot(dir))
    const depth = depths.find((d) => d > this.least()) ?? this.least() * 4
    return ray.at(depth / Math.max(0.2, ray.direction.dot(dir)), new THREE.Vector3())
  }
  private take(x: number, y: number): void {
    // empty space: about the middle of what is shown, not a point far behind it
    this.pivot.copy(this.o.hit(this.ray(x, y)) ?? this.o.bounds().center)
  }
  private readonly down = (e: PointerEvent): void => {
    this.o.element.focus({ preventScroll: true })
    // jsdom and some tablets refuse the capture; the drag still works inside the view
    try { this.o.element.setPointerCapture(e.pointerId) } catch { /* no capture */ }
    this.held.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (this.held.size === 1) {
      this.mode = e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey ? 'turn' : 'move'
      this.take(e.clientX, e.clientY)
    } else this.mode = 'move'
    if (e.button === 1) e.preventDefault()
    this.o.element.style.cursor = 'grabbing'
  }
  private readonly move = (e: PointerEvent): void => {
    const old = this.held.get(e.pointerId)
    if (!old || !this.mode) return
    const [dx, dy] = [e.clientX - old.x, e.clientY - old.y]
    if (this.held.size === 2) {
      const other = [...this.held].find(([id]) => id !== e.pointerId)![1]
      const [was, now] = [Math.hypot(old.x - other.x, old.y - other.y), Math.hypot(e.clientX - other.x, e.clientY - other.y)]
      old.x = e.clientX
      old.y = e.clientY
      this.shift(dx / 2, dy / 2)
      if (was > 10 && now > 10) this.zoom(was / now, (e.clientX + other.x) / 2, (e.clientY + other.y) / 2)
      return
    }
    old.x = e.clientX
    old.y = e.clientY
    if (this.mode === 'move') this.shift(dx, dy)
    else { const k = (Math.PI * 1.5) / Math.max(300, this.o.element.clientHeight); this.turn(-dx * k, -dy * k) }
  }
  private readonly up = (e: PointerEvent): void => {
    this.held.delete(e.pointerId)
    if (!this.held.size) { this.mode = null; this.o.element.style.cursor = 'grab' } else this.mode = 'turn'
  }
  private readonly wheel = (e: WheelEvent): void => {
    e.preventDefault()
    // lines and pages of some mice in pixels; one notch is about 100
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1)
    // a pinch on a touch pad comes as small steps with ctrl
    const k = e.ctrlKey ? 0.01 : 0.0018
    this.zoom(Math.exp(Math.max(-0.7, Math.min(0.7, px * k))), e.clientX, e.clientY)
  }
  private readonly key = (e: KeyboardEvent): void => {
    const t = Math.PI / 24
    const moves: Record<string, () => void> = {
      ArrowLeft: () => (e.shiftKey ? this.shift(40, 0) : this.turn(-t, 0)), ArrowRight: () => (e.shiftKey ? this.shift(-40, 0) : this.turn(t, 0)),
      ArrowUp: () => (e.shiftKey ? this.shift(0, 40) : this.turn(0, -t)), ArrowDown: () => (e.shiftKey ? this.shift(0, -40) : this.turn(0, t)),
      '+': () => this.zoom(0.75), '=': () => this.zoom(0.75), '-': () => this.zoom(1 / 0.75)
    }
    if (!moves[e.key]) return
    e.preventDefault()
    if (e.key.startsWith('Arrow') && !e.shiftKey) this.pivot.copy(this.o.bounds().center)
    moves[e.key]()
  }
}
