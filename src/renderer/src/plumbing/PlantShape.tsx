/** Tank room on the plumbing canvas: outline, tank, pump sets, heaters and suction pipes as designed. */
import React from 'react'
import { plantIds } from '../engine/plumbing/moveParts'
import { roundTanks } from '../engine/plumbing/plantRoom'
import type { PlantLayout } from '../engine/plumbing/plTypes'

export function PlantShape({ r, px, selected, name }: { r: PlantLayout; px: number; selected: ReadonlySet<string>; name: string }): React.JSX.Element {
  const inRoom = selected.has(plantIds.room(r.kind)) || r.room.some((_, i) => selected.has(plantIds.corner(r.kind, i)))
  const tank = selected.has(plantIds.tank(r.kind)) ? '#fbbf24' : '#38bdf8'
  const t = r.tank
  const { w, d } = r.body
  return (
    <g data-testid={`pl-plant-${r.kind}`} fontSize={11 * px}>
      <polygon points={r.room.map((q) => `${q.x},${q.y}`).join(' ')} fill="rgba(56,189,248,.05)" stroke={inRoom ? '#fbbf24' : r.problems.length ? '#f59e0b' : '#7dd3fc'} strokeWidth={2 * px} strokeDasharray={r.drawn ? undefined : `${7 * px} ${4 * px}`} />
      {r.suction.map((q, i) => <line key={i} x1={q.a.x} y1={q.a.y} x2={q.b.x} y2={q.b.y} stroke="#38bdf8" strokeWidth={2 * px} />)}
      {t.round ? roundTanks(r).map((q, i) => <circle key={i} cx={q.x} cy={q.y} r={q.dia / 2} fill="rgba(56,189,248,.15)" stroke={tank} strokeWidth={2 * px} />) : (
        <g transform={`translate(${r.body.x} ${r.body.y}) rotate(${r.body.rot})`} stroke={tank} strokeWidth={2 * px}>
          <rect x={-w / 2} y={-d / 2} width={w} height={d} fill="rgba(56,189,248,.15)" />
          {Array.from({ length: t.compartments - 1 }, (_, i) => <line key={i} x1={-w / 2 + (w * (i + 1)) / t.compartments} x2={-w / 2 + (w * (i + 1)) / t.compartments} y1={-d / 2} y2={d / 2} />)}
        </g>
      )}
      <text x={r.body.x} y={r.body.y} textAnchor="middle" fill={tank}>{`${t.tag} ${t.volumeM3} m³ ${name}`}</text>
      {r.blocks.filter((b) => b.placed).map((b) => (
        <g key={b.tag} stroke="#a5f3fc" fill="none" strokeWidth={1.4 * px}>
          <rect x={-b.w / 2} y={-b.d / 2} width={b.w} height={b.d} transform={`translate(${b.x} ${b.y}) rotate(${b.rot})`} />
          {b.items.map((q, i) => <circle key={i} cx={q.x} cy={q.y} r={q.dia / 2} />)}
          <text x={b.x} y={b.y} textAnchor="middle" stroke="none" fill="#a5f3fc">{b.tag}</text>
        </g>
      ))}
      {inRoom && r.room.map((q, i) => <rect key={i} data-testid="pl-corner" x={q.x - 5 * px} y={q.y - 5 * px} width={10 * px} height={10 * px} fill={selected.has(plantIds.corner(r.kind, i)) ? '#fbbf24' : '#0c4a6e'} stroke="#fbbf24" strokeWidth={1.4 * px} />)}
    </g>
  )
}
