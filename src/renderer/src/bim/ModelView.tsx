/** 3D view of the model: one mesh per system and level, drawn only when something changes. */
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { type BimElement, type BimModel, type SystemId, type V3, SYSTEMS, boundsOf } from '../engine/bim/bimTypes'
import { partMesh } from '../engine/bim/mesh'

export type ViewName = '3d' | 'top' | 'south' | 'east'
export interface ModelViewHandle { look: (v: ViewName) => void; zoomTo: (at: V3, size: number) => void; picture: () => string }
interface Props {
  model: BimModel
  hidden: ReadonlySet<SystemId>
  /** null = all levels. */
  level: string | null
  selected: BimElement | null
  clash: { a: BimElement; b: BimElement } | null
  onSelect: (e: BimElement | null) => void
}
interface Group { system: SystemId; levelId: string; support: boolean; mesh: THREE.Mesh; lines: THREE.LineSegments; owner: BimElement[]; from: number[] }
interface Scene { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls; scene: THREE.Scene; root: THREE.Group; marks: THREE.Group; groups: Group[]; center: V3; /** Building the view was fitted to. */ of: string; draw: () => void }

function geometry(list: readonly BimElement[], c: V3): { solid: THREE.BufferGeometry; edges: THREE.BufferGeometry; from: number[] } {
  const pos: number[] = []
  const edge: number[] = []
  const from: number[] = []
  for (const e of list) {
    from.push(pos.length / 9)
    for (const p of e.parts) {
      const m = partMesh(p, 12)
      const v = m.v.map((q) => [q[0] - c[0], q[1] - c[1], q[2] - c[2]])
      for (const f of m.faces) for (let i = 1; i + 1 < f.length; i++) pos.push(...v[f[0]], ...v[f[i]], ...v[f[i + 1]])
      if (p.k === 'prism') for (const f of m.faces.slice(-(m.v.length / 2))) edge.push(...v[f[0]], ...v[f[1]], ...v[f[1]], ...v[f[2]], ...v[f[2]], ...v[f[3]])
      else for (const f of m.faces.slice(0, 2)) f.forEach((a, i) => edge.push(...v[a], ...v[f[(i + 1) % f.length]]))
    }
  }
  const solid = new THREE.BufferGeometry()
  solid.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  solid.computeVertexNormals()
  const edges = new THREE.BufferGeometry()
  edges.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3))
  return { solid, edges, from }
}
function clear(g: THREE.Object3D): void {
  g.traverse((o) => { const q = o as THREE.Mesh; q.geometry?.dispose(); if (q.material) (Array.isArray(q.material) ? q.material : [q.material]).forEach((m) => m.dispose()) })
  g.clear()
}

export const ModelView = forwardRef<ModelViewHandle, Props>(function ModelView({ model, hidden, level, selected, clash, onSelect }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<Scene | null>(null)
  const [failed, setFailed] = React.useState(false)
  const pick = useRef(onSelect)
  pick.current = onSelect

  useEffect(() => {
    const el = host.current!
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }) } catch { setFailed(true); return }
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
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.zoomToCursor = true
    let asked = 0
    const draw = (): void => { if (!asked) asked = requestAnimationFrame(() => { asked = 0; renderer.render(scene, camera) }) }
    controls.addEventListener('change', draw)
    const size = new ResizeObserver(() => { const [w, h] = [el.clientWidth, el.clientHeight]; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw() })
    size.observe(el)
    const s: Scene = { renderer, camera, controls, scene, root, marks, groups: [], center: [0, 0, 0], of: '', draw }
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
      pick.current(g.owner[i])
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    return () => { cancelAnimationFrame(asked); size.disconnect(); controls.dispose(); clear(root); clear(marks); renderer.dispose(); renderer.domElement.remove(); view.current = null }
  }, [])

  const fit = (v: ViewName): void => {
    const s = view.current
    if (!s) return
    const box = new THREE.Box3()
    for (const g of s.groups) if (g.mesh.visible && g.system !== 'SLAB' && g.system !== 'WALL') box.expandByObject(g.mesh)
    if (box.isEmpty()) return
    const c = box.getCenter(new THREE.Vector3())
    const dir = v === 'top' ? new THREE.Vector3(0, -0.0001, 1) : v === 'south' ? new THREE.Vector3(0, -1, 0) : v === 'east' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0.55, -0.75, 0.55)
    dir.normalize()
    s.camera.position.copy(c).add(dir.clone())
    s.camera.lookAt(c)
    s.camera.updateMatrixWorld()
    // distance at which the corners of the box fill the picture
    const t = Math.tan((s.camera.fov * Math.PI) / 360)
    const q = s.camera.quaternion.clone().invert()
    let d = 1
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c).applyQuaternion(q)
      d = Math.max(d, p.z + Math.abs(p.y) / t, p.z + Math.abs(p.x) / t / s.camera.aspect)
    }
    s.camera.position.copy(c).add(dir.multiplyScalar(d * 1.05))
    s.controls.target.copy(c)
    s.controls.update()
    s.draw()
  }

  // solids of a new model
  useEffect(() => {
    const s = view.current
    if (!s) return
    clear(s.root)
    const b = boundsOf(model.elements.filter((e) => e.disc !== 'BUILDING').flatMap((e) => e.parts))
    const old = s.center
    s.center = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, 0]
    const sets = new Map<string, BimElement[]>()
    for (const e of model.elements) { const k = `${e.system}|${e.levelId}|${e.cat === 'support'}`; (sets.get(k) ?? sets.set(k, []).get(k)!).push(e) }
    s.groups = [...sets].map(([k, owner]): Group => {
      const [system, levelId, sup] = k.split('|') as [SystemId, string, string]
      const { solid, edges, from } = geometry(owner, s.center)
      const support = sup === 'true'
      const glass = system === 'WALL' || system === 'SLAB'
      const mesh = new THREE.Mesh(solid, new THREE.MeshLambertMaterial({ color: support ? 0x8b93a1 : SYSTEMS[system].color, transparent: glass, opacity: glass ? 0.05 : 1, depthWrite: !glass, side: glass ? THREE.DoubleSide : THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }))
      const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x1c2430, transparent: true, opacity: glass ? 0.15 : 0.45 }))
      s.root.add(mesh, lines)
      return { system, levelId, support, mesh, lines, owner, from }
    })
    if (s.of !== model.name) { s.of = model.name; s.renderer.setSize(host.current!.clientWidth, host.current!.clientHeight); s.camera.aspect = host.current!.clientWidth / Math.max(1, host.current!.clientHeight); s.camera.updateProjectionMatrix(); fit('3d') } else {
      const d = new THREE.Vector3(old[0] - s.center[0], old[1] - s.center[1], 0)
      s.camera.position.add(d)
      s.controls.target.add(d)
      s.controls.update()
    }
    s.draw()
  }, [model])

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
    clear(s.marks)
    const add = (e: BimElement, color: number): void => {
      const { solid, edges } = geometry([e], s.center)
      s.marks.add(new THREE.Mesh(solid, new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.25 })), new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x111111 })))
    }
    if (clash) { add(clash.a, 0xdc2626); add(clash.b, 0xf59e0b) } else if (selected) add(selected, 0x22c55e)
    s.draw()
  }, [model, hidden, level, selected, clash])

  useImperativeHandle(ref, () => ({
    look: fit,
    zoomTo: (at, size) => {
      const s = view.current
      if (!s) return
      const p = new THREE.Vector3(at[0] - s.center[0], at[1] - s.center[1], at[2] - s.center[2])
      const dir = s.camera.position.clone().sub(s.controls.target).normalize()
      if (Math.abs(dir.z) > 0.95) dir.set(0.55, -0.75, 0.55).normalize()
      s.controls.target.copy(p)
      s.camera.position.copy(p).add(dir.multiplyScalar(size / Math.tan((s.camera.fov * Math.PI) / 360)))
      s.controls.update()
      s.draw()
    },
    picture: () => { const s = view.current; if (!s) return ''; s.renderer.render(s.scene, s.camera); return s.renderer.domElement.toDataURL('image/png') }
  }))

  if (failed) return <div className="h-full flex items-center justify-center text-sm text-neutral-600 bg-neutral-100 p-6 text-center">This computer cannot show 3D here because WebGL is off. The drawings and exports still work.</div>
  return <div ref={host} data-testid="bim-view" className="absolute inset-0" />
})
