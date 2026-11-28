import { useMemo, useState } from 'react'
import WardRankMap from '../components/WardRankMap'
import { useCities } from '../hooks/useCity'
import OurCityWordmark from '../components/OurCityWordmark'
import { useMissedCollectionCounts } from '../hooks/useMissedCollectionCounts'
import { useWards } from '../hooks/useWards'
import { rankWards } from '../lib/wardRanking'

const EMPTY_WARDS = []
const formatCount = new Intl.NumberFormat('en-IN').format
const METRIC = 'missed collection reports'

function WardBreakdown({ wards, counts }) {
  const [selected, setSelected] = useState('')
  const rows = useMemo(() => rankWards(wards, counts, 'missed'), [wards, counts])
  const ward = rows.find((row) => row.ward.properties.code === selected)
  const reported = rows.filter((row) => row.count > 0)

  return (
    <div className="mt-6 grid items-start gap-4 md:grid-cols-2">
      <section className="rounded-2xl border border-brand-border bg-white p-4 sm:p-5">
        <h2 className="text-lg font-bold">Ward map</h2>
        <p className="mb-3 text-sm text-slate-600">Darker wards received more reports.</p>
        <WardRankMap wards={wards} rows={rows} selected={selected} onSelect={setSelected} metric={METRIC} />
      </section>
      <section className="rounded-2xl border border-brand-border bg-white p-4 sm:p-5">
        <label htmlFor="analytics-ward" className="font-semibold">Find your ward</label>
        <select id="analytics-ward" className="mt-2 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3"
          value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">All wards</option>
          {rows.map(({ ward: { properties: p } }) => <option key={p.code} value={p.code}>{p.name} · #{p.code}</option>)}
        </select>
        {ward && <p role="status" className="mt-3 rounded-xl bg-brand-light px-3 py-2">
          <strong>{ward.ward.properties.name}</strong> · {ward.count ? formatCount(ward.count) + ' reports' : 'No reports received'}
        </p>}
        <h2 className="mt-5 text-lg font-bold">Wards with reports</h2>
        {reported.length ? <ol className="mt-2 max-h-96 divide-y divide-slate-100 overflow-y-auto">
          {reported.map(({ ward: { properties: p }, count, rank }) => <li key={p.code}>
            <button type="button" aria-pressed={selected === p.code} onClick={() => setSelected(p.code)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-slate-50 aria-pressed:bg-brand-light">
              <span className="w-7 text-sm text-slate-500">{rank}</span>
              <span className="flex-1 font-medium">{p.name}</span>
              <strong>{formatCount(count)}</strong>
            </button>
          </li>)}
        </ol> : <p className="mt-2 text-sm text-slate-600">No reports received in the last 30 days.</p>}
      </section>
    </div>
  )
}

export default function MissedCollectionAnalytics() {
  const { cities, city, choose, error: cityError } = useCities()
  const { wards } = useWards(city)
  const { counts, error } = useMissedCollectionCounts(city?.id)
  const features = wards?.features ?? EMPTY_WARDS
  const total = counts ? [...counts.values()].reduce((sum, count) => sum + count, 0) : null

  return (
    <main className="min-h-dvh bg-brand-canvas px-4 py-6 text-brand-ink sm:px-8 sm:py-9">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <OurCityWordmark className="w-32" />
          <a href={city ? `/leaderboard?city=${encodeURIComponent(city.slug)}` : '/leaderboard'} className="text-sm font-semibold text-brand-blue underline underline-offset-4">Back to Ward Leaderboard</a>
        </div>
        <header className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-brand-deep sm:text-3xl">Missed collection analytics</h1>
            <p className="mt-2 text-sm text-slate-600">Resident reports of missed door-to-door collections over the last 30 days.</p>
          </div>
          {city && <div className="flex items-center gap-2 text-sm font-semibold">
            <label htmlFor="analytics-city">City</label>
            <select id="analytics-city" value={city.slug} onChange={(event) => choose(event.target.value)} className="min-h-11 min-w-0 rounded-xl border border-slate-300 bg-white px-3">
              {cities.map((item) => <option key={item.id} value={item.slug}>{item.name}</option>)}
            </select>
          </div>}
        </header>
        {cityError || error ? <p role="alert" className="mt-5 text-rose-800">Could not load missed collection analytics.</p>
          : total == null ? <p role="status" className="mt-5 text-slate-600">{city ? 'Loading missed collection reports…' : 'Loading reporting areas…'}</p>
            : <>
              <dl className="mt-6 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-brand-border bg-white p-4"><dt className="text-sm text-slate-600">Reports received</dt><dd className="mt-1 text-3xl font-bold text-brand-deep">{formatCount(total)}</dd></div>
                <div className="rounded-2xl border border-brand-border bg-white p-4"><dt className="text-sm text-slate-600">Wards with reports</dt><dd className="mt-1 text-3xl font-bold text-brand-deep">{formatCount(counts.size)}</dd></div>
              </dl>
              <p className="mt-3 text-sm text-slate-600">More than one resident can report the same missed collection.</p>
              {features.length ? <WardBreakdown key={city.id} wards={features} counts={counts} />
                : <p role="status" className="mt-5 text-slate-600">Ward boundaries are loading or unavailable.</p>}
            </>}
      </div>
    </main>
  )
}
