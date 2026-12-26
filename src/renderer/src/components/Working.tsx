import React from 'react'
import { Loader2 } from 'lucide-react'

/** Shown while long work runs in the background. */
export const Working: React.FC<{ text: string; small?: boolean }> = ({ text, small }) => (
  <div role="status" data-testid="working" className={small ? 'flex items-center gap-2 px-3 text-xs text-neutral-300' : 'flex items-center justify-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900 px-4 py-16 text-sm text-neutral-300'}>
    <Loader2 size={small ? 14 : 18} className="animate-spin text-sky-400" aria-hidden /> {text}
  </div>
)
