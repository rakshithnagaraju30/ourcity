import { MAP_SPOT_TYPES } from '../lib/status'

const OPTIONS = [{ value: 'all', label: 'All Status' }, ...MAP_SPOT_TYPES]

export default function FilterPills({ value, onChange }) {
  return (
    <div
      role="group"
      aria-label="Filter by status"
      className="mt-3 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {OPTIONS.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`h-9 shrink-0 rounded-full px-4 text-sm ${
              selected
                ? 'bg-neutral-900 text-white'
                : 'border border-neutral-200 bg-white/95 text-neutral-700 backdrop-blur'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
