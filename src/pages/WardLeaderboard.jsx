import { rankWards } from '../lib/wardRanking'
import { useMemo, useState } from 'react'
import WardRankMap from '../components/WardRankMap'
import { LocateIcon, XIcon } from '../components/icons'
import { saveCsv } from '../lib/csv'
import { getPosition } from '../lib/geolocation'
import { containsPoint } from '../lib/wardGeometry'
import { useMissedCollectionCounts } from '../hooks/useMissedCollectionCounts'

const EMPTY = []

export default function WardLeaderboard({ city, wards, onNavigate }) {
  const [mode, setMode] = useState('open')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const { counts: missed, error: missedError } = useMissedCollectionCounts(mode === 'missed' ? city.id : null)
  const [locationMessage, setLocationMessage] = useState('')
  const features = wards?.features ?? EMPTY
  const rows = useMemo(() => rankWards(features, missed, mode), [features, missed, mode])
  const filtered = rows.filter(({ward: {properties: p}}) => `${p.name} ${p.code} ${p.zone ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  const slug = encodeURIComponent(city.slug)
  const metric = mode === 'open' ? 'unresolved reports' : 'missed collections'

  function reveal(code) {
    setQuery('')
    setSelected(code)
    requestAnimationFrame(() => document.getElementById(`ward-rank-${code}`)?.scrollIntoView({ block: 'nearest' }))
  }
  async function locate() {
    setLocationMessage('Finding your ward…')
    try {
      const pos = await getPosition()
      const ward = features.find((f) => containsPoint(f.geometry, pos))
      if (ward) reveal(ward.properties.code)
      setLocationMessage(ward ? ward.properties.name : `Your location is outside the mapped wards of ${city.name}.`)
    } catch (error) {
      setLocationMessage(error.code === 1 ? 'Location access is off. Search for your ward instead.' : 'Couldn’t find your location.')
    }
  }
  function download() {
    const now = new Date().toISOString()
    saveCsv(`${city.slug}-ward-leaderboard.csv`, [
      ['rank','city','ward','code','authority','zone', 'unresolved','resolved','total_reports', ...(mode === 'missed' ? ['missed_last_30_days'] : []), 'exported_at_utc'],
      ...filtered.map(({ward: {properties: p}, rank, resolved, count}) =>
        [rank, city.name, p.name, p.code, p.authority, p.zone, p.open_count, resolved, p.total_count, ...(mode === 'missed' ? [count] : []), now]),
    ])
  }
  return (
    <>
      <header className="flex items-center justify-between gap-3 border-b border-brand-border px-5 py-4 sm:px-7">
        <div><h1 className="text-xl font-bold text-brand-deep">Ward Leaderboard</h1><p className="mt-1 text-sm text-brand-ink">{city.name} wards ranked by {metric}{mode === 'missed' ? ' in the last 30 days' : ''}</p></div>
        <a onClick={onNavigate} aria-label="Close leaderboard and return to map" href={`/map?city=${slug}`} className="rounded-full p-2 text-brand-blue hover:bg-brand-light"><XIcon /></a>
      </header>
      <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-4 sm:p-6 lg:grid-cols-[1fr_1fr]">
        <section className="order-2 min-w-0 lg:order-1 lg:flex lg:min-h-0 lg:flex-col">
          <div className="flex flex-wrap justify-between gap-2 text-sm text-brand-blue underline-offset-4">
            <a href={`/missed-collection-analytics?city=${slug}`} target="_blank" rel="noopener noreferrer" className="font-semibold underline">Missed collection analytics<span className="sr-only"> (opens in a new tab)</span></a>
            <a href={`/analytics/${slug}`} className="underline">See city analytics</a>
            <button disabled={!filtered.length} className="underline disabled:text-slate-400" onClick={download}>Download listed wards (CSV)</button>
          </div>
          <h2 className="mt-5 mb-2 text-sm font-semibold text-brand-deep">Wards by {metric}</h2>
          <div className="lg:overflow-y-auto">
            {!wards && <p role="status" className="p-3 text-slate-500">Ward boundaries are unavailable or still loading.</p>}
            {mode === 'missed' && !missed && <p role="status">{missedError ? 'Missed-collection counts are unavailable.' : 'Loading missed collections…'}</p>}
            {mode === 'open' && rows.length > 0 && rows[0].count == null && <p role="status">Unresolved counts are unavailable.</p>}
            {wards && !filtered.length && <p role="status">No matching wards.</p>}
            <ol>{filtered.map(({ward, count, rank, percent}) => {
              const p = ward.properties
              return <li key={p.code} id={`ward-rank-${p.code}`} className={`border-b border-brand-border ${selected === p.code ? 'bg-brand-light' : ''}`}>
                <button aria-expanded={selected === p.code} className="flex min-h-16 w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-brand-light focus-visible:outline-brand-blue" onClick={() => setSelected(selected === p.code ? null : p.code)}>
                  <span className={`w-7 shrink-0 rounded-md py-1 text-center font-bold ${rank && rank <= 3 ? 'bg-brand-light text-brand-blue' : 'text-slate-500'}`}>{rank ?? '—'}</span>
                  <span className="min-w-0 flex-1"><strong className="text-brand-deep">{p.name}</strong> <span className="text-xs text-slate-500">{p.zone} #{p.code}</span>
                    <span className="mt-1 block text-xs text-slate-600">{p.total_count ?? '—'} reports · {percent == null ? '—' : percent + '%'} resolved</span></span>
                  <strong aria-label={`${count ?? 'Unknown'} ${metric}`}>{count ?? '—'}</strong>
                </button>
                {selected === p.code && <div className="flex flex-wrap gap-4 px-4 pb-3 text-sm text-brand-blue"><span>{p.authority}</span><a onClick={onNavigate} className="underline" href={`/map?city=${slug}&ward=${encodeURIComponent(p.code)}`}>Show on map</a><a className="underline" href={`/chronic/${slug}?ward=${encodeURIComponent(p.name)}`}>Recurring spots</a></div>}
              </li>
            })}</ol>
          </div>
        </section>
        <section aria-label="Ward search and map" className="order-1 min-w-0 lg:order-2">
          <div className="flex gap-2"><input aria-label="Find your ward by name or number" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find your ward: name or number" className="min-w-0 flex-1 rounded-2xl border border-brand-border bg-brand-light px-4 py-3 text-sm text-brand-deep focus-visible:outline-brand-blue" /><button onClick={locate} disabled={!features.length} className="flex items-center gap-2 rounded-2xl border border-brand-border bg-brand-light px-3 text-sm font-semibold text-brand-blue hover:bg-brand-border disabled:opacity-60"><LocateIcon className="size-4" />Near me</button></div>
          {locationMessage && <p role="status" className="mt-2 text-sm">{locationMessage}</p>}
          <div className="my-3 flex flex-wrap gap-2">{[['open','All unresolved reports'],['missed','Door-to-door missed']].map(([id,label]) => <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)} className={`rounded-full border px-3 py-2 text-sm font-semibold ${mode === id ? 'border-brand-blue bg-brand-blue text-white' : 'border-brand-border bg-brand-light text-brand-deep hover:bg-brand-border'}`}>{label}</button>)}</div>
          {features.length > 0 && <div className="mx-auto max-w-[min(100%,35dvh)] lg:max-w-full"><WardRankMap wards={features} rows={rows} metric={metric} selected={selected} onSelect={reveal} /></div>}
        </section>
      </div>
    </>
  )
}
