import { useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { REOPEN_STEPS, reopenStep } from './definitions'
import { Defined, ErrorLine, selectClass } from './ui'
import { fmtHours, fmtPct } from './format'
import { saveCsv } from '../../lib/csv'

// One row per ward, worst reopen rate first. Only the reopen-rate column is
// coloured: colouring every column makes the table unreadable.

const COLUMNS = [
  { key: 'name', label: 'Ward', type: 'text' },
  { key: 'zone', label: 'Zone', type: 'text' },
  { key: 'open_count', label: 'Open', type: 'num', def: 'open' },
  { key: 'cleared_count', label: 'Cleared', type: 'num', def: 'cleared' },
  { key: 'median_hours_to_clear', label: 'Median hours', type: 'num', def: 'median' },
  { key: 'reopen_rate', label: 'Reopen rate', type: 'num', def: 'reopen' },
  { key: 'sla_breached', label: 'SLA breached', type: 'num', def: 'sla' },
  { key: 'black_spots', label: 'Black spots', type: 'num', def: 'blackSpots' },
]

function compare(a, b, key, dir) {
  const x = a[key]
  const y = b[key]
  // Missing values (no clearances yet) always sink to the bottom.
  if (x == null && y == null) return 0
  if (x == null) return 1
  if (y == null) return -1
  const c = typeof x === 'string' ? x.localeCompare(y, 'en', { numeric: true }) : Number(x) - Number(y)
  return dir === 'asc' ? c : -c
}

function downloadCsv(rows, filename) {
  const header = ['ward', 'ward_code', 'zone', 'open', 'cleared', 'median_hours_to_clear', 'reopen_rate', 'sla_breached', 'black_spots']
  const lines = rows.map((r) => [
    r.name, r.code, r.zone, r.open_count, r.cleared_count,
    r.median_hours_to_clear == null ? '' : Number(r.median_hours_to_clear).toFixed(1),
    r.reopen_rate == null ? '' : Number(r.reopen_rate).toFixed(4), r.sla_breached, r.black_spots,
  ])
  saveCsv(filename, [header, ...lines])
}

export default function Wards({ admin, defs }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(false)
  const [sort, setSort] = useState({ key: 'reopen_rate', dir: 'desc' })
  const [zone, setZone] = useState('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    opsSupabase
      .from('dashboard_ward_metrics')
      .select('jurisdiction_id, name, code, zone, open_count, cleared_count, median_hours_to_clear, reopen_rate, sla_breached, black_spots')
      .then(({ data, error }) => {
        if (error) setError(true)
        else setRows(data)
      })
  }, [])

  const zones = useMemo(() => [...new Set((rows ?? []).map((r) => r.zone).filter(Boolean))].sort(), [rows])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (rows ?? [])
      .filter((r) => (zone === 'all' || r.zone === zone) && (!q || r.name.toLowerCase().includes(q) || String(r.code).toLowerCase().includes(q)))
      .sort((a, b) => compare(a, b, sort.key, sort.dir) || a.name.localeCompare(b.name, 'en', { numeric: true }))
  }, [rows, zone, query, sort])

  function toggleSort(col) {
    setSort((s) => (s.key === col.key ? { key: col.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: col.key, dir: col.type === 'text' ? 'asc' : 'desc' }))
  }

  const scopeName = (admin.zone?.name ?? admin.city.name).replace(/[^\w-]+/g, '-').toLowerCase()

  return (
    <div className="mx-auto max-w-6xl p-8">
      <h1 className="text-base font-medium">Wards</h1>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="ward-search" className="sr-only">Find a ward</label>
        <input
          id="ward-search"
          type="search"
          placeholder="Find a ward"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-10 w-56 rounded-xl border border-neutral-200 bg-white px-3 text-sm"
        />
        {zones.length > 1 && (
          <select aria-label="Zone" value={zone} onChange={(e) => setZone(e.target.value)} className={selectClass}>
            <option value="all">All zones</option>
            {zones.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        )}
        <p className="text-sm text-neutral-500">{shown.length} wards</p>
        <button
          type="button"
          onClick={() => downloadCsv(shown, `ward-metrics-${scopeName}-${new Date().toISOString().slice(0, 10)}.csv`)}
          disabled={!shown.length}
          className="ml-auto h-10 rounded-full border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
        >
          Download CSV
        </button>
      </div>
      <p className="mt-3 flex items-center gap-3 text-xs text-neutral-500">
        Reopen rate:
        {REOPEN_STEPS.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span className={`size-3 rounded-sm ${s.className}`} aria-hidden="true" />
            {s.label}
          </span>
        ))}
      </p>
      {error && <ErrorLine>Couldn't load wards.</ErrorLine>}

      <div className="mt-3 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={`px-4 py-3 font-medium ${c.type === 'num' ? 'text-right' : ''}`}
                >
                  <span className={`inline-flex items-center gap-1 ${c.type === 'num' ? 'flex-row-reverse' : ''}`}>
                    {c.def ? <Defined definition={defs[c.def]}>{c.label}</Defined> : c.label}
                    <button type="button" onClick={() => toggleSort(c)} aria-label={`Sort by ${c.label}`} className="flex size-6 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100">
                      {sort.key === c.key ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}
                    </button>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows === null && !error && (
              <tr>
                <td colSpan={COLUMNS.length} className="px-4 py-6 text-neutral-400">Loading…</td>
              </tr>
            )}
            {shown.map((r) => {
              const step = reopenStep(r.reopen_rate)
              return (
                <tr key={r.jurisdiction_id} className="border-b border-neutral-100 last:border-0">
                  <td className="px-4 py-2.5 text-neutral-900">{r.name}</td>
                  <td className="px-4 py-2.5 text-neutral-700">{r.zone || '—'}</td>
                  <td className="px-4 py-2.5 text-right text-neutral-900">{r.open_count}</td>
                  <td className="px-4 py-2.5 text-right text-neutral-900">{r.cleared_count}</td>
                  <td className="px-4 py-2.5 text-right text-neutral-900">{fmtHours(r.median_hours_to_clear)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {step ? (
                      <span className={`inline-flex h-6 min-w-16 items-center justify-end rounded-full px-2.5 font-medium ${step.className}`}>{fmtPct(r.reopen_rate)}</span>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right text-neutral-900">{r.sla_breached}</td>
                  <td className="px-4 py-2.5 text-right text-neutral-900">{r.black_spots}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
