import { BagIcon, BinIcon, BricksIcon, CheckIcon, DotsIcon, FlameIcon, PawIcon } from '../icons'
import { CATEGORIES } from '../../lib/categories'

const ICONS = {
  garbage_pile: BagIcon,
  overflowing_bin: BinIcon,
  debris: BricksIcon,
  dead_animal: PawIcon,
  burning_waste: FlameIcon,
  other: DotsIcon,
}

export default function CategoryStep({ value, onSelect }) {
  return (
    <div role="group" aria-labelledby="report-problem" className="flex flex-col gap-2">
      <h2 id="report-problem" className="text-2xl font-bold text-slate-900">What’s the problem?</h2>
      <p className="mb-2 text-sm text-slate-600">Choose the closest match.</p>
      {CATEGORIES.map((c) => {
        const Icon = ICONS[c.value]
        const selected = c.value === value
        return (
          <button
            key={c.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(c.value)}
            className={`flex min-h-14 items-center gap-3 rounded-xl border-2 px-4 py-3 text-left ${
              selected ? 'border-brand-blue bg-brand-light text-brand-deep' : 'border-neutral-200 bg-white text-neutral-900'
            }`}
          >
            <Icon className="size-5 shrink-0" />
            <span className="text-base font-semibold">{c.label}</span>
            {selected && <CheckIcon className="ml-auto size-5 shrink-0 text-brand-action" />}
          </button>
        )
      })}
    </div>
  )
}
