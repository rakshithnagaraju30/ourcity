import { CAUSES, UNKNOWN_CAUSE_HEADING } from '../lib/causes'
import { useCityData } from './useCityData'
import CityPublicNav from '../components/CityPublicNav'

// Chronic spots grouped by cause, each group headed by the remedy it needs.
// A spot with a settled cause should stop being cleaned and start being fixed.

const GROUP_ORDER = [...CAUSES.map((c) => c.value), 'unknown']
const HEADING = { ...Object.fromEntries(CAUSES.map((c) => [c.value, c.remedy])), unknown: UNKNOWN_CAUSE_HEADING }

function groupByCause(rows) {
  const groups = new Map()
  for (const row of rows) {
    const key = HEADING[row.cause] ? row.cause : 'unknown'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row) // rows arrive sorted by times_reported desc
  }
  return GROUP_ORDER.filter((k) => groups.has(k)).map((k) => ({ cause: k, heading: HEADING[k], spots: groups.get(k) }))
}

function recurText(days) {
  if (days == null) return null
  const rounded = Math.max(1, Math.round(days))
  return `comes back every ${rounded} ${rounded === 1 ? 'day' : 'days'}`
}

export default function ChronicPage({ citySlug }) {
  const { city, data, status } = useCityData(citySlug, 'chronic_spots')
  const ward = new URLSearchParams(window.location.search).get('ward')
  const spots = data ?? []
  const groups = status === 'ok' ? groupByCause(ward ? spots.filter((s) => s.ward === ward) : spots) : []

  return (
    <main className="min-h-dvh bg-brand-canvas px-4 pt-6 pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-2xl">
        <CityPublicNav slug={citySlug} current="Recurring spots" />
        <h1 className="text-2xl font-semibold text-brand-deep">Recurring spots{city ? ` · ${city.name}` : ''}</h1>
        {ward && <p className="mt-2 text-sm">{ward} · <a className="text-brand-blue underline" href={`/chronic/${encodeURIComponent(citySlug)}`}>View all wards</a></p>}
        <p className="mt-2 text-sm text-neutral-600">Places reported again after cleanup, grouped by suggested remedy.</p>

        {status === 'loading' && <p className="mt-6 text-sm text-neutral-400">Loading…</p>}
        {status === 'not_found' && <p className="mt-6 text-sm text-red-600">No city called “{citySlug}”.</p>}
        {status === 'error' && <p className="mt-6 text-sm text-red-600">Couldn't load chronic spots.</p>}
        {status === 'ok' && groups.length === 0 && (
          <p className="mt-6 text-sm text-neutral-500">No recurring spots recorded{ward ? ' in this ward' : ' in this city'} yet.</p>
        )}

        {groups.map((g) => (
          <section key={g.cause} className="mt-8" aria-labelledby={`cause-${g.cause}`}>
            <h2 id={`cause-${g.cause}`} className="text-base font-medium text-neutral-900">
              {g.heading}
            </h2>
            <p className="text-sm text-neutral-500">
              {g.spots.length} {g.spots.length === 1 ? 'spot' : 'spots'}
            </p>
            <ul className="mt-3 flex flex-col gap-3">
              {g.spots.map((s) => (
                <li key={s.spot_id} className="rounded-xl border border-neutral-200 bg-white p-4">
                  <p className="text-base font-medium text-neutral-900">{s.landmark || 'No landmark given'}</p>
                  <p className="text-sm text-neutral-500">
                    {[s.ward ?? 'Ward not known', s.councillor ? `Councillor: ${s.councillor}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="mt-1 text-sm text-neutral-900">
                    Reported {s.times_reported} {s.times_reported === 1 ? 'time' : 'times'}
                    {recurText(s.avg_days_to_recur) ? ` · ${recurText(s.avg_days_to_recur)}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  )
}
