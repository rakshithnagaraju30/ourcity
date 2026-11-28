import { useId } from 'react'
import { causeInfo } from '../../lib/hotspotCauses'

// A label with its definition on hover or keyboard focus.
export function Defined({ children, definition, className = '' }) {
  const id = useId()
  return (
    <span className={`group relative inline-flex ${className}`}>
      <button
        type="button"
        aria-describedby={id}
        className="cursor-help text-left underline decoration-neutral-300 decoration-dotted underline-offset-4"
      >
        {children}
      </button>
      <span
        id={id}
        role="tooltip"
        className="pointer-events-none invisible absolute top-full left-0 z-30 mt-2 w-72 rounded-xl border border-neutral-200 bg-white p-3 text-left text-xs font-normal text-neutral-700 normal-case shadow-sm group-focus-within:visible group-hover:visible"
      >
        {definition}
      </span>
    </span>
  )
}

export function CausePill({ cause, isSet = true }) {
  const info = causeInfo(cause)
  const unknown = info.value === 'unknown'
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap ${
        unknown ? 'bg-neutral-100 text-neutral-500' : 'bg-neutral-900 text-white'
      }`}
    >
      {unknown ? (isSet ? 'Unknown' : 'Cause not set') : info.label}
    </span>
  )
}

export const selectClass = 'h-10 rounded-xl border border-neutral-200 bg-white px-3 text-sm text-neutral-900'

export function ErrorLine({ children }) {
  return <p className="mt-4 text-sm text-red-600">{children}</p>
}
