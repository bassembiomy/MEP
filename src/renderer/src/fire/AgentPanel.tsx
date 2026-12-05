/**
 * Agents tab (sub-project 5): FM-200 (NFPA 2001-2018) and CO2 (NFPA 12-2018) total flooding designs, one row per room,
 * with the room's checks in an expandable section.
 */
import React, { useMemo, useState } from 'react'
import { useFireProjectStore } from '../store/fireProjectStore'
import { projectAgentDesigns } from '../engine/fireProtection/agent/agentDesign'
import type { CheckStatus } from '../engine/fireProtection/fpTypes'
import type { AgentRoomDesign } from '../engine/fireProtection/agent/agentTypes'
import { Card, StatusChip } from './FireResultsPanels'
import { RowTable } from './SystemCheckPanel'

const f = (v: number, d = 1): string => (Number.isFinite(v) ? v.toFixed(d) : '-')

function worstStatus(d: AgentRoomDesign): CheckStatus {
  if (d.checks.some((c) => c.status === 'fail')) return 'fail'
  if (d.checks.some((c) => c.status === 'warn')) return 'warn'
  return 'pass'
}

export const AgentPanel: React.FC = () => {
  const project = useFireProjectStore((s) => s.project)
  const [open, setOpen] = useState<number | null>(null)
  const designs = useMemo((): AgentRoomDesign[] => {
    try {
      return projectAgentDesigns(project)
    } catch {
      return []
    }
  }, [project])

  if (designs.length === 0) {
    return (
      <Card title="Gaseous agent systems">
        <div className="text-xs text-neutral-500" data-testid="agent-empty">
          Finish a level with FM-200 or CO2 rooms to design them.
        </div>
      </Card>
    )
  }
  const sel = open !== null ? designs[open] : undefined
  return (
    <div className="flex flex-col gap-5" data-testid="agent-panel">
      <Card title="Gaseous agent systems (FM-200 NFPA 2001, CO2 NFPA 12)">
        <div
          className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2"
          data-testid="agent-warning"
        >
          Final pipe sizes, nozzle orifices and discharge time must be verified with the
          manufacturer&apos;s listed flow calculation.
        </div>
        <RowTable
          head={[
            'Level',
            'Room',
            'Agent',
            'Hazard',
            'Volume',
            'Conc.',
            'Cmax',
            'Required / supplied',
            'Cylinders',
            'Nozzles',
            'Discharge',
            'Status',
            ''
          ]}
          rows={designs.map((d, i) => ({
            key: `${d.levelId}-${d.roomId}`,
            testId: `agent-room-${i}`,
            cells: [
              d.levelName,
              d.roomName,
              d.agent === 'fm200' ? 'FM-200' : 'CO2',
              d.hazardText,
              `${f(d.volumeM3)} m³`,
              `${d.designConcentrationPct.toFixed(2)} %`,
              `${d.maxConcentrationPct.toFixed(2)} %`,
              `${f(d.agentMassKg)} / ${f(d.suppliedMassKg)} kg`,
              d.cylinders.label,
              d.nozzles.length,
              `${f(d.dischargeTimeS, 0)} s`,
              <StatusChip key="s" status={worstStatus(d)} />,
              <button
                key="b"
                type="button"
                data-testid={`agent-toggle-${i}`}
                className="text-[10px] font-bold text-orange-400 cursor-pointer"
                onClick={() => setOpen(open === i ? null : i)}
              >
                {open === i ? 'Hide checks' : 'Checks'}
              </button>
            ]
          }))}
        />
      </Card>
      {sel && (
        <Card title={`Checks - ${sel.levelName} / ${sel.roomName}`}>
          <div className="flex flex-col divide-y divide-neutral-850" data-testid="agent-checks">
            {sel.checks.map((c) => (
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
      )}
    </div>
  )
}
