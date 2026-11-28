import { SEVERITY, UNRATED } from '../lib/severity'

export default function Legend({ className = '', showUnrated }) {
  return (
    <ul aria-label="Spot severity" className={`grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-white/95 px-3 py-2 shadow-sm backdrop-blur ${className}`}>
      {[...Object.values(SEVERITY), ...(showUnrated ? [UNRATED] : [])].map((s) => (
        <li key={s.label} className="flex items-center gap-2 text-xs text-neutral-500">
          <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
      {showUnrated && <li className="col-span-2 text-xs text-neutral-600">Unrated groups darken as counts rise.</li>}
    </ul>
  )
}
