import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Spinner } from '../../components/icons'
import { useCities } from '../../hooks/useCity'
import OurCityWordmark from '../../components/OurCityWordmark'

const format = new Intl.NumberFormat('en-IN')

export default function PublicDashboard() {
  const { cities, loading: citiesLoading, error: citiesError } = useCities()
  const slugs = new Map(cities.map((c) => [c.id, c.slug]))
  const [state, setState] = useState({ phase: 'loading', cities: [] })

  useEffect(() => {
    let active = true
    supabase.rpc('public_dashboard_summary').then(({ data, error }) => {
      if (!active) return
      if (error) setState({ phase: 'error', cities: [] })
      else setState({ phase: 'ready', cities: data ?? [] })
    })
    return () => { active = false }
  }, [])

  if (state.phase === 'loading' || citiesLoading) {
    return <main className="flex min-h-dvh items-center justify-center gap-2 bg-slate-50 text-sm text-slate-500"><Spinner /> Loading public dashboard…</main>
  }
  if (state.phase === 'error' || citiesError) {
    return <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center text-slate-600">The public dashboard is temporarily unavailable.<a className="underline" href="/map">Return to community map</a></main>
  }

  const publicCities = state.cities.filter((city) => slugs.has(city.city_id))
  const totals = publicCities.reduce((all, city) => ({
    open: all.open + Number(city.open_reports),
    cleared: all.cleared + Number(city.cleared_reports),
    recent: all.recent + Number(city.reported_last_30_days),
  }), { open: 0, cleared: 0, recent: 0 })

  return (
    <main className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="bg-brand-deep px-6 py-12 text-white">
        <div className="mx-auto max-w-6xl">
          <div className="mb-3 flex flex-wrap items-center gap-4">
            <OurCityWordmark className="w-36 rounded bg-white px-2 py-1" />
            <a href="/map" className="text-sm font-semibold text-brand-light underline">Community map</a>
          </div>
          <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Public cleanliness dashboard</h1>
          <p className="mt-3 max-w-2xl text-brand-light">City-level progress from publicly approved reports. Individual workers, report locations, and operational records are not shown here.</p>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <section className="grid gap-4 sm:grid-cols-3" aria-label="All cities summary">
          <Metric label="Open reports" value={totals.open} tone="amber" />
          <Metric label="Reports cleared" value={totals.cleared} tone="green" />
          <Metric label="Reported in 30 days" value={totals.recent} tone="blue" />
        </section>
        <section className="mt-10">
          <h2 className="text-xl font-semibold">By city</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {publicCities.map((city) => (
              <article key={city.city_id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-lg font-semibold">{city.city_name}</h3>
                <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
                  <Stat label="Open" value={city.open_reports} />
                  <Stat label="Cleared" value={city.cleared_reports} />
                  <Stat label="30 days" value={city.reported_last_30_days} />
                </dl>
                {slugs.has(city.city_id) && <a className="mt-4 inline-block text-sm font-semibold text-brand-blue underline" href={`/analytics/${encodeURIComponent(slugs.get(city.city_id))}`}>View {city.city_name} analytics</a>}
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  )
}

function Metric({ label, value, tone }) {
  const tones = { amber: 'border-brand-border bg-brand-light text-brand-deep', green: 'border-brand-green/25 bg-brand-growth text-brand-action', blue: 'border-brand-border bg-brand-canvas text-brand-blue' }
  return <article className={`rounded-2xl border p-5 ${tones[tone]}`}><p className="text-sm font-medium">{label}</p><p className="mt-2 text-3xl font-semibold">{format.format(value)}</p></article>
}

function Stat({ label, value }) {
  return <div><dt className="text-slate-500">{label}</dt><dd className="mt-1 font-semibold">{format.format(Number(value))}</dd></div>
}
