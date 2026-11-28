import { useEffect, useId, useRef, useState } from 'react'
import { CheckIcon } from './icons'

export default function FilterMenu({
  label, options, value, onChange, includeAll = true, icon,
  className = '', buttonClassName = '', menuClassName = 'top-full left-0 mt-1 w-44',
}) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const trigger = useRef(null)
  const menu = useRef(null)
  const menuId = useId()
  const current = options.find((o) => o.value === value)
  const choices = includeAll ? [{ value: 'all', label }, ...options] : options

  useEffect(() => {
    if (!open) return
    const firstChoice = menu.current?.querySelector('[aria-pressed="true"]') ?? menu.current?.querySelector('button')
    firstChoice?.focus()
    const dismiss = (event) => { if (!root.current.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current.focus()
  }

  function handleKey(event) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    if (!open && (event.key === 'Home' || event.key === 'End')) return
    event.preventDefault()
    if (!open) {
      setOpen(true)
      return
    }
    const items = [...(menu.current?.querySelectorAll('button') ?? [])]
    if (!items.length) return
    const index = items.indexOf(event.target)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }
  return (
    <div ref={root} className={`pointer-events-auto relative ${className}`} onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
    }} onKeyDown={handleKey}>
      <button ref={trigger} type="button" aria-expanded={open} aria-controls={open ? menuId : undefined} disabled={!choices.length}
        aria-label={includeAll ? undefined : current ? `${label}: ${current.label}` : label} onClick={() => setOpen(!open)}
        className={`flex h-11 min-w-0 items-center gap-2 rounded-full border border-brand-border bg-white px-4 text-sm font-semibold text-brand-deep shadow-sm hover:bg-brand-light disabled:opacity-60 ${buttonClassName}`}>
        {icon}
        <span className="min-w-0 truncate">{current?.label ?? label}</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" className={`ml-auto size-4 shrink-0 text-slate-500 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor"><path d="m3 6 5 5 5-5" /></svg>
      </button>
      {open && <div ref={menu} id={menuId} role="group" aria-label={label} className={`absolute z-20 max-h-[50dvh] overflow-y-auto rounded-2xl border border-slate-100 bg-white p-1.5 shadow-lg ${menuClassName}`}>
        {choices.map((option) => <button type="button" key={option.value} aria-pressed={value === option.value}
          onClick={() => { onChange(option.value); close() }}
          className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium text-brand-deep hover:bg-brand-light focus-visible:bg-brand-light">
          {option.color && <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />}
          <span>{option.label}</span>
          {value === option.value && <CheckIcon className="ml-auto size-4 shrink-0 text-brand-action" />}
        </button>)}
      </div>}
    </div>
  )
}
