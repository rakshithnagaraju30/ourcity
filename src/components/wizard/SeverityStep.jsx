import { SEVERITY } from '../../lib/severity'
import { CheckIcon } from '../icons'

export default function SeverityStep({ value, onSelect }) {
  return (
    <div role="group" aria-labelledby="report-severity" className="flex flex-col gap-2">
      <h2 id="report-severity" className="text-2xl font-bold text-slate-900">How bad is it?</h2>
      <p className="mb-2 text-sm text-slate-600">Choose a severity level.</p>
      {Object.entries(SEVERITY).map(([key, level]) => {
        const selected = Number(key) === value
        return (
          <button
            key={key}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(Number(key))}
            className={`flex min-h-16 w-full items-center gap-4 rounded-xl border-2 px-4 py-3 text-left ${
              selected ? 'border-brand-blue bg-brand-light' : 'border-neutral-200 bg-white'
            }`}
          >
            <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
              <span className="size-3.5 rounded-full" style={{ backgroundColor: level.color }} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-base font-medium text-slate-900">{level.label}</span>
              <span className="text-sm text-slate-600">{level.description}</span>
            </span>
            {selected && <CheckIcon className="ml-auto size-5 shrink-0 text-brand-action" />}
          </button>
        )
      })}
    </div>
  )
}
