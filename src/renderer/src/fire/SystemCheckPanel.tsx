/**
 * System Check tab (sub-project 4): the whole-system pressure check with PRV avoidance — strategy, pressure zones with
 * their series pumps, zone elements against the static limit, floor valve assemblies, drain riser, main drain and FDC.
 * NFPA 14-2019 §7.2 (pressure limits), §7.9 (zone height), §7.11 (drain riser); NFPA 13-2019 §16.11, §16.14.
 */
import React from 'react'
import { useFireProjectStore } from '../store/fireProjectStore'
import type { FireProject, Id } from '../engine/fireProtection/project/fireProjectTypes'
import type { SystemRiser } from '../engine/fireProtection/riser/riserTypes'
import { formatPipeSize } from '../engine/fireProtection/standards/pipeData'
import { Card, KV, StatusChip } from './FireResultsPanels'

const f = (v: number, d = 0): string => (Number.isFinite(v) ? v.toFixed(d) : '-')

const STRATEGY_LABEL: Record<SystemRiser['strategy'], string> = {
  'single-zone': 'Single zone',
  zoned: 'Zoned (series boosters)',
  prv: 'PRV'
}

const OUTCOME_CLS: Record<string, string> = {
  solved: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  'not-enough': 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  skipped: 'text-neutral-400 bg-neutral-800/50 border-neutral-700'
}

/** Plain table with a test id on every row (the shared Table has none). */
export const RowTable: React.FC<{
  head: string[]
  rows: { key: string; testId?: string; cells: React.ReactNode[] }[]
}> = ({ head, rows }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-[10px]">
      <thead>
        <tr className="border-b border-neutral-800 text-neutral-500 uppercase text-[9px] tracking-wide">
          {head.map((h) => (
            <th key={h} className="py-1.5 px-2 font-bold whitespace-nowrap">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.key}
            data-testid={r.testId}
            className="border-b border-neutral-850 hover:bg-neutral-850/60"
          >
            {r.cells.map((c, j) => (
              <td key={j} className="py-1.5 px-2 font-mono text-neutral-300 whitespace-nowrap">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

export const SystemCheckPanel: React.FC = () => {
  const project = useFireProjectStore((s) => s.project)
  const riser = project.generated.riser
  if (!riser) {
    return (
      <Card title="System check">
        <div className="text-xs text-neutral-500" data-testid="syscheck-empty">
          Tick Project finished to generate the system riser and pressure check.
        </div>
      </Card>
    )
  }
  return <RiserResult project={project} riser={riser} stale={project.generated.stale} />
}

const RiserResult: React.FC<{ project: FireProject; riser: SystemRiser; stale: boolean }> = ({
  project,
  riser,
  stale
}) => {
  const levelName = (id: Id): string => project.levels.find((l) => l.id === id)?.name ?? id
  let elementIdx = 0
  const elementRows = riser.zones.flatMap((z) =>
    z.elements.map((e) => {
      const i = elementIdx++
      return {
        key: `el-${i}`,
        testId: `syscheck-element-${i}`,
        cells: [
          e.levelName,
          e.kind,
          e.tag,
          `${f(e.elevationM, 1)} m`,
          `${f(e.staticPsi)} psi`,
          `${f(e.limitPsi)} psi`,
          e.prv ? `PRV set ${f(e.prv.setPsi)} psi` : '-'
        ]
      }
    })
  )
  return (
    <div className="flex flex-col gap-5" data-testid="syscheck-panel">
      {stale && (
        <div
          className="text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 text-[11px]"
          data-testid="syscheck-stale"
        >
          Stale — the project was reopened after Project finished. Finish the project again to
          regenerate the system riser and pressure check.
        </div>
      )}
      <Card title="Pressure strategy">
        <div className="flex items-center gap-3">
          <span
            className="px-3 py-1 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-bold text-neutral-100 font-mono"
            data-testid="syscheck-strategy"
          >
            {STRATEGY_LABEL[riser.strategy]} ({riser.strategy})
          </span>
          <span className="text-[11px] text-neutral-500">
            Pump chain elevation {f(riser.pumpCLElevationM, 1)} m; suction static{' '}
            {f(riser.suction.maxStaticPsi)} psi
          </span>
        </div>
        <div className="flex flex-col gap-2" data-testid="syscheck-steps">
          {riser.steps.map((s) => (
            <div key={s.step} className="flex items-start gap-2 text-[11px] text-neutral-400">
              <span
                className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold uppercase shrink-0 ${OUTCOME_CLS[s.outcome] ?? ''}`}
              >
                {s.outcome}
              </span>
              <span>
                <strong className="text-neutral-200">
                  Step {s.step}: {s.title}.
                </strong>{' '}
                {s.detail}
              </span>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Pressure zones">
        <RowTable
          head={[
            'Zone',
            'Levels',
            'Pump',
            'Rated net',
            'Churn',
            'Demand',
            'Max static',
            'Height',
            'Express riser'
          ]}
          rows={riser.zones.map((z, i) => ({
            key: `zone-${i}`,
            testId: `syscheck-zone-${i}`,
            cells: [
              z.name,
              z.levelIds.map(levelName).join(', '),
              z.pump.tag,
              `${f(z.pump.ratedNetPressurePsi)} psi @ ${f(z.pump.ratedFlowGpm)} gpm`,
              `${f(z.pump.churnPressurePsi)} psi`,
              `${f(z.demandPsiAtPump)} psi @ ${f(z.demandFlowGpm)} gpm`,
              `${f(z.maxStaticPsi)} psi`,
              `${f(z.heightFt)} ft`,
              z.expressRiser ? 'yes' : 'no'
            ]
          }))}
        />
      </Card>
      <Card title="Hose outlets and floor valves against the static limit">
        <RowTable
          head={['Level', 'Kind', 'Tag', 'Elevation', 'Static', 'Limit', 'PRV']}
          rows={elementRows}
        />
      </Card>
      <Card title="Floor valve assemblies">
        <div data-testid="syscheck-floor-valves">
          <RowTable
            head={[
              'Level',
              'System',
              'Zone',
              'Feed',
              'Test & drain',
              'Orifice K',
              'Static',
              'Demand',
              'PRV'
            ]}
            rows={riser.floorValves.map((v, i) => ({
              key: `fv-${i}`,
              testId: `syscheck-floorvalve-${i}`,
              cells: [
                v.levelName,
                v.systemName,
                v.zoneIndex,
                formatPipeSize(v.feedSizeIn),
                formatPipeSize(v.testAndDrainIn),
                f(v.testOrificeK, 1),
                `${f(v.staticPsi)} psi`,
                `${f(v.demandPsi)} psi`,
                v.prv ? `PRV set ${f(v.prv.setPsi)} psi` : '-'
              ]
            }))}
          />
        </div>
      </Card>
      <Card title="Drain riser, main drain and FDC">
        <div data-testid="syscheck-drains">
          <KV
            rows={[
              [
                'Drain riser',
                `${formatPipeSize(riser.drainRiser.sizeIn)} in stair ${riser.drainRiser.stairTag}`
              ],
              ['Main drain', formatPipeSize(riser.mainDrainIn)],
              [
                'FDC',
                riser.fdc
                  ? `${riser.fdc.inlets} × ${formatPipeSize(riser.fdc.inletSizeIn)} inlets, ${formatPipeSize(riser.fdc.pipeSizeIn)} pipe`
                  : 'none'
              ]
            ]}
          />
        </div>
      </Card>
      <Card title="System checks">
        <div className="flex flex-col divide-y divide-neutral-850" data-testid="syscheck-checks">
          {riser.checks.map((c) => (
            <div key={c.id} className="py-2 flex gap-3 items-start">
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
      </Card>
    </div>
  )
}
