/**
 * Shared react-konva rendering of a drawing's CAD entities and of the engine overlay primitives (level canvas and
 * pump room canvas): world-space shapes (y up, the layer is flipped) plus the screen-space texts.
 */
import React, { useMemo } from 'react'
import { Shape, Text } from 'react-konva'
import type { DrawEntity } from '../../engine/fireProtection/drawing/drawingTypes'
import type {
  LevelDrawing,
  OverlayLayer,
  OverlayPrimitive
} from '../../engine/fireProtection/project/fireProjectTypes'
import { OVERLAY_COLOR, OVERLAY_FILL, OVERLAY_WIDTH, type OverlayGroup } from './overlayModel'

/** World-space overlay shapes (inside a Layer flipped with scaleY = -zoom). */
export const OverlayShapes: React.FC<{ groups: [string, OverlayGroup][]; zoom: number }> = ({
  groups,
  zoom
}) => (
  <>
    {groups.map(([key, g]) => (
      <Shape
        key={`ov-${key}`}
        listening={false}
        stroke={OVERLAY_COLOR[g.layer]}
        fill={OVERLAY_FILL[g.layer]}
        strokeWidth={(OVERLAY_WIDTH[g.layer] ?? 1.2) / zoom}
        dash={g.dashed ? [6 / zoom, 4 / zoom] : undefined}
        sceneFunc={(ctx, shape) => {
          ctx.beginPath()
          for (const p of g.prims) {
            if (p.kind === 'circle' && p.center) {
              const r = p.radius ?? 0
              ctx.moveTo(p.center.x + r, p.center.y)
              ctx.arc(p.center.x, p.center.y, r, 0, Math.PI * 2)
            } else if (p.points && p.points.length >= 4) {
              ctx.moveTo(p.points[0], p.points[1])
              for (let i = 2; i + 1 < p.points.length; i += 2)
                ctx.lineTo(p.points[i], p.points[i + 1])
              if (p.kind === 'polygon') ctx.closePath()
            }
          }
          // expanded library symbols (drawing units, y up like the rest of the drawing)
          for (const e of g.symbols) {
            if (e.kind === 'line') {
              ctx.moveTo(e.x1, e.y1)
              ctx.lineTo(e.x2, e.y2)
            } else if (e.kind === 'polyline') {
              e.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
              if (e.closed) ctx.closePath()
            } else if (e.kind === 'circle') {
              ctx.moveTo(e.cx + e.r, e.cy)
              ctx.arc(e.cx, e.cy, e.r, 0, Math.PI * 2)
            } else if (e.kind === 'arc') {
              const a0 = (e.startDeg * Math.PI) / 180
              let a1 = (e.endDeg * Math.PI) / 180
              while (a1 <= a0) a1 += Math.PI * 2
              ctx.moveTo(e.cx + e.r * Math.cos(a0), e.cy + e.r * Math.sin(a0))
              ctx.arc(e.cx, e.cy, e.r, a0, a1)
            }
          }
          ctx.fillStrokeShape(shape)
          // solid fills (arrowheads, filled discs) in the layer colour
          ctx.setAttr('fillStyle', OVERLAY_COLOR[g.layer])
          for (const e of g.symbols) {
            if (e.kind !== 'solid') continue
            ctx.beginPath()
            e.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
            ctx.closePath()
            ctx.fill()
          }
        }}
      />
    ))}
  </>
)

interface ViewT {
  zoom: number
  x: number
  y: number
}

/** Screen-space texts of the overlay (text primitives and the expanded symbols' text). */
export const OverlayTexts: React.FC<{
  overlay: OverlayPrimitive[]
  symbolTexts: { layer: OverlayLayer; e: Extract<DrawEntity, { kind: 'text' }> }[]
  view: ViewT
  /** Smallest text height, drawing units. */
  minTextUnits: number
}> = ({ overlay, symbolTexts, view, minTextUnits }) => {
  const toScreen = (wx: number, wy: number): { x: number; y: number } => ({
    x: wx * view.zoom + view.x,
    y: view.y - wy * view.zoom
  })
  return (
    <>
      {overlay.map((p, i) => {
        if (p.kind !== 'text' || !p.center || !p.text) return null
        const hu = Math.max(p.height ?? 0, minTextUnits)
        const px = Math.min(hu * view.zoom, 48)
        if (px < 5) return null
        const c = toScreen(p.center.x, p.center.y)
        const width = p.text.length * px * 0.62
        return (
          <Text
            key={`ot-${i}`}
            listening={false}
            x={c.x - width / 2}
            y={c.y - px / 2}
            width={width}
            align="center"
            text={p.text}
            fontSize={px}
            fill={OVERLAY_COLOR[p.layer]}
            shadowColor="#000"
            shadowBlur={3}
            shadowOpacity={0.9}
          />
        )
      })}
      {symbolTexts.map(({ layer, e }, i) => {
        const px = e.height * view.zoom * 1.1
        if (px < 4 || px > 60) return null
        const c = toScreen(e.x, e.y)
        const w = e.text.length * px * 0.62
        const ox = e.align === 'left' ? 0 : e.align === 'center' ? w / 2 : w
        return (
          <Text
            key={`st-${i}`}
            listening={false}
            x={c.x}
            y={c.y}
            offsetX={ox}
            offsetY={e.vAlign === 'middle' ? px / 2 : px}
            rotation={-e.rotationDeg}
            width={w}
            align={e.align}
            text={e.text}
            fontSize={px}
            fill={OVERLAY_COLOR[layer]}
            shadowColor="#000"
            shadowBlur={3}
            shadowOpacity={0.9}
          />
        )
      })}
    </>
  )
}

/** CAD entities of a drawing by layer (world-space Shapes) and its text entities. */
export const DrawingShapes: React.FC<{
  drawing: LevelDrawing | null
  hiddenLayers: Set<string>
  view: ViewT
  size: { width: number; height: number }
}> = ({ drawing, hiddenLayers, view, size }) => {
  const lw = 1 / view.zoom
  const layerColors = useMemo(() => {
    const m = new Map<string, string>()
    for (const l of drawing?.layers ?? []) m.set(l.name, l.color ?? '#94a3b8')
    return m
  }, [drawing])
  // ready paths for each layer, in parts of a few hundred lines, which the browser strokes faster than one long path: a large plan is drawn again quickly at every move and zoom
  const paths = useMemo(() => {
    const m = new Map<string, { list: Path2D[]; n: number }>()
    for (const e of drawing?.entities ?? []) {
      if (e.type === 'TEXT' || e.type === 'MTEXT') continue
      const name = e.layer || '0'
      if (hiddenLayers.has(name)) continue
      const [x, y] = [e.x ?? 0, e.y ?? 0]
      const pts = e.points ?? []
      let own = m.get(name)
      if (!own) m.set(name, (own = { list: [], n: 0 }))
      if (own.n <= 0) {
        own.list.push(new Path2D())
        own.n = 300
      }
      own.n -= 1 + pts.length / 2
      const path = own.list[own.list.length - 1]
      if (e.type === 'LINE') {
        path.moveTo(x, y)
        path.lineTo(pts[0] ?? 0, pts[1] ?? 0)
      } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && pts.length >= 4) {
        path.moveTo(pts[0], pts[1])
        for (let i = 2; i + 1 < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1])
      } else if ((e.type === 'CIRCLE' || e.type === 'ARC') && typeof e.radius === 'number') {
        path.moveTo(x + e.radius, y)
        path.arc(x, y, e.radius, 0, Math.PI * 2)
      }
    }
    return m
  }, [drawing, hiddenLayers])
  const textEntities = useMemo(
    () =>
      drawing
        ? drawing.entities.filter(
            (e) =>
              (e.type === 'TEXT' || e.type === 'MTEXT') &&
              e.text &&
              !hiddenLayers.has(e.layer || '0')
          )
        : [],
    [drawing, hiddenLayers]
  )
  return (
    <>
      {[...paths.entries()].map(([name, { list }]) => (
        <Shape
          key={`g-${name}`}
          listening={false}
          opacity={0.6}
          sceneFunc={(ctx) => {
            const c = ctx._context
            c.strokeStyle = layerColors.get(name) ?? '#94a3b8'
            c.lineWidth = lw
            for (const path of list) c.stroke(path)
          }}
        />
      ))}
      {textEntities.length > 0 && (
        <Shape
          listening={false}
          opacity={0.7}
          sceneFunc={(ctx) => {
            // one screen more on each side: the view moves over it before the release
            const minX = (-view.x - size.width) / view.zoom
            const maxX = (2 * size.width - view.x) / view.zoom
            const minY = (view.y - 2 * size.height) / view.zoom
            const maxY = (view.y + size.height) / view.zoom
            ctx.save()
            ctx.setAttr('fillStyle', '#94a3b8')
            ctx.setAttr('font', `${10 / view.zoom}px sans-serif`)
            let drawn = 0
            for (const ent of textEntities) {
              const x = ent.x ?? 0
              const y = ent.y ?? 0
              if (x < minX || x > maxX || y < minY || y > maxY) continue
              if (++drawn > 1500) break
              ctx.save()
              ctx.translate(x, y)
              ctx.scale(1, -1)
              ctx.fillText(ent.text ?? '', 0, 0)
              ctx.restore()
            }
            ctx.restore()
          }}
        />
      )}
    </>
  )
}
