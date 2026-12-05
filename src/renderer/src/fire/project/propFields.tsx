import React, { useState } from 'react'
import { inputCls } from './Dialogs'

export const Field: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children
}) => (
  <label className="flex flex-col gap-1 text-[10px] font-bold text-neutral-500 uppercase">
    {label}
    {children}
  </label>
)

/** Text / number input that commits on blur or Enter (so half-typed numbers are never sent to the model). */
export const CommitInput: React.FC<{
  value: string | number
  numeric?: boolean
  disabled?: boolean
  testId?: string
  onCommit: (v: string) => void
}> = ({ value, numeric, disabled, testId, onCommit }) => {
  const [v, setV] = useState(String(value))
  const [prev, setPrev] = useState(value)
  if (prev !== value) {
    setPrev(value)
    setV(String(value))
  }
  const commit = (): void => {
    if (v !== String(value)) onCommit(v)
  }
  return (
    <input
      type={numeric ? 'number' : 'text'}
      step={numeric ? 'any' : undefined}
      data-testid={testId}
      className={inputCls}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )
}
