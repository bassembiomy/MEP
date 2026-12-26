import React from 'react'
import { Boxes, Droplets, FilePlus, Flame, FolderOpen, Save, Wind } from 'lucide-react'
import type { Discipline } from '../store/fireProtectionStore'

const DISCIPLINES: { id: Discipline; label: string; icon: typeof Wind; mark: string }[] = [
  { id: 'hvac', label: 'HVAC', icon: Wind, mark: 'text-sky-400' },
  { id: 'fire', label: 'Fire Fighting', icon: Flame, mark: 'text-red-400' },
  { id: 'plumbing', label: 'Plumbing', icon: Droplets, mark: 'text-teal-300' },
  { id: 'bim', label: 'BIM 3D', icon: Boxes, mark: 'text-violet-300' }
]
const action = 'flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-medium text-neutral-200 border border-neutral-800 hover:bg-neutral-800 cursor-pointer'

interface Props { discipline: Discipline; onDiscipline: (d: Discipline) => void; name: string; dirty: boolean; onNew: (() => void) | null; onSave: () => void; onOpen: () => void }

export const AppHeader: React.FC<Props> = ({ discipline, onDiscipline, name, dirty, onNew, onSave, onOpen }) => (
  <header className="sticky top-0 z-30 bg-neutral-900 border-b border-neutral-800 px-5 flex flex-wrap items-center gap-x-6 min-h-13">
    <h1 className="flex items-center gap-2 text-sm font-semibold text-neutral-100 whitespace-nowrap">
      <span aria-hidden className="grid grid-cols-2 gap-0.5 w-4"><i className="h-1.5 rounded-[1px] bg-sky-400" /><i className="h-1.5 rounded-[1px] bg-red-400" /><i className="h-1.5 rounded-[1px] bg-teal-300" /><i className="h-1.5 rounded-[1px] bg-violet-300" /></span>
      MEP Designer
    </h1>
    <nav aria-label="Discipline" className="flex self-stretch">
      {DISCIPLINES.map(({ id, label, icon: Icon, mark }) => (
        <button
          key={id}
          data-testid={`discipline-${id}`}
          aria-current={discipline === id ? 'page' : undefined}
          onClick={() => onDiscipline(id)}
          className={`flex items-center gap-2 px-3.5 h-13 border-b-2 text-[13px] font-medium cursor-pointer whitespace-nowrap ${discipline === id ? 'border-blue-500 text-neutral-100 bg-neutral-850' : 'border-transparent text-neutral-400 hover:text-neutral-200'}`}
        >
          <Icon size={15} className={discipline === id ? mark : ''} /> {label}
        </button>
      ))}
    </nav>
    <div className="flex items-center gap-2 ml-auto py-2 min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-neutral-300 mr-2 min-w-0" data-testid="project-title">
        <span className="truncate max-w-64" title={name}>{name || 'Untitled project'}</span>
        {dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Unsaved changes" data-testid="dirty-dot" />}
      </div>
      {onNew && <button type="button" data-testid="new-project" onClick={onNew} className={action}><FilePlus size={14} /> New</button>}
      <button type="button" data-testid="open-project" title="Open project (Ctrl+O)" onClick={onOpen} className={action}><FolderOpen size={14} /> Open</button>
      <button type="button" data-testid="save-project" title="Save project (Ctrl+S, Ctrl+Shift+S = Save as)" onClick={onSave} className={`${action} ${dirty ? 'bg-blue-600 border-blue-600 text-white hover:bg-blue-500' : ''}`}><Save size={14} /> Save</button>
    </div>
  </header>
)
