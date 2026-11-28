import { BagIcon, BinIcon, BricksIcon, DotsIcon, FlameIcon, PawIcon } from '../icons'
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
    <div role="group" aria-label="Type of waste" className="grid grid-cols-2 gap-3">
      {CATEGORIES.map((c) => {
        const Icon = ICONS[c.value]
        const selected = c.value === value
        return (
          <button
            key={c.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(c.value)}
            className={`flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-xl border-2 ${
              selected ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white text-neutral-900'
            }`}
          >
            <Icon className="h-7 w-7" />
            <span className="text-sm font-medium">{c.label}</span>
          </button>
        )
      })}
    </div>
  )
}
