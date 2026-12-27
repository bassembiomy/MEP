import React from 'react'
import { Check } from 'lucide-react'

export interface TabItem<T extends string> { id: T; label: string; icon?: React.ReactNode }
/** Tabs of a workspace. They wrap to a second line instead of hiding on a small window. */
export function Tabs<T extends string>({ items, active, onPick, label }: { items: readonly TabItem<T>[]; active: T; onPick: (id: T) => void; label: string }): React.JSX.Element {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap items-end gap-x-1 border-b border-neutral-800">
      {items.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={active === t.id}
          data-testid={`tab-${t.id}`}
          onClick={() => onPick(t.id)}
          className={`flex items-center gap-1.5 px-2.5 h-9 -mb-px border-b-2 text-xs font-medium cursor-pointer whitespace-nowrap ${active === t.id ? 'border-blue-500 text-neutral-100' : 'border-transparent text-neutral-400 hover:text-neutral-200 hover:border-neutral-700'}`}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  )
}

export interface StepItem<T extends string> { id: T; title: string; info: string; done: boolean }
/** The order of work of a discipline, with what is done. */
export function Steps<T extends string>({ items, active, onPick, prefix, children }: { items: readonly StepItem<T>[]; active?: T; onPick: (id: T) => void; /** Start of the test ids. */ prefix: string; children?: React.ReactNode }): React.JSX.Element {
  return (
    <nav aria-label="Steps" className="flex flex-wrap items-center gap-2">
      {items.map((st, i) => (
        <button
          key={st.id}
          data-testid={`${prefix}-${st.id}`}
          aria-current={active === st.id ? 'step' : undefined}
          onClick={() => onPick(st.id)}
          className={`flex items-center gap-2.5 pl-2.5 pr-4 h-12 rounded-lg cursor-pointer text-left border ${active === st.id ? 'bg-blue-600/15 border-blue-600' : 'bg-neutral-900 border-neutral-800 hover:border-neutral-700'}`}
        >
          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${st.done ? 'bg-emerald-700 text-white' : active === st.id ? 'bg-blue-600 text-white' : 'bg-neutral-800 text-neutral-300'}`}>{st.done ? <Check size={12} /> : i + 1}</span>
          <span className="leading-tight">
            <span className="block text-xs font-semibold text-neutral-200">{st.title}</span>
            <span className="block text-[11px] text-neutral-400 mt-0.5">{st.info}</span>
          </span>
        </button>
      ))}
      {children}
    </nav>
  )
}
