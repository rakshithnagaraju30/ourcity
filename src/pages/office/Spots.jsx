import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { statusInfo } from '../../lib/status'
import { SEVERITY, daysSince } from '../../lib/severity'

// Every report in this zone (RLS decides which), with who it is on.
// Reassigning stores an explicit assignment; "By ward" removes it again.

const selectClass = 'h-10 rounded-xl border border-neutral-200 bg-white px-3 text-sm text-neutral-900'

export default function Spots() {
  const [reports, setReports] = useState(null)
  const [workers, setWorkers] = useState([])
  const [areas, setAreas] = useState([])
  const [error, setError] = useState(null)
  const [status, setStatus] = useState('active')
  const [severity, setSeverity] = useState('all')
  const [ward, setWard] = useState('all')

  const load = useCallback(async () => {
    const [r, w, a] = await Promise.all([
      opsSupabase
        .from('reports')
        .select('id, landmark, area_name, severity, status, created_at, report_jurisdictions(jurisdiction_id, jurisdictions(name, level)), report_assignments(worker_id)')
        .order('created_at', { ascending: false })
        .limit(1000),
      opsSupabase.from('workers').select('id, name, is_active').order('name'),
      opsSupabase.from('worker_areas').select('worker_id, jurisdiction_id'),
    ])
    if (r.error || w.error || a.error) {
      setError("Couldn't load spots.")
      return
    }
    setError(null)
    setReports(r.data)
    setWorkers(w.data)
    setAreas(a.data)
  }, [])

  useEffect(() => {
    // Loads asynchronously; state is only set once the request returns.
    Promise.resolve().then(load)
  }, [load])

  const workerName = useMemo(() => Object.fromEntries(workers.map((w) => [w.id, w.name])), [workers])
  const wardWorkers = useMemo(() => {
    const byWard = {}
    for (const a of areas) (byWard[a.jurisdiction_id] ??= []).push(a.worker_id)
    return byWard
  }, [areas])

  const rows = (reports ?? []).map((r) => {
    const wardRow = (r.report_jurisdictions ?? []).find((rj) => rj.jurisdictions?.level === 'ward')
    // One assignment per report at most (report_id is its key): an object or null.
    const ra = r.report_assignments
    const explicit = (Array.isArray(ra) ? ra[0]?.worker_id : ra?.worker_id) ?? null
    const byWard = wardRow ? (wardWorkers[wardRow.jurisdiction_id] ?? []) : []
    return { ...r, wardId: wardRow?.jurisdiction_id ?? null, wardName: wardRow?.jurisdictions?.name ?? '—', explicit, byWard }
  })
  const wardOptions = [...new Map(rows.filter((r) => r.wardId).map((r) => [r.wardId, r.wardName])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const shown = rows.filter(
    (r) =>
      (status === 'all' || (status === 'active' ? r.status !== 'cleared' : r.status === status)) &&
      (severity === 'all' || String(r.severity) === severity) &&
      (ward === 'all' || String(r.wardId) === ward),
  )

  async function reassign(report, value) {
    const { error } =
      value === 'ward'
        ? await opsSupabase.from('report_assignments').delete().eq('report_id', report.id)
        : await opsSupabase.from('report_assignments').upsert({ report_id: report.id, worker_id: value }, { onConflict: 'report_id' })
    if (error) setError("Couldn't reassign that spot.")
    load()
  }

  return (
    <section>
      <h1 className="text-base font-medium">Spots</h1>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={selectClass}>
          <option value="active">Not cleared</option>
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">Being cleared</option>
          <option value="cleared">Cleared</option>
        </select>
        <select aria-label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)} className={selectClass}>
          <option value="all">All severities</option>
          {Object.entries(SEVERITY).reverse().map(([value, level]) => <option key={value} value={value}>{level.label}</option>)}
        </select>
        <select aria-label="Ward" value={ward} onChange={(e) => setWard(e.target.value)} className={selectClass}>
          <option value="all">All wards</option>
          {wardOptions.map(([id, name]) => (
            <option key={id} value={String(id)}>
              {name}
            </option>
          ))}
        </select>
        <p className="text-sm text-neutral-500">{shown.length} spots</p>
      </div>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

      <div className="mt-4 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              <th className="px-4 py-3 font-medium">Spot</th>
              <th className="px-4 py-3 font-medium">Ward</th>
              <th className="px-4 py-3 font-medium">Severity</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Open</th>
              <th className="px-4 py-3 font-medium">Assigned to</th>
            </tr>
          </thead>
          <tbody>
            {reports === null && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-neutral-400">
                  Loading…
                </td>
              </tr>
            )}
            {shown.map((r) => {
              const st = statusInfo(r.status)
              const sev = SEVERITY[r.severity]
              return (
                <tr key={r.id} className="border-b border-neutral-100 last:border-0">
                  <td className="max-w-xs px-4 py-3 text-neutral-900">
                    <a href={`/report/${r.id}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {r.landmark || r.area_name || 'No landmark'}
                    </a>
                  </td>
                  <td className="px-4 py-3 text-neutral-700">{r.wardName}</td>
                  <td className="px-4 py-3">{sev ? <span className={`text-xs font-medium tracking-wide uppercase ${sev.text}`}>{sev.label}</span> : '—'}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-neutral-700">
                      <span className={`size-2 rounded-full ${st?.dotClass ?? 'bg-neutral-400'}`} aria-hidden="true" />
                      {st?.label ?? r.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-neutral-700">{daysSince(r.created_at)} d</td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Assign ${r.landmark || 'spot'}`}
                      value={r.explicit ?? 'ward'}
                      onChange={(e) => reassign(r, e.target.value)}
                      className={`${selectClass} max-w-56`}
                    >
                      <option value="ward">
                        By ward: {r.byWard.length ? r.byWard.map((id) => workerName[id] ?? '?').join(', ') : 'nobody'}
                      </option>
                      {workers
                        .filter((w) => w.is_active)
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                    </select>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
