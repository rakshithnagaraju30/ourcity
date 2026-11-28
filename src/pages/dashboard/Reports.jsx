import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { CATEGORIES } from '../../lib/categories'
import { SEVERITY } from '../../lib/severity'
import { statusInfo } from '../../lib/status'
import { useReportDetail } from '../../hooks/useReportDetail'
import ReportDetailPanel from '../../components/ReportDetailPanel'
import PhotoRedactor from './PhotoRedactor'
import { ErrorLine, selectClass } from './ui'
import { fmtDate } from './format'

// Every report in scope (RLS decides which), filtered in the database.
// A row opens the same detail panel the public sees.
const PAGE = 100
const SELECT = 'id, lat, lng, photo_url, thumb_url, after_photo_url, category, severity, status, landmark, area_name, created_at, sla_due_at, reopened_count, photos_checked_at, ward_id, ward_name'
const categoryLabel = (v) => CATEGORIES.find((c) => c.value === v)?.label ?? v
const EMPTY = { status: 'all', severity: 'all', category: 'all', ward: 'all', from: '', to: '', reopened: 'all', photos: 'all' }

// <input type="date"> gives a day; the range is whole days in India time.
const dayStart = (d) => `${d}T00:00:00+05:30`
const dayEnd = (d) => `${d}T23:59:59.999+05:30`

export default function Reports({ admin }) {
  const [filters, setFilters] = useState(EMPTY)
  const [page, setPage] = useState(0)
  const [result, setResult] = useState({ rows: null, count: 0, at: 0 })
  const [wards, setWards] = useState([])
  const [error, setError] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [checking, setChecking] = useState(null)
  const cities = useMemo(() => [admin.city], [admin.city])
  const detail = useReportDetail(selectedId, cities)

  useEffect(() => {
    opsSupabase
      .from('dashboard_ward_metrics')
      .select('jurisdiction_id, name')
      .order('name')
      .then(({ data }) => setWards(data ?? []))
  }, [])

  useEffect(() => {
    let cancelled = false
    let q = opsSupabase.from('dashboard_reports').select(SELECT, { count: 'exact' })
    const f = filters
    if (f.status === 'active') q = q.neq('status', 'cleared')
    else if (f.status !== 'all') q = q.eq('status', f.status)
    if (f.severity !== 'all') q = q.eq('severity', Number(f.severity))
    if (f.category !== 'all') q = q.eq('category', f.category)
    if (f.ward !== 'all') q = q.eq('ward_id', Number(f.ward))
    if (f.from) q = q.gte('created_at', dayStart(f.from))
    if (f.to) q = q.lte('created_at', dayEnd(f.to))
    if (f.reopened !== 'all') q = q.eq('was_reopened', f.reopened === 'yes')
    if (f.photos === 'unchecked') q = q.is('photos_checked_at', null)
    q.order('created_at', { ascending: false })
      .range(page * PAGE, page * PAGE + PAGE - 1)
      .then(({ data, count, error }) => {
        if (cancelled) return
        setError(Boolean(error))
        setResult({ rows: data ?? [], count: count ?? 0, at: Date.now() })
      })
    return () => {
      cancelled = true
    }
  }, [filters, page])

  function set(key, value) {
    setFilters((f) => ({ ...f, [key]: value }))
    setPage(0)
  }

  const onPhotoChanged = useCallback((id, patch) => {
    setResult((r) => ({ ...r, rows: r.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) }))
  }, [])

  const pages = Math.max(1, Math.ceil(result.count / PAGE))
  const now = result.at // when this page was fetched

  return (
    <div className="mx-auto max-w-6xl p-8">
      <h1 className="text-base font-medium">Reports</h1>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <select aria-label="Status" value={filters.status} onChange={(e) => set('status', e.target.value)} className={selectClass}>
          <option value="all">All statuses</option>
          <option value="active">Not cleared</option>
          <option value="open">Open</option>
          <option value="in_progress">Being cleared</option>
          <option value="cleared">Cleared</option>
        </select>
        <select aria-label="Severity" value={filters.severity} onChange={(e) => set('severity', e.target.value)} className={selectClass}>
          <option value="all">All severities</option>
          {Object.entries(SEVERITY).reverse().map(([value, level]) => <option key={value} value={value}>{level.label}</option>)}
        </select>
        <select aria-label="Category" value={filters.category} onChange={(e) => set('category', e.target.value)} className={selectClass}>
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <select aria-label="Ward" value={filters.ward} onChange={(e) => set('ward', e.target.value)} className={`${selectClass} max-w-56`}>
          <option value="all">All wards</option>
          {wards.map((w) => (
            <option key={w.jurisdiction_id} value={String(w.jurisdiction_id)}>{w.name}</option>
          ))}
        </select>
        <select aria-label="Reopened" value={filters.reopened} onChange={(e) => set('reopened', e.target.value)} className={selectClass}>
          <option value="all">Reopened or not</option>
          <option value="yes">Reopened</option>
          <option value="no">Never reopened</option>
        </select>
        <select aria-label="Photos" value={filters.photos} onChange={(e) => set('photos', e.target.value)} className={selectClass}>
          <option value="all">All photos</option>
          <option value="unchecked">Photos not checked</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-neutral-500">
          From
          <input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} className={selectClass} />
        </label>
        <label className="flex items-center gap-2 text-sm text-neutral-500">
          To
          <input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} className={selectClass} />
        </label>
        {JSON.stringify(filters) !== JSON.stringify(EMPTY) && (
          <button type="button" onClick={() => { setFilters(EMPTY); setPage(0) }} className="h-10 rounded-full px-3 text-sm text-neutral-500 hover:bg-neutral-100">
            Clear filters
          </button>
        )}
      </div>
      {error && <ErrorLine>Couldn't load reports.</ErrorLine>}

      <div className="mt-4 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Spot</th>
              <th scope="col" className="px-4 py-3 font-medium">Ward</th>
              <th scope="col" className="px-4 py-3 font-medium">Category</th>
              <th scope="col" className="px-4 py-3 font-medium">Severity</th>
              <th scope="col" className="px-4 py-3 font-medium">Status</th>
              <th scope="col" className="px-4 py-3 font-medium">Reported</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Reopened</th>
              <th scope="col" className="px-4 py-3 font-medium">Photos</th>
            </tr>
          </thead>
          <tbody>
            {result.rows === null && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-neutral-400">Loading…</td>
              </tr>
            )}
            {result.rows?.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-neutral-500">No reports match these filters.</td>
              </tr>
            )}
            {result.rows?.map((r) => {
              const st = statusInfo(r.status)
              const sev = SEVERITY[r.severity]
              const overdue = r.status !== 'cleared' && r.sla_due_at && new Date(r.sla_due_at).getTime() < now
              return (
                <tr key={r.id} className={`border-b border-neutral-100 last:border-0 ${selectedId === r.id ? 'bg-neutral-50' : ''}`}>
                  <td className="max-w-xs px-4 py-2.5">
                    <button type="button" onClick={() => setSelectedId(r.id)} className="w-full truncate text-left text-neutral-900 hover:underline">
                      {r.landmark || r.area_name || 'No landmark'}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-neutral-700">{r.ward_name ?? '—'}</td>
                  <td className="px-4 py-2.5 text-neutral-700">{categoryLabel(r.category)}</td>
                  <td className="px-4 py-2.5">{sev ? <span className={`text-xs font-medium tracking-wide uppercase ${sev.text}`}>{sev.label}</span> : '—'}</td>
                  <td className="px-4 py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-neutral-700">
                      <span className={`size-2 rounded-full ${st?.dotClass ?? 'bg-neutral-400'}`} aria-hidden="true" />
                      {st?.label ?? r.status}
                    </span>
                    {overdue && <span className="ml-2 text-xs text-neutral-500">past SLA</span>}
                  </td>
                  <td className="px-4 py-2.5 text-neutral-700">{fmtDate(r.created_at)}</td>
                  <td className="px-4 py-2.5 text-right text-neutral-900">{r.reopened_count > 0 ? `${r.reopened_count}×` : '—'}</td>
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => setChecking(r)}
                      className={`h-8 rounded-full px-3 text-xs font-medium ${r.photos_checked_at ? 'text-neutral-500 hover:bg-neutral-100' : 'border border-neutral-200 bg-white text-neutral-900'}`}
                    >
                      {r.photos_checked_at ? 'Checked' : 'Check'}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center gap-3 text-sm text-neutral-500">
        <p>
          {result.count} reports · page {page + 1} of {pages}
        </p>
        <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="h-10 rounded-full border border-neutral-200 bg-white px-4 text-neutral-900 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400">
          Previous
        </button>
        <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} className="h-10 rounded-full border border-neutral-200 bg-white px-4 text-neutral-900 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400">
          Next
        </button>
      </div>

      {selectedId && <ReportDetailPanel detail={detail} keyboardActive={!checking} onClose={() => setSelectedId(null)} />}
      {checking && <PhotoRedactor report={checking} onClose={() => setChecking(null)} onChanged={onPhotoChanged} />}
    </div>
  )
}
