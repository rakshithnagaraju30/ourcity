import { useEffect, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import DailyChart from './DailyChart'
import { Defined, ErrorLine } from './ui'
import { fmtDate, fmtDateTime, fmtHours, fmtPct } from './format'

// Six numbers, one chart. The headline is the reopen rate, not the
// resolution rate: "resolved" without verification is the number nobody trusts.

// Change vs the snapshot at least 7 days old. `kind`: 'count' | 'hours' | 'rate'.
function Trend({ now, prev, kind, prevLabel }) {
  if (prev == null || now == null) {
    return <p className="mt-3 text-xs text-neutral-400">No 7-day history yet</p>
  }
  const diff = Number(now) - Number(prev)
  const shown =
    kind === 'rate'
      ? `${Math.abs(diff * 100).toFixed(1)} pts`
      : kind === 'hours'
        ? `${fmtHours(Math.abs(diff))} h`
        : String(Math.abs(Math.round(diff)))
  const arrow = diff > 0 ? '▲' : diff < 0 ? '▼' : '–'
  const words = diff > 0 ? 'up' : diff < 0 ? 'down' : 'no change'
  return (
    <p className="mt-3 text-xs text-neutral-500">
      <span aria-hidden="true">{arrow}</span> <span className="sr-only">{words} </span>
      {diff === 0 ? 'No change' : shown} vs {prevLabel}
    </p>
  )
}

function Tile({ label, definition, value, unit, trend, large = false, note, className = '' }) {
  return (
    <div className={`rounded-xl border border-neutral-200 bg-white p-5 ${className}`}>
      <p className={`${large ? 'text-5xl' : 'text-3xl'} font-medium text-neutral-900`}>
        {value}
        {unit && value !== '—' && <span className="ml-1 text-base font-normal text-neutral-500">{unit}</span>}
      </p>
      <p className="mt-1 text-sm text-neutral-500">
        <Defined definition={definition}>{label}</Defined>
      </p>
      {note && <p className="mt-2 text-sm text-neutral-700">{note}</p>}
      {trend}
    </div>
  )
}

function DisabledCard({ title }) {
  return (
    <div className="rounded-xl border border-dashed border-neutral-200 p-5 text-neutral-400">
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-sm">Available once vehicle tracking is connected</p>
    </div>
  )
}

export default function Overview({ admin, defs }) {
  const [data, setData] = useState(null)
  const [days, setDays] = useState(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    Promise.all([
      opsSupabase.from('dashboard_overview').select('*').maybeSingle(),
      opsSupabase.from('dashboard_daily').select('day, reported, cleared').order('day'),
    ]).then(([o, d]) => {
      if (o.error || d.error) {
        setError(true)
        return
      }
      setData(o.data ?? {})
      setDays(d.data)
    })
  }, [])

  const prevLabel = data?.prev_day ? fmtDate(data.prev_day) : '7 days ago'
  const t = (key, kind) => <Trend now={data?.[key]} prev={data?.[`prev_${key}`]} kind={kind} prevLabel={prevLabel} />

  return (
    <div className="mx-auto max-w-6xl p-8">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-base font-medium">Overview · {admin.zone ? admin.zone.name : admin.city.name}</h1>
        {data?.refreshed_at && <p className="text-xs text-neutral-400">Computed {fmtDateTime(data.refreshed_at)}</p>}
      </div>
      {error && <ErrorLine>Couldn't load the numbers.</ErrorLine>}

      <div className="mt-6 grid grid-cols-3 gap-4">
        <Tile label="Open spots" definition={defs.open} value={data ? String(data.open_count ?? 0) : '—'} trend={t('open_count', 'count')} />
        <Tile
          label="Median hours to clear"
          definition={defs.median}
          value={data ? fmtHours(data.median_hours_to_clear) : '—'}
          unit="h"
          trend={t('median_hours_to_clear', 'hours')}
        />
        <Tile label="SLA breached" definition={defs.sla} value={data ? String(data.sla_breached ?? 0) : '—'} note="Open past their deadline" trend={t('sla_breached', 'count')} />
      </div>

      <div className="mt-4 grid grid-cols-4 gap-4">
        <Tile
          large
          className="col-span-2"
          label="Marked clean but came back"
          definition={defs.reopen}
          value={data ? fmtPct(data.reopen_rate) : '—'}
          note={
            data
              ? data.ever_cleared_reports
                ? `${data.reopened_reports} of ${data.ever_cleared_reports} reports ever marked cleared were reopened.`
                : 'Nothing has been marked cleared yet.'
              : null
          }
          trend={t('reopen_rate', 'rate')}
        />
        <Tile label="Black spots" definition={defs.blackSpots} value={data ? String(data.black_spots ?? 0) : '—'} trend={t('black_spots', 'count')} />
        <Tile
          label="Cleared this week"
          definition={defs.clearedWeek}
          value={data ? String(data.cleared_this_week ?? 0) : '—'}
          trend={<Trend now={data?.cleared_this_week} prev={data?.cleared_prev_week} kind="count" prevLabel="the week before" />}
        />
      </div>

      <section className="mt-4 rounded-xl border border-neutral-200 bg-white p-5" aria-label="Reported and cleared per day">
        <h2 className="text-sm text-neutral-500">
          <Defined definition={defs.chart}>Reported vs cleared per day, last 30 days</Defined>
        </h2>
        {days ? <DailyChart days={days} /> : <div className="mt-4 h-56 animate-pulse rounded-lg bg-neutral-50" aria-hidden="true" />}
      </section>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <DisabledCard title="Vehicle locations" />
        <DisabledCard title="Driver performance" />
      </div>
    </div>
  )
}
