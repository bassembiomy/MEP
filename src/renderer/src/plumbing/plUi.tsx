import React from 'react'

export const input = 'bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1.5 text-xs text-neutral-200 focus:border-cyan-600 focus:outline-none'
export const card = 'bg-neutral-900/60 border border-neutral-800 rounded-2xl p-4'
export const btn = 'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-neutral-300 bg-neutral-950 border border-neutral-800 hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-default'

/** Number field that is applied when the user leaves it, within its limits. */
export const Num: React.FC<{ label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string; className?: string; bare?: boolean }> = ({ label, value, onChange, min = 0, max = 1e6, step = 1, unit, className = 'w-24', bare }) => {
  const field = (
    <input key={value} aria-label={label} type="number" min={min} max={max} step={step} defaultValue={Math.round(value * 1000) / 1000}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={(e) => {
        const v = parseFloat(e.target.value)
        const ok = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : value
        e.target.value = String(Math.round(ok * 1000) / 1000)
        if (Math.abs(ok - value) > 1e-3) onChange(ok)
      }} className={`${input} ${className}`} />
  )
  if (bare) return field
  return <label className="flex flex-col gap-1 text-[11px] text-neutral-400">{label}{unit ? `, ${unit}` : ''}{field}</label>
}

export function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-neutral-400">
      {label}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className={input}>
        {options.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
      </select>
    </label>
  )
}

export const Text: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({ label, value, onChange }) => (
  <label className="flex flex-col gap-1 text-[11px] text-neutral-400">
    {label}
    <input key={value} defaultValue={value} onBlur={(e) => e.target.value !== value && onChange(e.target.value)} className={input} />
  </label>
)
