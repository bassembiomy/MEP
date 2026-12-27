import React from 'react'
import { FIXTURES } from '../engine/plumbing/codes'
import type { FixtureType } from '../engine/plumbing/plTypes'

/** Top view of a fixture in metres, back towards the top, centre at 0,0. */
export const FixtureGlyph: React.FC<{ type: FixtureType }> = ({ type }) => {
  const { w, d } = FIXTURES[type]
  const x = -w / 2
  const y = -d / 2
  switch (type) {
    case 'wc':
    case 'wcv':
      return <>
        {type === 'wc' && <rect x={x} y={y} width={w} height={0.18} />}
        <ellipse cx={0} cy={y + 0.42} rx={0.18} ry={0.25} />
      </>
    case 'bidet':
      return <ellipse cx={0} cy={0} rx={w / 2} ry={d / 2} />
    case 'lav':
      return <><rect x={x} y={y} width={w} height={d} rx={0.08} /><ellipse cx={0} cy={0.03} rx={w * 0.33} ry={d * 0.28} /></>
    case 'sink':
      return <><rect x={x} y={y} width={w} height={d} /><rect x={x + 0.06} y={y + 0.1} width={w * 0.45} height={d - 0.16} rx={0.04} /></>
    case 'shower':
      return <><rect x={x} y={y} width={w} height={d} /><path d={`M${x} ${y}L${-x} ${-y}M${-x} ${y}L${x} ${-y}`} /><circle r={0.05} /></>
    case 'bath':
      return <><rect x={x} y={y} width={w} height={d} /><rect x={x + 0.07} y={y + 0.07} width={w - 0.14} height={d - 0.14} rx={0.25} /></>
    case 'urinal':
      return <path d={`M${x} ${y}H${-x}V0A${w / 2} ${d / 2} 0 0 1 ${x} 0Z`} />
    case 'heater':
      return <><circle r={w / 2} /><path d="M-0.08 0.1V-0.1M0.08 0.1V-0.1M-0.08 0H0.08" /></>
    case 'fd':
    case 'gd':
    case 'rd':
      return <><circle r={Math.max(w / 2, 0.1)} /><path d={type === 'rd' ? 'M-0.12 0H0.12M0 -0.12V0.12' : 'M-0.07 -0.07L0.07 0.07M0.07 -0.07L-0.07 0.07'} /></>
    case 'hose':
      return <path d="M-0.08 -0.08H0.08L0 0.1Z" />
    default:
      return <><rect x={x} y={y} width={w} height={d} /><text textAnchor="middle" y={0.07} fontSize={0.2} stroke="none" fill="currentColor">{FIXTURES[type].tag}</text></>
  }
}
