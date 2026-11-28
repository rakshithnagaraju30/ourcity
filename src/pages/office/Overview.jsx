import { useEffect, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'

// Four large numbers, no charts. office_overview runs as the caller, so RLS
// limits every count to this office's zone.
function Stat({ label, value, note }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-6">
      <p className="text-sm text-neutral-500">{label}</p>
      <p className="mt-2 text-4xl font-medium text-neutral-900">{value ?? '—'}</p>
      {note && <p className="mt-1 text-xs text-neutral-400">{note}</p>}
    </div>
  )
}

export default function Overview() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    opsSupabase.rpc('office_overview').then(({ data, error }) => {
      if (error) setError(true)
      else setData(data)
    })
  }, [])

  return (
    <section>
      <h1 className="text-base font-medium">Overview</h1>
      {error && <p className="mt-4 text-sm text-red-600">Couldn't load the numbers.</p>}
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Open spots in this zone" value={data?.open_spots} />
        <Stat label="Cleared today" value={data?.cleared_today} />
        <Stat
          label="Median days to clear"
          value={data?.median_days_to_clear == null ? null : data.median_days_to_clear}
          note={data && data.median_days_to_clear == null ? 'Not enough data yet' : null}
        />
        <Stat label={`Open over ${data?.stale_after_days ?? 7} days`} value={data?.stale_open} />
      </div>
    </section>
  )
}
