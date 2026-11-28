import { SEVERITY } from '../../lib/severity'
import { CheckIcon } from '../icons'

export default function SeverityStep({ value, onSelect }) {
  return (
    <div role="group" aria-label="How bad is it?" className="flex flex-col gap-3">
      {Object.entries(SEVERITY).map(([key, level]) => {
        const selected = Number(key) === value
        return (
          <button
            key={key}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(Number(key))}
            className={`flex h-20 w-full items-center gap-4 rounded-xl border-2 px-5 text-left ${
              selected ? 'border-neutral-800 bg-neutral-50' : 'border-neutral-200 bg-white'
            }`}
          >
            <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
              <span className="size-3.5 rounded-full" style={{ backgroundColor: level.color }} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-base font-medium text-slate-900">{level.label}</span>
              <span className="text-sm text-slate-600">{level.description}</span>
            </span>
            {selected && <CheckIcon className="ml-auto size-6 shrink-0 text-slate-900" />}
          </button>
        )
      })}
    </div>
  )
}
