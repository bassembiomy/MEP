/**
 * Floor Piping result tab (sub-project 3): the generated sprinkler piping of a finished level — demand at the
 * floor valve against the target, the Elite-style node table and the remote-area heads — and the floor checks
 * grouped by level for the Checks tab. NFPA 13-2019 §28.2 (hydraulic calculation), §19.3.3 (density / area).
 */
import React, { useMemo, useState } from 'react'
import { useFireProjectStore } from '../store/fireProjectStore'
import { resolveLevel } from '../engine/fireProtection/project/fireProjectModel'
import type { DesignCheck } from '../engine/fireProtection/fpTypes'
import type { FloorSystemPiping } from '../engine/fireProtection/floor/floorTypes'
import type {
  FireProject,
  Id,
  Level,
  SprinklerSystemKind
} from '../engine/fireProtection/project/fireProjectTypes'
import { checkRoomHeads, headRulesFor } from '../engine/fireProtection/floor/sprinklerLayout'
import { HAZARD_DESIGN } from '../engine/fireProtection/standards/nfpa13'
import { Card, KV, StatusChip, Table, nodeHead, nodeRow } from './FireResultsPanels'

const f = (v: number, d = 1): string => (Number.isFinite(v) ? v.toFixed(d) : '-')

const Tile: React.FC<{
  label: string
  value: React.ReactNode
  sub?: React.ReactNode
  testId?: string
}> = ({ label, value, sub, testId }) => (
  <div
    className="flex flex-col min-w-0 bg-neutral-950 border border-neutral-850 rounded-xl px-3 py-2"
    data-testid={testId}
  >
    <span className="text-[9px] font-bold text-neutral-500 uppercase">{label}</span>
    <span className="text-sm font-bold text-neutral-100 font-mono">{value}</span>
    {sub && <span className="text-[10px] text-neutral-500 font-mono">{sub}</span>}
  </div>
)

/** Owner levels (not covered) that hold generated piping, with the owner of covered levels' piping. */
function pipedLevels(p: FireProject): Level[] {
  return p.levels.filter((l) => l.typicalOf === null && l.generated.floorPiping !== null)
}

function systemName(level: Level, sys: FloorSystemPiping): string {
  return level.systems.find((s) => s.id === sys.systemId)?.name ?? 'Sprinkler system'
}

export const FloorPipingPanel: React.FC = () => {
  const project = useFireProjectStore((s) => s.project)
  const levels = pipedLevels(project)
  const [levelSel, setLevelSel] = useState<Id | null>(null)
  const [sysSel, setSysSel] = useState<number>(0)

  if (levels.length === 0) {
    return (
      <Card title="Floor piping">
        <div className="text-xs text-neutral-500" data-testid="floor-piping-empty">
          Tick Floor finished on a level to generate its sprinkler piping.
        </div>
      </Card>
    )
  }
  const level = levels.find((l) => l.id === levelSel) ?? levels[0]
  const fp = level.generated.floorPiping!
  const stale = level.generated.stale
  const sys = fp.systems[Math.min(sysSel, fp.systems.length - 1)]

  return (
    <div className="flex flex-col gap-5" data-testid="floor-piping-panel">
      <Card title="Floor piping">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2 text-neutral-400">
            Level
            <select
              className="bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1 text-xs text-neutral-200"
              data-testid="floor-level-select"
              value={level.id}
              onChange={(e) => {
                setLevelSel(e.target.value)
                setSysSel(0)
              }}
            >
              {levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-neutral-400">
            System
            <select
              className="bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1 text-xs text-neutral-200"
              data-testid="floor-system-select"
              value={Math.min(sysSel, Math.max(0, fp.systems.length - 1))}
              onChange={(e) => setSysSel(Number(e.target.value))}
            >
              {fp.systems.map((s, i) => (
                <option key={s.systemId} value={i}>
                  {systemName(level, s)}
                </option>
              ))}
            </select>
          </label>
          {stale && (
            <span
              className="text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2 py-1 text-[11px]"
              data-testid="floor-piping-stale"
            >
              Stale — finish the floor again to regenerate.
            </span>
          )}
        </div>
      </Card>
      {!sys ? (
        <Card title="No sprinkler system">
          <div className="text-xs text-neutral-500">
            This level has no sprinkler system with heads.
          </div>
        </Card>
      ) : (
        <SystemResult level={level} sys={sys} />
      )}
    </div>
  )
}

const SystemResult: React.FC<{ level: Level; sys: FloorSystemPiping }> = ({ level, sys }) => {
  const c = sys.calc
  const labels = useMemo(() => {
    const byId = new Map(sys.nodes.map((n) => [n.id, n.label]))
    return sys.remoteArea.headIds.map((id) => byId.get(id) ?? id)
  }, [sys])
  return (
    <>
      <div
        className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3"
        data-testid="floor-piping-summary"
      >
        <Tile
          label="Demand at floor valve"
          value={`${f(c.flowAtFvGpm, 0)} gpm @ ${f(c.pressureAtFvPsi, 1)} psi`}
          testId="floor-tile-demand"
        />
        <Tile label="Target" value={`${f(c.targetPsi, 0)} psi`} testId="floor-tile-target" />
        <Tile
          label="Result"
          value={<StatusChip status={c.passes ? 'pass' : 'fail'} />}
          sub={c.passes ? undefined : `short by ${f(c.pressureAtFvPsi - c.targetPsi, 1)} psi`}
          testId="floor-tile-result"
        />
        <Tile label="Segments upsized" value={c.upsized.length} testId="floor-tile-upsized" />
        <Tile
          label="Governing hazard"
          value={HAZARD_DESIGN[c.hazard]?.label ?? c.hazard}
          sub={`${f(c.densityGpmFt2, 2)} gpm/ft² over ${f(c.designAreaFt2, 0)} ft²`}
          testId="floor-tile-hazard"
        />
        <Tile label="Flowing heads" value={c.flowingHeads} testId="floor-tile-heads" />
      </div>
      <Card title="Calculation">
        <KV
          rows={[
            ['Remote head pressure', `${f(c.remoteHeadPressurePsi, 1)} psi`],
            ['Minimum head flow', `${f(c.minHeadFlowGpm, 1)} gpm`],
            ['Remote area', `${f(sys.remoteArea.areaFt2, 0)} ft²`],
            ['Level', level.name]
          ]}
        />
        {sys.checks.map((k) => (
          <div key={k.id} className="flex items-start gap-2 text-[11px] text-neutral-400">
            <StatusChip status={k.status} />
            <span>
              <strong className="text-neutral-200">{k.title}.</strong> {k.detail}{' '}
              <span className="text-orange-400/80 font-mono">{k.reference}</span>
            </span>
          </div>
        ))}
      </Card>
      <Card title="Hydraulic node calculation - remote head to floor valve">
        <div data-testid="floor-node-table">
          <Table head={nodeHead} rows={c.rows.map(nodeRow)} dense />
        </div>
      </Card>
      <Card title={`Remote area heads (${labels.length})`}>
        <div className="flex flex-wrap gap-1.5" data-testid="floor-remote-heads">
          {labels.map((l) => (
            <span
              key={l}
              className="px-2 py-0.5 rounded-lg bg-neutral-950 border border-neutral-800 text-[10px] font-mono text-neutral-300"
            >
              {l}
            </span>
          ))}
        </div>
      </Card>
    </>
  )
}

interface FloorCheckRow extends DesignCheck {
  key: string
}

/** Floor checks grouped by level: the generated hydraulics, head violations and stale piping. */
export const FloorChecksSection: React.FC = () => {
  const project = useFireProjectStore((s) => s.project)
  const groups = useMemo(() => {
    const out: { level: Level; rows: FloorCheckRow[] }[] = []
    for (const level of project.levels) {
      if (level.typicalOf !== null) continue
      const rows: FloorCheckRow[] = []
      try {
        const rl = resolveLevel(project, level.id)
        const mpu = rl.drawing?.metresPerUnit ?? 0.001
        for (const room of rl.rooms) {
          if (room.protection !== 'sprinkler') continue
          const sys = room.systemId ? rl.systems.find((s) => s.id === room.systemId) : undefined
          const type: SprinklerSystemKind | null =
            sys && sys.kind === 'sprinkler' ? sys.systemType : null
          const viol = checkRoomHeads(
            room,
            room.sprinklers,
            mpu,
            headRulesFor(room, type, project.settings)
          )
          for (const v of viol) {
            rows.push({
              key: `${room.id}-${v.code}-${rows.length}`,
              id: v.code,
              title: `${room.name}: ${v.code}`,
              reference: v.reference,
              status: 'fail',
              detail: v.detail
            })
          }
        }
      } catch {
        // level without a usable drawing: no head checks
      }
      const fp = level.generated.floorPiping
      if (fp) {
        if (level.generated.stale) {
          rows.push({
            key: `${level.id}-stale`,
            id: 'floor-piping-stale',
            title: 'Floor piping is stale',
            reference: 'NFPA 13-2019 §28.2',
            status: 'warn',
            detail:
              'The level was reopened after Floor finished. Finish the floor again to regenerate the piping.'
          })
        }
        for (const s of fp.systems) {
          const name = level.systems.find((x) => x.id === s.systemId)?.name ?? 'Sprinkler system'
          for (const k of s.checks)
            rows.push({
              ...k,
              key: `${level.id}-${s.systemId}-${k.id}`,
              title: `${name}: ${k.title}`
            })
        }
      }
      if (rows.length > 0) out.push({ level, rows })
    }
    return out
  }, [project])

  if (groups.length === 0) return null
  return (
    <Card title="Floor sprinkler checks by level">
      <div className="flex flex-col gap-4" data-testid="floor-checks">
        {groups.map((g) => (
          <div
            key={g.level.id}
            className="flex flex-col gap-1"
            data-testid={`floor-checks-${g.level.id}`}
          >
            <div className="text-[11px] font-bold text-neutral-300 uppercase tracking-wide">
              {g.level.name}
            </div>
            <div className="flex flex-col divide-y divide-neutral-850">
              {g.rows.map((c) => (
                <div key={c.key} className="py-2 flex gap-3 items-start">
                  <div className="pt-0.5 w-16 shrink-0">
                    <StatusChip status={c.status} />
                  </div>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <div className="text-xs font-semibold text-neutral-200">{c.title}</div>
                    <div className="text-[10px] text-orange-400/80 font-mono">{c.reference}</div>
                    <div className="text-[11px] text-neutral-400 leading-relaxed">{c.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
