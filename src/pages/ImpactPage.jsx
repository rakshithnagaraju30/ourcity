import { useCityData } from './useCityData'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import CityPublicNav from '../components/CityPublicNav'

// Five numbers, large and plain. The last one — spots cleared before anyone
// reported them — is the one that shows the system prevents, not just records.

const NOT_ENOUGH = 'Not enough data yet'

function hoursText(hours) {
  if (hours == null) return null
  if (hours < 48) return `${Math.round(hours)} h`
  return `${Math.round(hours / 24)} days`
}

function Stat({ label, value, note }) {
  return (
    <li className="rounded-xl border border-neutral-200 bg-white p-5">
      <p className="text-sm text-neutral-500">{label}</p>
      <p className="mt-1 text-4xl font-medium text-neutral-900">{value ?? '—'}</p>
      <p className="mt-1 text-sm text-neutral-500">{value == null ? NOT_ENOUGH : note}</p>
    </li>
  )
}

export default function ImpactPage({ citySlug }) {
  const { city, data, status } = useCityData(citySlug, 'city_impact')
  const m = data ?? {}
  const [summary, setSummary] = useState(null)
  useEffect(() => {
    let active = true
    supabase.rpc('public_dashboard_summary').then(({ data, error }) => {
      if (active) setSummary(error ? [] : data ?? [])
    })
    return () => { active = false }
  }, [])
  const totals = summary?.find((row) => row.city_id === city?.id)

  return (
    <main className="min-h-dvh bg-neutral-50 px-4 pt-6 pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-2xl">
        <CityPublicNav slug={citySlug} current="City analytics" />
        <h1 className="text-2xl font-semibold text-neutral-900">City analytics{city ? ` · ${city.name}` : ''}</h1>
        {totals && <dl className="mt-5 grid grid-cols-3 gap-3 rounded-xl border border-neutral-200 bg-white p-4">
          {[
            ['Open now', totals.open_reports], ['Cleared', totals.cleared_reports], ['Filed in 30 days', totals.reported_last_30_days],
          ].map(([label, value]) => <div key={label}><dt className="text-sm text-neutral-600">{label}</dt><dd className="mt-2 text-2xl font-semibold">{Number(value).toLocaleString('en-IN')}</dd></div>)}
        </dl>}
        {city && summary && !totals && <p className="mt-4 text-sm">City report totals are unavailable.</p>}

        {status === 'loading' && <p className="mt-6 text-sm text-neutral-400">Loading…</p>}
        {status === 'not_found' && <p className="mt-6 text-sm text-red-600">No city called “{citySlug}”.</p>}
        {status === 'error' && <p className="mt-6 text-sm text-red-600">Couldn't load the numbers.</p>}

        {status === 'ok' && (
          <ul className="mt-6 flex flex-col gap-3">
            <Stat
              label="Median time from report to cleared"
              value={hoursText(m.median_hours_to_clear)}
              note="Half of all reports were cleared faster than this."
            />
            <Stat
              label="Recurrence rate"
              value={m.recurrence_rate_pct == null ? null : `${m.recurrence_rate_pct}%`}
              note={`Share of ${m.recurrence_sample} eligible route cleanups followed by another report at the same spot within 30 days.`}
            />
            <Stat
              label="Average days between recurrences"
              value={m.avg_days_between_recurrences == null ? null : `${m.avg_days_between_recurrences} days`}
              note="Rising is good: spots stay clean for longer."
            />
            <Stat
              label="Spots fixed permanently"
              value={m.fixed_permanently ?? null}
              note={`About ${m.cleanings_avoided ?? 0} repeat cleanings avoided so far.`}
            />
            <Stat
              label="Cleared before anyone reported them"
              value={m.predictive_catches ?? null}
              note="Predicted dirty from past patterns and cleaned first."
            />
          </ul>
        )}
      </div>
    </main>
  )
}
