import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export const inputCls =
  'w-full bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1 text-xs text-neutral-200 font-mono focus:outline-none focus:border-red-600 disabled:opacity-50'
export const btnPrimary =
  'px-3 py-1.5 rounded-lg bg-gradient-to-r from-red-600 to-orange-500 text-white text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default'
export const btnGhost =
  'px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-300 text-xs font-bold cursor-pointer hover:text-red-400 disabled:opacity-40 disabled:cursor-default'

/** Small modal (Electron disables window.prompt, so dialogs are rendered inline). */
export const Modal: React.FC<{
  title: string
  onClose: () => void
  children: React.ReactNode
  testId?: string
}> = ({ title, onClose, children, testId }) =>
  createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      data-testid={testId}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl w-[360px] max-w-[92vw] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-neutral-200 uppercase tracking-wider">
            {title}
          </span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="text-neutral-500 hover:text-neutral-200 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  )

export const ConfirmDialog: React.FC<{
  title: string
  message: string
  confirmLabel?: string
  onConfirm: () => void
  onCancel: () => void
}> = ({ title, message, confirmLabel = 'Continue', onConfirm, onCancel }) => (
  <Modal title={title} onClose={onCancel} testId="confirm-dialog">
    <p className="text-xs text-neutral-300 leading-relaxed">{message}</p>
    <div className="flex justify-end gap-2">
      <button type="button" className={btnGhost} onClick={onCancel} data-testid="confirm-cancel">
        Cancel
      </button>
      <button
        type="button"
        className={btnPrimary}
        onClick={onConfirm}
        data-testid="confirm-ok"
        autoFocus
      >
        {confirmLabel}
      </button>
    </div>
  </Modal>
)

/** Ask for one text or number value. */
export const ValueDialog: React.FC<{
  title: string
  label: string
  initial?: string
  numeric?: boolean
  unit?: string
  submitLabel?: string
  testIdPrefix?: string
  validate?: (v: string) => string | null
  onSubmit: (v: string) => void
  onCancel: () => void
}> = ({
  title,
  label,
  initial = '',
  numeric,
  unit,
  submitLabel = 'OK',
  testIdPrefix = 'value',
  validate,
  onSubmit,
  onCancel
}) => {
  const [v, setV] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const err = validate ? validate(v) : null
  const submit = (): void => {
    if (!err) onSubmit(v)
  }
  return (
    <Modal title={title} onClose={onCancel} testId={`${testIdPrefix}-dialog`}>
      <label className="flex flex-col gap-1 text-[10px] font-bold text-neutral-500 uppercase">
        {label}
        <div className="flex items-center gap-1">
          <input
            ref={ref}
            type={numeric ? 'number' : 'text'}
            step={numeric ? 'any' : undefined}
            value={v}
            data-testid={`${testIdPrefix}-input`}
            onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
            className={inputCls}
          />
          {unit && <span className="text-xs text-neutral-500 normal-case">{unit}</span>}
        </div>
      </label>
      {err && v !== '' && <div className="text-[10px] text-amber-400">{err}</div>}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhost} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className={btnPrimary}
          disabled={!!err}
          onClick={submit}
          data-testid={`${testIdPrefix}-submit`}
        >
          {submitLabel}
        </button>
      </div>
    </Modal>
  )
}
