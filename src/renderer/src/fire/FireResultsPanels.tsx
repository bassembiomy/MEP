import React, { useMemo, useState } from 'react'
import { CheckCircle2, AlertTriangle, XCircle, Download } from 'lucide-react'
import type {
  CheckStatus,
  DesignCheck,
  FireDesignResult,
  HydraulicNodeRow
} from '../engine/fireProtection/fpTypes'
import { buildFireCalcReport } from '../engine/fireProtection/report'
import { formatPipeSize } from '../engine/fireProtection/standards/pipeData'
import { gpmToLpm, psiToBar } from '../engine/fireProtection/hydraulics'
import { PumpCurveChart } from './PumpCurveChart'
import { downloadText, safeFileName } from './download'
import { useFireProjectStore } from '../store/fireProjectStore'
import { projectAgentDesigns } from '../engine/fireProtection/agent/agentDesign'
import { combinedChecks, freshRiser } from './combinedChecks'
import { allZoneAssemblyChecksByLevel } from '../engine/fireProtection/floor/zoneAssembly'
import {
  extinguisherCoverage,
  levelExtinguishers
} from '../engine/fireProtection/floor/extinguisherLayout'
import type { Id } from '../engine/fireProtection/project/fireProjectTypes'

type R = { result: FireDesignResult }

export const Card: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children
}) => (
  <div className="bg-neutral-900 border border-neutral-850 p-5 rounded-2xl flex flex-col gap-3 shadow-xl">
    <div className="text-xs font-bold text-neutral-300 uppercase tracking-wider">{title}</div>
    {children}
  </div>
)

export const KV: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => (
  <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 text-xs">
    {rows.map(([k, v]) => (
      <React.Fragment key={k}>
        <dt className="text-neutral-500">{k}</dt>
        <dd className="text-neutral-200 font-mono text-right">{v}</dd>
      </React.Fragment>
    ))}
  </dl>
)

export const Table: React.FC<{
  head: string[]
  rows: React.ReactNode[][]
  dense?: boolean
  rowCls?: (i: number) => string
}> = ({ head, rows, dense, rowCls }) => (
  <div className="overflow-x-auto">
    <table className={`w-full text-left ${dense ? 'text-[10px]' : 'text-xs'}`}>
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
        {rows.map((r, i) => (
          <tr
            key={i}
            className={`border-b border-neutral-850 hover:bg-neutral-850/60 ${rowCls ? rowCls(i) : ''}`}
          >
            {r.map((c, j) => (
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

const f = (v: number | undefined, d = 1): string =>
  v === undefined || !Number.isFinite(v) ? '-' : v.toFixed(d)

// ───────────────────────── Hydraulic calc ─────────────────────────

export const nodeHead = [
  'From',
  'To',
  'Description',
  'K',
  'q gpm',
  'Q gpm',
  'Size',
  'ID in',
  'C',
  'L ft',
  'Fittings',
  'Eq ft',
  'Ltot ft',
  'Pf/ft',
  'Pf psi',
  'Pe psi',
  'Pt start',
  'Pt end',
  'v fps'
]
export const nodeRow = (r: HydraulicNodeRow): React.ReactNode[] => [
  r.fromNode,
  r.toNode,
  r.description,
  f(r.kFactor, 1),
  f(r.flowAddedGpm, 1),
  f(r.totalFlowGpm, 1),
  f(r.nominalIn, 2),
  f(r.idIn, 3),
  f(r.c, 0),
  f(r.lengthFt, 1),
  r.fittingsDesc || '-',
  f(r.fittingsEqFt, 1),
  f(r.totalLengthFt, 1),
  f(r.pfPerFt, 4),
  f(r.pfPsi, 2),
  f(r.pePsi, 2),
  f(r.ptStartPsi, 2),
  f(r.ptEndPsi, 2),
  f(r.velocityFps, 1)
]

export const HydraulicCalcPanel: React.FC<R> = ({ result }) => {
  const d = result.demand
  const s = d.sprinkler
  return (
    <div className="flex flex-col gap-5">
      <Card title="Demand summary">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <KV
            rows={[
              ['Density', `${f(s.densityGpmFt2, 3)} gpm/ft²`],
              ['Design area', `${f(s.designAreaFt2, 0)} ft²`],
              ['Coverage / spacing', `${f(s.coverageFt2, 0)} ft² / ${f(s.spacingFt, 1)} ft`],
              ['Sprinklers in area', s.sprinklersInArea],
              ['Branch lines x heads', `${s.branchLines} x ${s.headsPerBranch}`],
              ['Remote head pressure', `${f(s.remoteHeadPressurePsi, 1)} psi`]
            ]}
          />
          <KV
            rows={[
              ['Sprinkler flow', `${f(s.sprinklerFlowGpm, 0)} gpm`],
              ['Sprinkler @ pump discharge', `${f(s.pressureAtPumpDischargePsi, 1)} psi`],
              ['Inside hose', `${f(d.hoseAllowanceInsideGpm, 0)} gpm`],
              ['Total hose allowance', `${f(d.hoseAllowanceTotalGpm, 0)} gpm`],
              ['Duration', `${f(d.durationMin, 0)} min`],
              [
                'Required storage',
                `${f(d.requiredStorageGal, 0)} gal (${f(result.tank.requiredEffectiveM3, 0)} m³)`
              ]
            ]}
          />
          <KV
            rows={[
              ['Standpipe', d.standpipe.applicable ? 'Applicable' : 'N/A'],
              ['Standpipe flow', `${f(d.standpipe.flowGpm, 0)} gpm`],
              ['Standpipe residual', `${f(d.standpipe.residualPressurePsi, 0)} psi`],
              ['Standpipe @ pump discharge', `${f(d.standpipe.pressureAtPumpDischargePsi, 1)} psi`],
              ['Governing case', d.governingCase],
              [
                'Pump demand',
                <span key="pd" className="text-orange-400 font-bold">
                  {f(d.pumpDemandFlowGpm, 0)} gpm @ {f(d.pumpDemandPressurePsi, 1)} psi
                </span>
              ]
            ]}
          />
        </div>
      </Card>
      <Card title="Hydraulic node calculation - sprinkler path to pump discharge">
        <Table head={nodeHead} rows={s.rows.map(nodeRow)} dense />
      </Card>
    </div>
  )
}

// ───────────────────────── Standpipe (NFPA 14) ─────────────────────────

export const StandpipePanel: React.FC<R> = ({ result }) => {
  const sp = result.standpipe
  if (!sp) {
    return (
      <Card title="Standpipe system (NFPA 14)">
        <div className="text-xs text-neutral-400">
          No detailed standpipe design. Enable{' '}
          <strong>Detailed floor-by-floor standpipe design</strong> under{' '}
          <em>Building &amp; Floors</em> in the input panel to enter the floors and standpipe
          locations and calculate every riser node-to-node.
        </div>
      </Card>
    )
  }
  const gov = sp.risers.find((r) => r.tag === sp.governingRiserTag)
  const q = sp.demandFlowGpm
  const p = sp.pressureAtPumpDischargePsi
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <Card title="Design basis">
          <KV
            rows={[
              [
                'Governing riser',
                <span key="g" className="text-orange-400 font-bold">
                  {sp.governingRiserTag}
                </span>
              ],
              [
                'Q @ P at pump',
                <span key="q" className="text-orange-400 font-bold">
                  {f(q, 0)} gpm @ {f(p, 1)} psi
                </span>
              ],
              ['', `${f(gpmToLpm(q), 0)} L/min @ ${f(psiToBar(p), 1)} bar`],
              ['System', `${sp.systemType}${sp.combined ? ' (combined)' : ''}`],
              ['Class', sp.standpipeClass],
              ['Top outlet residual', `${f(sp.topOutletResidualPsi, 0)} psi`]
            ]}
          />
        </Card>
        <Card title="Pipe sizes & building">
          <KV
            rows={[
              [
                'Riser size',
                `${formatPipeSize(sp.riserSizeIn)} (min ${formatPipeSize(sp.minRiserSizeIn)})`
              ],
              ['Supply main', formatPipeSize(sp.supplyMainSizeIn)],
              [
                'Building height (above FD access)',
                `${f(sp.buildingHeightFt, 1)} ft / ${f(sp.buildingHeightFt * 0.3048, 1)} m`
              ],
              ['High-rise (> 75 ft)', sp.highRise ? 'Yes' : 'No'],
              ['Pump centre-line', `${f(sp.pumpCLElevationM, 2)} m`],
              ['Hose valve height', `${f(sp.hoseValveHeightMm, 0)} mm`]
            ]}
          />
        </Card>
        <Card title="FDC & drains">
          <KV
            rows={[
              ['FDC inlets', `${sp.fdc.inlets} x ${formatPipeSize(sp.fdc.inletSizeIn)}`],
              ['FDC pipe', formatPipeSize(sp.fdc.pipeSizeIn)],
              ['FDC height above grade', `${f(sp.fdc.heightAboveGradeMm, 0)} mm`],
              ['Hydrant distance', `${f(sp.fdc.distanceToHydrantM, 1)} m`],
              ['Drain riser', sp.drainRiserIn ? formatPipeSize(sp.drainRiserIn) : 'Not required'],
              ['Main drain', formatPipeSize(sp.mainDrainIn)]
            ]}
          />
        </Card>
      </div>

      {sp.risers.map((r) => (
        <Card
          key={r.tag}
          title={`${r.tag} - ${r.location} (${formatPipeSize(r.sizeIn)} riser${r.tag === sp.governingRiserTag ? ', governing' : ''})`}
        >
          <div className="text-[10px] text-neutral-500 font-mono">
            Base {f(r.bottomElevationM, 2)} m · top outlet {f(r.topElevationM, 2)} m · run to pump{' '}
            {f(r.horizontalRunToPumpM, 1)} m · required at pump {f(r.requiredPressureAtPumpPsi, 1)}{' '}
            psi ({f(psiToBar(r.requiredPressureAtPumpPsi), 1)} bar)
            {r.floorControlValveFloors.length > 0 &&
              ` · floor control valves on ${r.floorControlValveFloors.length} floors`}
          </div>
          <Table
            dense
            head={[
              'Floor',
              'FFL m',
              'Outlet el. m',
              'Size',
              'Flowing gpm',
              'Static psi',
              'Residual psi',
              'PRV',
              'PRV set psi'
            ]}
            rows={[...r.outlets]
              .reverse()
              .map((o) => [
                o.isRoofOutlet ? `${o.floorName} (roof)` : o.floorName,
                f(o.elevationM - sp.hoseValveHeightMm / 1000, 2),
                f(o.elevationM, 2),
                formatPipeSize(o.sizeIn),
                o.flowing ? f(o.flowGpm, 0) : '-',
                f(o.staticPsi, 1),
                f(o.residualPsi, 1),
                o.prvRequired ? 'Yes' : '-',
                o.prvSetPsi !== null ? f(o.prvSetPsi, 0) : '-'
              ])}
            rowCls={(i) => {
              const o = [...r.outlets].reverse()[i]
              if (o.prvRequired) return 'bg-amber-500/10 text-amber-300'
              if (o.flowing) return 'bg-sky-500/10'
              return ''
            }}
          />
        </Card>
      ))}
      {gov && (
        <div className="text-[10px] text-neutral-600 -mt-3">
          Amber rows need a pressure-regulating device; blue rows are the flowing outlets of the
          hydraulic design (top of the floors listed first).
        </div>
      )}

      <Card title={`Hydraulic node calculation - ${sp.governingRiserTag} to pump discharge`}>
        <Table head={nodeHead} rows={sp.rows.map(nodeRow)} dense />
      </Card>

      <Card title="Standpipe checks">
        <div className="flex flex-col divide-y divide-neutral-850">
          {sp.checks.length === 0 && (
            <div className="text-xs text-neutral-500 py-2">No checks.</div>
          )}
          {sp.checks.map((c) => (
            <div key={c.id} className="py-2.5 flex gap-3 items-start">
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

// ───────────────────────── Pumps ─────────────────────────

export const PumpsPanel: React.FC<R> = ({ result }) => {
  const { pumps, demand } = result
  const sp = pumps.setpoints
  return (
    <div className="flex flex-col gap-5">
      <Card title="Pump schedule">
        <Table
          head={[
            'Tag',
            'Driver',
            'Role',
            'Type',
            'Rated flow',
            'Rated pressure',
            'RPM',
            'Churn psi',
            '150 % psi',
            'Max BHP',
            'Driver',
            'Suction / Discharge',
            'Relief'
          ]}
          rows={[
            ...pumps.mainPumps.map((p) => [
              p.tag,
              p.driver,
              p.role,
              p.pumpType,
              `${f(p.ratedFlowGpm, 0)} gpm / ${f(gpmToLpm(p.ratedFlowGpm), 0)} L/min`,
              `${f(p.ratedNetPressurePsi, 0)} psi / ${f(psiToBar(p.ratedNetPressurePsi), 1)} bar`,
              f(p.speedRpm, 0),
              f(p.churnPressurePsi, 1),
              f(p.pressureAt150Psi, 1),
              f(p.maxBhp, 1),
              `${f(p.driverHp, 0)} HP / ${f(p.driverKw, 0)} kW${p.dieselDeratePercent ? ` (derate ${f(p.dieselDeratePercent, 1)} %)` : ''}`,
              `${formatPipeSize(p.sizes.suctionIn)} / ${formatPipeSize(p.sizes.dischargeIn)}`,
              p.circulationReliefIn ? formatPipeSize(p.circulationReliefIn) : 'n/a'
            ]),
            [
              pumps.jockey.tag,
              'electric',
              'jockey',
              '-',
              `${f(pumps.jockey.ratedFlowGpm, 0)} gpm`,
              `${f(pumps.jockey.ratedNetPressurePsi, 0)} psi`,
              '-',
              '-',
              '-',
              '-',
              `${f(pumps.jockey.motorHp, 1)} HP`,
              formatPipeSize(pumps.jockey.pipeSizeIn),
              '-'
            ]
          ]}
        />
      </Card>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card title="Pressure setpoints and system limits">
          <KV
            rows={[
              ['Jockey stop', `${f(sp.jockeyStopPsi, 1)} psi`],
              ['Jockey start', `${f(sp.jockeyStartPsi, 1)} psi`],
              ['Duty pump start', `${f(sp.dutyStartPsi, 1)} psi`],
              ['Standby pump start', `${f(sp.standbyStartPsi, 1)} psi`],
              [
                'Min run timer (electric / diesel)',
                `${sp.minRunTimerElectricMin} / ${sp.minRunTimerDieselMin} min`
              ],
              ['Min suction @ 150 %', `${f(pumps.suctionPressureMinPsi, 1)} psi`],
              ['Max static suction', `${f(pumps.maxStaticSuctionPsi, 1)} psi`],
              ['Suction velocity @ 150 %', `${f(pumps.suctionVelocityAt150Fps, 1)} fps`],
              [
                'Max system pressure',
                `${f(pumps.maxSystemPressurePsi, 1)} psi (${f(psiToBar(pumps.maxSystemPressurePsi), 1)} bar)`
              ],
              [
                'Test header',
                `${formatPipeSize(pumps.testHeaderIn)}, ${pumps.testHeaderHoseValves} hose valves`
              ],
              ['Flow meter', formatPipeSize(pumps.flowMeterIn)]
            ]}
          />
        </Card>
        <Card title="Pressure relief valve">
          <KV
            rows={[
              ['Required', pumps.mainReliefValve.required ? 'Yes' : 'No'],
              ['Valve size', formatPipeSize(pumps.mainReliefValve.sizeIn)],
              ['Discharge size', formatPipeSize(pumps.mainReliefValve.dischargeIn)],
              ['Set pressure', `${f(pumps.mainReliefValve.setPressurePsi, 1)} psi`]
            ]}
          />
          <p className="text-[11px] text-neutral-500 leading-relaxed">
            {pumps.mainReliefValve.reason}
          </p>
        </Card>
      </div>
      <Card title="Controllers">
        <Table
          head={['Tag', 'Kind', 'Description', 'Starting', 'Listing', 'W x D x H (mm)', 'Mounting']}
          rows={[
            ...pumps.mainPumps.map((p) => p.controller),
            pumps.jockey.controller,
            ...result.boosters.flatMap((b) => [
              ...b.pumps.map((p) => p.controller),
              b.jockey.controller
            ])
          ].map((c) => [
            c.tag,
            c.kind,
            c.description,
            c.startingMethod ?? '-',
            c.listing,
            `${c.widthMm} x ${c.depthMm} x ${c.heightMm}`,
            c.mounting
          ])}
        />
      </Card>
      {result.boosters.map((b) => (
        <div
          key={b.zoneIndex}
          data-testid={`booster-set-${b.zoneIndex}`}
          className="flex flex-col gap-5"
        >
          <Card title={`Booster pump set - zone ${b.zoneIndex} (${b.zoneName})`}>
            <Table
              head={[
                'Tag',
                'Role',
                'Rated',
                'Net psi',
                'Churn psi',
                '150 % psi',
                'Driver',
                'Suction / Discharge',
                'Controller',
                'Start psi'
              ]}
              rows={[
                ...b.pumps.map((p, i) => [
                  p.tag,
                  p.role,
                  `${f(p.ratedFlowGpm, 0)} gpm`,
                  f(p.ratedNetPressurePsi, 0),
                  f(p.churnPressurePsi, 1),
                  f(p.pressureAt150Psi, 1),
                  `${p.driverHp} HP / ${f(p.driverKw, 1)} kW`,
                  `${formatPipeSize(p.sizes.suctionIn)} / ${formatPipeSize(p.sizes.dischargeIn)}`,
                  p.controller.tag,
                  f(i === 0 ? b.setpoints.dutyStartPsi : b.setpoints.standbyStartPsi, 0)
                ]),
                [
                  b.jockey.tag,
                  'zone jockey',
                  `${f(b.jockey.ratedFlowGpm, 0)} gpm`,
                  f(b.jockey.ratedNetPressurePsi, 0),
                  '-',
                  '-',
                  `${f(b.jockey.motorHp, 1)} HP`,
                  formatPipeSize(b.jockey.pipeSizeIn),
                  b.jockey.controller.tag,
                  `${f(b.setpoints.jockeyStartPsi, 0)} / stop ${f(b.setpoints.jockeyStopPsi, 0)}`
                ]
              ]}
            />
            <KV
              rows={[
                [
                  'Suction at rated / 150 % flow',
                  `${f(b.suctionPressureAtRatedPsi, 1)} / ${f(b.suctionPressureAt150Psi, 1)} psi`
                ],
                [
                  'Max suction / discharge static',
                  `${f(b.maxSuctionStaticPsi, 1)} / ${f(b.maxDischargeStaticPsi, 1)} psi`
                ],
                [
                  `Bypass BYP-Z${b.zoneIndex} / zone main`,
                  `${formatPipeSize(b.bypassSizeIn)} / ${formatPipeSize(b.zoneMainSizeIn)}`
                ]
              ]}
            />
            <div className="flex flex-col divide-y divide-neutral-850">
              {b.checks.map((c) => (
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
          {b.pumps.slice(0, 1).map((p) => (
            <PumpCurveChart
              key={p.tag}
              pump={p}
              demandFlowGpm={p.ratedFlowGpm}
              demandPressurePsi={p.ratedNetPressurePsi}
            />
          ))}
        </div>
      ))}
      {pumps.mainPumps.map((p) => (
        <PumpCurveChart
          key={p.tag}
          pump={p}
          demandFlowGpm={demand.pumpDemandFlowGpm}
          demandPressurePsi={demand.pumpDemandPressurePsi}
        />
      ))}
    </div>
  )
}

// ───────────────────────── Tank ─────────────────────────

const FitLine: React.FC<{ testId: string; fits: boolean; text: string }> = ({
  testId,
  fits,
  text
}) => (
  <div
    data-testid={testId}
    className={`xl:col-span-2 text-xs rounded-xl border px-3 py-2 ${
      fits
        ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
        : 'text-red-400 bg-red-500/10 border-red-500/30'
    }`}
  >
    {text}
  </div>
)

export const TankPanel: React.FC<R> = ({ result }) => {
  const t = result.tank
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {t.fit.given && (
        <FitLine
          testId="tank-panel-fit"
          fits={t.fit.fits}
          text={
            t.fit.fits
              ? `Fits the drawn tank space (effective depth ${f(t.fit.requiredEffectiveDepthM, 2)} m of max ${f(t.fit.maxEffectiveDepthM, 2)} m). ${t.materialReason}`
              : `Does not fit the drawn tank space: needs at least ${f(t.fit.minFootprintM2, 1)} m² at ${f(t.fit.maxEffectiveDepthM, 2)} m effective depth.`
          }
        />
      )}
      <Card title="Tank dimensions">
        <KV
          rows={[
            ['Material / placement', `${t.material} / ${t.placement}`],
            [
              'Required effective volume',
              `${f(t.requiredEffectiveM3, 1)} m³ (${f(t.requiredEffectiveGal, 0)} gal)`
            ],
            ['Provided effective volume', `${f(t.providedEffectiveM3, 1)} m³`],
            ['Compartments', t.compartments],
            ['Internal L x W', `${f(t.internalLengthM, 2)} x ${f(t.internalWidthM, 2)} m`],
            ['Effective depth', `${f(t.effectiveDepthM, 2)} m`],
            ['Total internal height', `${f(t.totalInternalHeightM, 2)} m`],
            ['Freeboard', `${f(t.freeboardM, 2)} m`],
            ['Overflow above effective', `${f(t.overflowAboveEffectiveM, 2)} m`],
            [
              'Wall / floor / roof',
              `${t.wallThicknessMm} / ${t.floorThicknessMm} / ${t.roofThicknessMm} mm`
            ],
            ['Refill time', `${f(t.refillHours, 1)} h`]
          ]}
        />
      </Card>
      <Card title="Water levels (above tank floor)">
        <KV
          rows={[
            ['Low water level', `${f(t.levels.lowWaterM, 2)} m`],
            ['Effective top', `${f(t.levels.effectiveTopM, 2)} m`],
            ['Overflow', `${f(t.levels.overflowM, 2)} m`],
            ['Top water level', `${f(t.levels.topWaterM, 2)} m`],
            ['Roof soffit', `${f(t.levels.roofSoffitM, 2)} m`]
          ]}
        />
      </Card>
      <Card title="Suction sump and vortex plate">
        <KV
          rows={[
            [
              'Suction pipe',
              `${formatPipeSize(t.sump.suctionPipeIn)} (OD ${f(t.sump.suctionPipeOdMm, 0)} mm)`
            ],
            ['Vortex plate', `${f(t.sump.vortexPlateMm, 0)} mm square`],
            ['Inlet above sump floor', `${f(t.sump.inletAboveSumpFloorMm, 0)} mm`],
            [
              'Pit L x W x D',
              `${f(t.sump.pitLengthMm, 0)} x ${f(t.sump.pitWidthMm, 0)} x ${f(t.sump.pitDepthMm, 0)} mm`
            ],
            ['Elbow drop', `${f(t.sump.elbowDropMm, 0)} mm`],
            ['Plate centre from wall', `${f(t.sump.plateCentreFromWallMm, 0)} mm`],
            ['Suction CL below tank floor', `${f(t.sump.suctionCLBelowTankFloorMm, 0)} mm`]
          ]}
        />
      </Card>
      <Card title="Connections">
        <Table
          head={['Connection', 'Size', 'Note']}
          rows={t.connections.map((c) => [
            c.name,
            c.sizeIn > 0 ? formatPipeSize(c.sizeIn) : '-',
            c.note
          ])}
        />
      </Card>
      <div className="xl:col-span-2">
        <Card title="Material specification">
          <ul className="list-disc pl-5 text-xs text-neutral-400 flex flex-col gap-1">
            {t.materialSpec.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  )
}

// ───────────────────────── Pump room ─────────────────────────

export const PumpRoomPanel: React.FC<R> = ({ result }) => {
  const r = result.room
  const e = r.elevations
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {r.fit.given && (
        <FitLine
          testId="room-panel-fit"
          fits={r.fit.fits}
          text={
            r.fit.fits
              ? `Fits the drawn pump room (NFPA 20 minimum ${f(r.fit.minLengthMm / 1000, 2)} x ${f(r.fit.minWidthMm / 1000, 2)} m).`
              : `Does not fit the drawn pump room: minimum ${f(r.fit.minLengthMm / 1000, 2)} x ${f(r.fit.minWidthMm / 1000, 2)} m. ${r.fit.governing.join('; ')}`
          }
        />
      )}
      <Card title="Room dimensions">
        <KV
          rows={[
            ['Internal L x W', `${f(r.lengthMm / 1000, 2)} x ${f(r.widthMm / 1000, 2)} m`],
            ['Clear height', `${f(r.clearHeightMm / 1000, 2)} m`],
            ['Wall thickness', `${r.wallThicknessMm} mm`],
            ['Fire rating', `${r.fireRatingHours} h`],
            [
              'System outlet',
              `${formatPipeSize(r.systemOutlet.sizeIn)} at (${f(r.systemOutlet.x, 0)}, ${f(r.systemOutlet.y, 0)})`
            ]
          ]}
        />
      </Card>
      <Card title="Elevations (m, FFL = 0.00)">
        <KV
          rows={[
            ['Room floor', f(e.roomFloorM, 2)],
            ['Pad top', f(e.padTopM, 2)],
            ['Pump centre-line', f(e.pumpCLM, 2)],
            ['Tank floor', f(e.tankFloorM, 2)],
            ['High-level pipe', f(e.highLevelPipeM, 2)],
            ['Roof soffit', f(e.roofSoffitM, 2)]
          ]}
        />
      </Card>
      <div className="xl:col-span-2">
        <Card title="Equipment list">
          <Table
            head={['Tag', 'Kind', 'Label', 'X mm', 'Y mm', 'W mm', 'D mm', 'Pad']}
            rows={r.equipment.map((q) => [
              q.tag,
              q.kind,
              q.label,
              f(q.rect.x, 0),
              f(q.rect.y, 0),
              f(q.rect.w, 0),
              f(q.rect.h, 0),
              q.pad ? `${f(q.pad.w, 0)} x ${f(q.pad.h, 0)}` : '-'
            ])}
          />
        </Card>
      </div>
      <Card title="Drainage trench">
        <KV
          rows={[
            ['Width', `${r.trench.widthMm} mm`],
            [
              'Depth start / end',
              `${f(r.trench.depthStartMm, 0)} / ${f(r.trench.depthEndMm, 0)} mm`
            ],
            ['Slope', `${f(r.trench.slopePercent, 2)} %`],
            ['Length', `${f(r.trench.lengthMm, 0)} mm`],
            [
              'Capacity',
              `${f(r.trench.capacityGpm, 0)} gpm (${f(gpmToLpm(r.trench.capacityGpm), 0)} L/min)`
            ],
            ['Design inflow', `${f(r.trench.designInflowGpm, 0)} gpm`],
            ['Grating', r.trench.grating],
            [
              'Outlet pit',
              `${f(r.trench.outlet.pitMm, 0)} mm, drain ${formatPipeSize(r.trench.outlet.drainIn)}`
            ]
          ]}
        />
      </Card>
      <Card title="Doors and louvers">
        <Table
          head={['Item', 'Wall', 'Width mm', 'Purpose']}
          rows={[
            ...r.doors.map((d) => ['Door', d.wall, f(d.widthMm, 0), 'Access']),
            ...r.louvers.map((l) => ['Louver', l.wall, f(l.widthMm, 0), l.purpose])
          ]}
        />
      </Card>
    </div>
  )
}

// ───────────────────────── Checks ─────────────────────────

const STATUS_STYLE: Record<CheckStatus, { cls: string; icon: React.ReactNode }> = {
  pass: {
    cls: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    icon: <CheckCircle2 size={12} />
  },
  warn: {
    cls: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
    icon: <AlertTriangle size={12} />
  },
  fail: { cls: 'bg-red-500/10 text-red-400 border-red-500/30', icon: <XCircle size={12} /> }
}

export const StatusChip: React.FC<{ status: CheckStatus }> = ({ status }) => (
  <span
    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${STATUS_STYLE[status].cls}`}
  >
    {STATUS_STYLE[status].icon}
    {status}
  </span>
)

/** A check row of the Checks tab; `levelId` is set for the zone control valve assembly checks (location in that level's drawing). */
interface CheckRow extends DesignCheck {
  key: string
  levelId?: Id
}

export const ChecksPanel: React.FC<R> = ({ result }) => {
  const [filter, setFilter] = useState<CheckStatus | 'all'>('all')
  const project = useFireProjectStore((s) => s.project)
  const showPumpRoomAt = useFireProjectStore((s) => s.showPumpRoomAt)
  const showLevelAt = useFireProjectStore((s) => s.showLevelAt)
  const checks = useMemo((): CheckRow[] => {
    const rows: CheckRow[] = combinedChecks(result.checks, project)
      // the level-layout extinguisher checks are listed live below, not from the (possibly older) design result
      .filter((c) => !/^fe-(walk-travel|area-per-unit|outside-room|mounting):/.test(c.id))
      .map((c, i) => ({
      ...c,
      key: `${c.id}-${i}`,
      // agent checks are `<levelId>-<roomId>-<check id>`: their location is in that level's drawing
      levelId: c.location ? project.levels.find((l) => c.id.startsWith(`${l.id}-`))?.id : undefined
    }))
    try {
      // portable extinguisher checks of the level layout (NFPA 10-2022), one set per owner level
      for (const lvl of project.levels) {
        if (lvl.typicalOf !== null) continue
        if (!lvl.extinguisherLayout && !lvl.systems.some((s) => s.kind === 'extinguishers'))
          continue
        if (levelExtinguishers(project, lvl.id).length === 0 && !lvl.extinguisherLayout) continue
        extinguisherCoverage(project, lvl.id).checks.forEach((c, i) => {
          rows.push({
            ...c,
            key: `fe-${lvl.id}-${c.id}-${i}`,
            title: c.title.includes(lvl.name) ? c.title : `${lvl.name}: ${c.title}`,
            levelId: lvl.id
          })
        })
      }
    } catch {
      // extinguisher layout unavailable
    }
    try {
      allZoneAssemblyChecksByLevel(project).forEach(({ levelId, check }, i) => {
        const lvl = project.levels.find((l) => l.id === levelId)
        rows.push({
          ...check,
          key: `zcv-${levelId}-${check.id}-${i}`,
          title:
            lvl && !check.title.includes(lvl.name) ? `${lvl.name}: ${check.title}` : check.title,
          levelId
        })
      })
    } catch {
      // floor assemblies unavailable: the engine checks only
    }
    return rows
  }, [result.checks, project])
  const counts = useMemo(() => {
    const c = { all: checks.length, pass: 0, warn: 0, fail: 0 }
    for (const k of checks) c[k.status]++
    return c
  }, [checks])
  const shown = checks.filter((c) => filter === 'all' || c.status === filter)
  return (
    <Card title="Design checks">
      <div className="flex gap-2">
        {(['all', 'fail', 'warn', 'pass'] as const).map((k) => (
          <button
            key={k}
            onClick={() => setFilter(k)}
            className={`px-3 py-1 rounded-lg text-[11px] font-bold uppercase cursor-pointer ${
              filter === k
                ? 'bg-red-600 text-white'
                : 'bg-neutral-950 text-neutral-400 hover:text-neutral-200'
            }`}
          >
            {k} ({counts[k]})
          </button>
        ))}
      </div>
      <div className="flex flex-col divide-y divide-neutral-850">
        {shown.length === 0 && (
          <div className="text-xs text-neutral-500 py-3">No checks in this category.</div>
        )}
        {shown.map((c) => {
          const loc = c.location
          const isPr = c.id.startsWith('PR-')
          const showable = !!loc && (isPr || !!c.levelId)
          return (
            <div key={c.key} className="py-2.5 flex gap-3 items-start" data-check-id={c.id}>
              <div className="pt-0.5 w-16 shrink-0">
                <StatusChip status={c.status} />
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <div className="text-xs font-semibold text-neutral-200">{c.title}</div>
                <div className="text-[10px] text-orange-400/80 font-mono">{c.reference}</div>
                <div className="text-[11px] text-neutral-400 leading-relaxed">{c.detail}</div>
              </div>
              {showable && loc && (
                <button
                  type="button"
                  data-testid="check-show"
                  data-check={c.id}
                  title={
                    isPr
                      ? 'Open the pump room workspace at this location'
                      : 'Open the level drawing at this location'
                  }
                  onClick={() =>
                    isPr ? showPumpRoomAt(loc.x, loc.y) : showLevelAt(c.levelId!, loc.x, loc.y)
                  }
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800 text-[10px] font-bold text-neutral-300 hover:text-red-400 cursor-pointer"
                >
                  Show
                </button>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

// ───────────────────────── Report ─────────────────────────

export const ReportPanel: React.FC<R> = ({ result }) => {
  const project = useFireProjectStore((s) => s.project)
  const text = useMemo(() => {
    let agents: ReturnType<typeof projectAgentDesigns> = []
    try {
      agents = projectAgentDesigns(project)
    } catch {
      agents = []
    }
    return buildFireCalcReport(result, { riser: freshRiser(project), agents })
  }, [result, project])
  return (
    <Card title="Calculation report">
      <div>
        <button
          onClick={() =>
            downloadText(`FP_${safeFileName(result.input.projectName)}_report.txt`, text)
          }
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-gradient-to-r from-red-600 to-orange-500 text-white cursor-pointer"
        >
          <Download size={13} /> Download .txt
        </button>
      </div>
      <pre className="bg-neutral-950 border border-neutral-800 rounded-xl p-4 text-[10px] leading-snug text-neutral-300 font-mono overflow-auto max-h-[70vh] whitespace-pre">
        {text}
      </pre>
    </Card>
  )
}
