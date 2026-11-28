import { useState } from 'react'
import { MAP_SPOT_TYPES } from '../lib/status'
import { SEVERITY } from '../lib/severity'
import { PinIcon } from './icons'
import FilterMenu from './FilterMenu'

function NavIcon({ kind }) {
  const paths = {
    map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z M9 3v15 M15 6v15',
    wards: 'M3 21h18 M5 21V11h4v10 M10 21V7h4v14 M15 21V3h4v18',
    analytics: 'M3 3v18h18 M7 16l4-5 4 2 5-6 M16 7h4v4',
    truck: 'M2 5h12v12H2z M14 9h4l4 4v4h-8 M8 17a2 2 0 1 1-4 0 M20 17a2 2 0 1 1-4 0',
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0"><path d={paths[kind]} /></svg>
}

export function DashboardNav({ cities, city, onChoose, onNavigate, leaderboard = false }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const slug = encodeURIComponent(city?.slug ?? '')
  const navItem = 'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold hover:bg-slate-50 lg:gap-4 lg:px-4 lg:py-3.5 lg:text-base'
  function follow(event) {
    onNavigate(event)
    if (event.defaultPrevented) setMenuOpen(false)
  }
  return (
    <aside className="relative z-10 flex shrink-0 flex-col bg-white px-3 py-2 shadow-[2px_0_18px_#15253c12] lg:w-[var(--rail-width)] lg:px-5 lg:py-7">
      <div className="flex items-center justify-between gap-2 lg:contents">
        <a onClick={follow} href="/" aria-label="OurCity home" className="px-2 text-2xl font-bold tracking-tight lg:px-3 lg:text-4xl">Our<span className="text-red-600">City</span></a>
        <label className="ml-auto flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-1.5 text-sm lg:order-last lg:mt-auto lg:ml-0 lg:py-3">
          <PinIcon /><select aria-label="Choose city" value={city?.slug ?? ''} onChange={(e) => onChoose(e.target.value)} className="min-w-0 flex-1 font-semibold">
            {!city && <option value="">Select city</option>}
            {cities.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
        </label>
        <button aria-controls="dashboard-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold lg:hidden">Menu</button>
      </div>
      <nav id="dashboard-navigation" aria-label="Dashboard" className={`${menuOpen ? 'flex' : 'hidden'} absolute inset-x-0 top-full max-h-[70dvh] flex-col gap-1 overflow-auto bg-white p-3 shadow-lg lg:static lg:mt-8 lg:flex lg:p-0 lg:shadow-none`}>
        <a onClick={follow} aria-current={leaderboard ? undefined : 'page'} href={city ? `/?city=${slug}` : '/'} className={navItem + (leaderboard ? '' : ' bg-red-50 text-red-800')}><NavIcon kind="map" />Community map</a>
        <a onClick={follow} aria-current={leaderboard ? 'page' : undefined} href={`/leaderboard?city=${slug}`} className={navItem + (leaderboard ? ' bg-red-50 text-red-800' : '')}><NavIcon kind="wards" />Ward leaderboard</a>
        <a href={`/missed-collection-analytics?city=${slug}`} target="_blank" rel="noopener noreferrer" className={navItem}>
          <NavIcon kind="analytics" />Analytics<span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a href={`${import.meta.env.BASE_URL}downloads/ourcity-cleanup-driver.apk`} download className={navItem}>
          <NavIcon kind="truck" />
          <span>Cleanup Driver App<span className="block text-xs font-normal text-slate-600">Download Android APK</span></span>
        </a>
      </nav>
    </aside>
  )
}

const severityOptions = Object.entries(SEVERITY).map(([value, level]) => ({ value, label: level.label, color: level.color }))

export function DashboardFilters({ wards, onWard, severity, setSeverity, status, setStatus, count }) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const matches = term ? (wards?.features ?? []).filter(({ properties: p }) =>
    [p.name, p.code].some((v) => String(v).toLowerCase().includes(term))).slice(0, 8) : []
  function choose(ward) {
    setQuery('')
    onWard(ward)
  }

  return (
    <div className="pointer-events-none flex flex-wrap items-start gap-2 p-3 sm:p-5">
      <div className="pointer-events-auto relative w-full max-w-sm" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setQuery('') }}>
        <form onSubmit={(e) => { e.preventDefault(); if (onWard && matches[0]) choose(matches[0]) }} className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 shadow-md">
          <svg aria-hidden="true" className="size-5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg>
          <input aria-label="Search wards by name or number" onKeyDown={(e) => { if (e.key === 'Escape') setQuery('') }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ward name or number" className="h-11 w-full bg-transparent text-sm outline-none focus-visible:underline" />
        </form>
        {term && <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-[35dvh] overflow-auto rounded-xl bg-white p-2 shadow-lg">
          {matches.length ? matches.map((w) => <button key={w.id} disabled={!onWard} onClick={() => choose(w)} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-red-50">{w.properties.name} · {w.properties.code}</button>) : <p className="p-2 text-sm">No matching wards</p>}
        </div>}
      </div>
      <FilterMenu label="All Severity" options={severityOptions} value={severity} onChange={setSeverity} />
      <FilterMenu label="All Status" options={MAP_SPOT_TYPES} value={status} onChange={setStatus} />
      <p role="status" className={'self-center rounded-full bg-white px-3 py-1.5 text-xs font-semibold shadow-sm ' + (count.error ? 'text-red-700' : 'text-slate-600')}>{count.text}</p>
    </div>
  )
}
