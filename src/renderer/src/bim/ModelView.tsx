/** 3D view of the model: one mesh per system and level, drawn only when something changes. */
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import * as THREE from 'three'
import { type BimElement, type BimModel, type SystemId, type V3, SYSTEMS, boundsOf } from '../engine/bim/bimTypes'
import { type ModelGeometry, type Solids, solidsOf } from '../engine/bim/modelGeometry'

import { Navigation } from './navigation'

export type ViewName = '3d' | 'top' | 'south' | 'east'
export interface ModelViewHandle { look: (v: ViewName) => void; zoom: (factor: number) => void; turn: (degrees: number) => void; toPart: (e: BimElement) => void; zoomTo: (at: V3, size: number) => void; picture: () => string }
interface Props {
  /** Model and its solids, which are made in the background. */
  model: BimModel
  geometry: ModelGeometry
  hidden: ReadonlySet<SystemId>
  /** null = all levels. */
  level: string | null
  selected: BimElement | null
  clash: { a: BimElement; b: BimElement } | null
  onSelect: (e: BimElement | null) => void
}
interface Group { system: SystemId; levelId: string; support: boolean; mesh: THREE.Mesh; lines: THREE.LineSegments; owner: Uint32Array; from: Uint32Array }
/** Triangles above which the edges are left out during a move. */
const HEAVY = 150_000
interface Scene { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; nav: Navigation; scene: THREE.Scene; root: THREE.Group; marks: THREE.Group; groups: Group[]; center: V3; /** Building the view was fitted to. */ of: string; draw: () => void; /** Everything that is shown. */ ball: THREE.Sphere }

function buffers(q: Solids): { solid: THREE.BufferGeometry; edges: THREE.BufferGeometry } {
  const solid = new THREE.BufferGeometry()
  solid.setAttribute('position', new THREE.BufferAttribute(q.pos, 3))
  solid.setAttribute('normal', new THREE.BufferAttribute(q.normal, 3))
  const edges = new THREE.BufferGeometry()
  edges.setAttribute('position', new THREE.BufferAttribute(q.edge, 3))
  return { solid, edges }
}
function clear(g: THREE.Object3D): void {
  g.traverse((o) => { const q = o as THREE.Mesh; q.geometry?.dispose(); if (q.material) (Array.isArray(q.material) ? q.material : [q.material]).forEach((m) => m.dispose()) })
  g.clear()
}

export const ModelView = forwardRef<ModelViewHandle, Props>(function ModelView({ model, geometry, hidden, level, selected, clash, onSelect }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<Scene | null>(null)
  const [failed, setFailed] = React.useState(false)
  const pick = useRef(onSelect)
  pick.current = onSelect
  const elements = useRef(model.elements)
  elements.current = model.elements

  useEffect(() => {
    const el = host.current!
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    renderer.setClearColor(0xf4f6f9)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 5000)
    camera.up.set(0, 0, 1)
    const sun = new THREE.DirectionalLight(0xffffff, 1.6)
    sun.position.set(0.5, -0.8, 1.2)
    const back = new THREE.DirectionalLight(0xffffff, 0.5)
    back.position.set(-0.7, 0.6, 0.2)
    const root = new THREE.Group()
    const marks = new THREE.Group()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa3b2, 1.5), sun, back, root, marks)
    let asked = 0
    const draw = (): void => { if (!asked) asked = requestAnimationFrame(() => { asked = 0; renderer.render(scene, camera) }) }
    // a large model leaves out the edges while it moves and gets them back at rest
    let rest = 0
    const moving = (): void => {
      const all = view.current?.groups ?? []
      if (all.reduce((n, g) => n + g.mesh.geometry.getAttribute('position').count / 3, 0) < HEAVY) return
      for (const g of all) g.lines.visible = false
      clearTimeout(rest)
      rest = window.setTimeout(() => { for (const g of view.current?.groups ?? []) g.lines.visible = g.mesh.visible; draw() }, 220)
    }
    const shown = (): Group[] => view.current?.groups.filter((g) => g.mesh.visible && g.system !== 'SLAB' && g.system !== 'WALL') ?? []
    const ray = new THREE.Raycaster()
    const ball = new THREE.Sphere()
    const nav = new Navigation({
      camera, element: renderer.domElement, changed: () => { limits(); moving(); draw() },
      hit: (line) => { ray.ray.copy(line); return ray.intersectObjects(shown().map((g) => g.mesh), false)[0]?.point ?? null },
      bounds: () => view.current?.ball ?? ball
    })
    // near and far planes follow the view: thin parts do not flicker and nothing near is cut off
    const limits = (): void => {
      const b = view.current?.ball ?? ball
      const d = camera.position.distanceTo(b.center)
      camera.near = Math.max(0.02, (d - b.radius) * 0.5)
      camera.far = d + b.radius * 3 + 50
      camera.updateProjectionMatrix()
    }
    const size = new ResizeObserver(() => { const [w, h] = [el.clientWidth, el.clientHeight]; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw() })
    size.observe(el)
    const s: Scene = { renderer, camera, nav, scene, root, marks, groups: [], center: [0, 0, 0], of: '', draw, ball: new THREE.Sphere(new THREE.Vector3(), 10) }
    view.current = s
    // a click that did not turn the view picks a part
    let down: [number, number] = [0, 0]
    const onDown = (e: PointerEvent): void => { down = [e.clientX, e.clientY] }
    const onUp = (e: PointerEvent): void => {
      if (e.button !== 0 || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
      const b = renderer.domElement.getBoundingClientRect()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), camera)
      const seen = s.groups.filter((g) => g.mesh.visible && g.system !== 'SLAB' && g.system !== 'WALL')
      const hit = ray.intersectObjects(seen.map((g) => g.mesh), false)[0]
      const g = hit && seen.find((q) => q.mesh === hit.object)
      if (!g) return pick.current(null)
      let i = g.from.length - 1
      while (i > 0 && g.from[i] > hit.faceIndex!) i--
      pick.current(elements.current[g.owner[i]] ?? null)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    return () => { clearTimeout(rest); cancelAnimationFrame(asked); size.disconnect(); nav.dispose(); clear(root); clear(marks); renderer.dispose(); renderer.domElement.remove(); view.current = null }
  }, [])

  const fit = (v: ViewName): void => {
    const s = view.current
    if (!s) return
    const box = new THREE.Box3()
    for (const g of s.groups) if (g.mesh.visible && g.system !== 'SLAB' && g.system !== 'WALL') box.expandByObject(g.mesh)
    if (box.isEmpty()) return
    box.getBoundingSphere(s.ball)
    const c = box.getCenter(new THREE.Vector3())
    const [azimuth, elevation] = v === 'top' ? [Math.PI / 2, -Math.PI / 2] : v === 'south' ? [Math.PI / 2, 0] : v === 'east' ? [Math.PI, 0] : [Math.atan2(0.75, -0.55), -0.53]
    s.nav.look(azimuth, elevation)
    // distance at which the corners of the box fill the picture
    const t = Math.tan((s.camera.fov * Math.PI) / 360)
    const q = s.camera.quaternion.clone().invert()
    let d = 1
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c).applyQuaternion(q)
      d = Math.max(d, p.z + Math.abs(p.y) / t, p.z + Math.abs(p.x) / t / s.camera.aspect)
    }
    s.nav.goTo(c, d * 1.05)
  }

  // solids of a new model
  useEffect(() => {
    const s = view.current
    if (!s) return
    clear(s.root)
    const old = s.center
    s.center = geometry.center
    s.groups = geometry.groups.map((q): Group => {
      const { system, levelId, support, owner, from } = q
      const { solid, edges } = buffers(q)
      const glass = system === 'WALL' || system === 'SLAB'
      const mesh = new THREE.Mesh(solid, new THREE.MeshLambertMaterial({ color: support ? 0x8b93a1 : SYSTEMS[system].color, transparent: glass, opacity: glass ? 0.05 : 1, depthWrite: !glass, side: glass ? THREE.DoubleSide : THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }))
      const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x1c2430, transparent: true, opacity: glass ? 0.15 : 0.45 }))
      s.root.add(mesh, lines)
      return { system, levelId, support, mesh, lines, owner, from }
    })
    if (s.of !== model.name) { s.of = model.name; s.renderer.setSize(host.current!.clientWidth, host.current!.clientHeight); s.camera.aspect = host.current!.clientWidth / Math.max(1, host.current!.clientHeight); s.camera.updateProjectionMatrix(); fit('3d') } else {
      const d = new THREE.Vector3(old[0] - s.center[0], old[1] - s.center[1], 0)
      s.camera.position.add(d)
      s.nav.pivot.add(d)
    }
    s.draw()
  }, [geometry]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const s = view.current
    if (!s) return
    for (const g of s.groups) {
      g.mesh.visible = g.lines.visible = !hidden.has(g.system) && (level === null || g.levelId === level)
      if (g.system === 'WALL' || g.system === 'SLAB') continue
      const m = g.mesh.material as THREE.MeshLambertMaterial
      m.transparent = !!clash
      m.opacity = clash ? 0.18 : 1
      m.depthWrite = !clash
      m.needsUpdate = true
      ;(g.lines.material as THREE.LineBasicMaterial).opacity = clash ? 0.12 : 0.45
    }
    const box = new THREE.Box3()
    for (const g of s.groups) if (g.mesh.visible && g.system !== 'WALL' && g.system !== 'SLAB') box.expandByObject(g.mesh)
    if (!box.isEmpty()) box.getBoundingSphere(s.ball)
    s.nav.refresh()
    clear(s.marks)
    const add = (e: BimElement, color: number): void => {
      const { solid, edges } = buffers(solidsOf([e], s.center))
      s.marks.add(new THREE.Mesh(solid, new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.25 })), new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x111111 })))
    }
    if (clash) { add(clash.a, 0xdc2626); add(clash.b, 0xf59e0b) } else if (selected) add(selected, 0x22c55e)
    s.draw()
  }, [geometry, hidden, level, selected, clash])

  useImperativeHandle(ref, () => ({
    look: fit,
    zoomTo: (at, size) => {
      const s = view.current
      if (!s) return
      const p = new THREE.Vector3(at[0] - s.center[0], at[1] - s.center[1], at[2] - s.center[2])
      // straight views show little of a small part
      if (Math.abs(s.nav.elevation) > 1.3) s.nav.look(Math.atan2(0.75, -0.55), -0.53)
      s.nav.goTo(p, size / Math.tan((s.camera.fov * Math.PI) / 360))
    },
    zoom: (factor) => view.current?.nav.zoom(factor),
    turn: (degrees) => { const s = view.current; if (!s) return; s.nav.pivot.copy(s.ball.center); s.nav.turn((degrees * Math.PI) / 180, 0) },
    toPart: (e) => {
      const s = view.current
      if (!s) return
      const b = boundsOf(e.parts)
      const at = new THREE.Vector3((b[0] + b[3]) / 2 - s.center[0], (b[1] + b[4]) / 2 - s.center[1], (b[2] + b[5]) / 2 - s.center[2])
      s.nav.goTo(at, Math.max(1.5, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) * 1.6))
    },
    picture: () => { const s = view.current; if (!s) return ''; s.renderer.render(s.scene, s.camera); return s.renderer.domElement.toDataURL('image/png') }
  }))

  if (failed) return <div className="h-full flex items-center justify-center text-sm text-neutral-600 bg-neutral-100 p-6 text-center">This computer cannot show 3D here because WebGL is off. The drawings and exports still work.</div>
  return <div ref={host} data-testid="bim-view" className="absolute inset-0" />
})
