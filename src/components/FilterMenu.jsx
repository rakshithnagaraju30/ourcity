import { useEffect, useRef, useState } from 'react'
import { CheckIcon } from './icons'

export default function FilterMenu({ label, options, value, onChange }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const trigger = useRef(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    root.current.querySelector('[aria-pressed="true"]')?.focus()
    const dismiss = (event) => { if (!root.current.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current.focus()
  }
  return (
    <div ref={root} className="pointer-events-auto relative" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
    }} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close() } }}>
      <button ref={trigger} type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex h-11 items-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold shadow-sm">
        {current?.label ?? label}
        <svg aria-hidden="true" viewBox="0 0 16 16" className={`size-4 text-slate-500 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor"><path d="m3 6 5 5 5-5" /></svg>
      </button>
      {open && <div role="group" aria-label={label} className="absolute left-0 top-full z-20 mt-1 w-44 rounded-2xl border border-slate-100 bg-white p-1.5 shadow-lg">
        {[{ value: 'all', label }, ...options].map((option) => <button type="button" key={option.value} aria-pressed={value === option.value}
          onClick={() => { onChange(option.value); close() }}
          className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium hover:bg-slate-100 focus-visible:bg-slate-100">
          {option.color && <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: option.color }} />}
          {option.label}
          {value === option.value && <CheckIcon className="ml-auto size-4 text-red-600" />}
        </button>)}
      </div>}
    </div>
  )
}
