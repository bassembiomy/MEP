/** Material, size and place of the tank whose room is on the open level. */
import React from 'react'
import { usePlumbingStore } from '../store/plumbingStore'
import { turnAgainst } from '../engine/plumbing/moveParts'
import { choiceOf, TANK_FAMILIES, TANK_MATERIALS } from '../engine/plumbing/plantRoom'
import { btn, input, Num, Pick } from './plUi'

export const PlantPanel: React.FC<{ levelId: string }> = ({ levelId }) => {
  const { project, design, setPlant, setActiveLevel } = usePlumbingStore()
  if (project.shafts.length === 0) return null
  const list = [design.plant.ground, design.plant.roof].filter((r) => r?.levelId === levelId)
  const places = project.levels.filter((l) => l.use !== 'roof' && l.count === 1)
  return (
    <>
      {list.map((r) => {
        if (!r) return null
        const k = r.kind
        const c = choiceOf(project, k)
        const t = r.tank
        const kept = { outline: r.room.flatMap((q) => [q.x, q.y]), tank: { x: r.body.x, y: r.body.y } }
        return (
          <div key={k} data-testid={`pl-plant-panel-${k}`} className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-800 bg-neutral-900/60 px-3 py-2">
            <div className="flex flex-col text-[11px] text-neutral-400 min-w-40">
              <b className="text-xs text-neutral-200">{k === 'ground' ? 'Ground tank and pumps' : 'Roof tank'}</b>
              <span>{t.volumeM3} m³, {t.round ? `${t.round} × Ø${t.length.toFixed(2)} m` : `${t.length.toFixed(2)} × ${t.width.toFixed(2)} m`}, water {t.depth.toFixed(2)} m</span>
            </div>
            <Pick label="Tank material" value={c.material} options={TANK_MATERIALS.map((m) => [m, TANK_FAMILIES[m].name] as const)} onChange={(material) => setPlant(k, { material })} />
            {k === 'ground' && (
              <Pick label="Level" value={r.levelId} options={places.map((l) => [l.id, l.name] as const)} onChange={(id) => { setPlant(k, { levelId: id }); setActiveLevel(id) }} />
            )}
            <Pick label="Water depth" value={c.depth === null ? 'auto' : 'own'} options={[['auto', 'Automatic'], ['own', 'Set']]} onChange={(v) => setPlant(k, { depth: v === 'own' ? Math.round(t.depth * 100) / 100 : null })} />
            {c.depth !== null && <Num label="Depth" unit="m" value={c.depth} min={0.5} max={6} step={0.1} className="w-20" onChange={(depth) => setPlant(k, { depth })} />}
            {k === 'ground' && r.levelId === project.levels[0].id && (c.material === 'reinforced-concrete' || c.buried) && (
              <label className="flex items-center gap-1.5 text-[11px] text-neutral-400 pb-2"><input type="checkbox" checked={c.buried} onChange={(e) => setPlant(k, { buried: e.target.checked })} className={input} />Under the floor</label>
            )}
            {!t.round && <button className={btn} title="R with the tank selected" onClick={() => setPlant(k, { ...kept, rot: turnAgainst(r) ? 0 : 90 })}>Turn tank</button>}
            {(c.tank || c.rot !== null) && <button className={btn} onClick={() => setPlant(k, { tank: null, rot: null })}>Place tank automatically</button>}
            {c.outline && <button className={btn} onClick={() => setPlant(k, { outline: null, tank: null, rot: null })}>Automatic room</button>}
            {r.problems.map((q) => <p key={q} role="alert" className="basis-full text-[11px] text-amber-300">{q}</p>)}
          </div>
        )
      })}
    </>
  )
}
