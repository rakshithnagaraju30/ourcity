import { useCallback, useEffect, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { CLEANUP_COMPLAINTS, cleanupPhotoUrl } from '../../lib/cleanupReview'

// Clearances from the last 7 days, before and after side by side.
// Rejecting reopens the spot and puts it back on the worker's Today screen.
function timeAgo(iso) {
  const h = Math.round((Date.now() - new Date(iso).getTime()) / 3600000)
  return h < 1 ? 'just now' : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

export default function Verify() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 7 * 86400000).toISOString()
    const { data, error } = await opsSupabase
      .from('clearances')
      .select('id, created_at, distance_from_report_m, review_status, community_verified_at, proof_accuracy_m, after_photo_url, workers(name), reports!clearances_report_id_fkey(id, photo_url, landmark, area_name)')
      .gte('created_at', since)
      .order('review_status', { ascending: false }) // pending first
      .order('created_at', { ascending: false })
    if (error) setError("Couldn't load clearances.")
    else {
      const complaints = data.length
        ? await opsSupabase.rpc('office_clearance_complaints', { p_ids: data.map((row) => row.id) })
        : { data: [] }
      setError(complaints.error ? "Couldn't load community complaints." : null)
      const byClearance = new Map()
      for (const complaint of complaints.data ?? []) {
        const list = byClearance.get(complaint.clearance_id) ?? []
        list.push(complaint)
        byClearance.set(complaint.clearance_id, list)
      }
      setRows(data.map((row) => ({ ...row, complaints: byClearance.get(row.id) ?? [] })))
    }
  }, [])

  useEffect(() => {
    // Loads asynchronously; state is only set once the request returns.
    Promise.resolve().then(load)
  }, [load])

  async function review(id, approve) {
    setBusy(id)
    const { error } = await opsSupabase.rpc('review_clearance', { p_clearance_id: id, p_approve: approve })
    setBusy(null)
    if (error) setError("Couldn't save that decision.")
    load()
  }

  return (
    <section>
      <h1 className="text-base font-medium">Verify</h1>
      <p className="mt-1 text-sm text-neutral-500">Clearances from the last 7 days.</p>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      {rows?.length === 0 && <p className="mt-6 text-sm text-neutral-500">Nothing to verify.</p>}
      {rows === null && <p className="mt-6 text-sm text-neutral-400">Loading…</p>}

      <ul className="mt-6 grid gap-4 lg:grid-cols-2">
        {rows?.map((c) => (
          <li key={c.id} className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="grid grid-cols-2 gap-2">
              {[
                ['Before', c.reports?.photo_url],
                ['After', cleanupPhotoUrl(c.after_photo_url)],
              ].map(([label, url]) => (
                <figure key={label}>
                  <img src={url} alt={`${label} photo`} loading="lazy" className="aspect-[4/3] w-full rounded-lg bg-neutral-100 object-cover" />
                  <figcaption className="mt-1 text-xs text-neutral-400">{label}</figcaption>
                </figure>
              ))}
            </div>
            <p className="mt-3 text-sm font-medium text-neutral-900">{c.reports?.landmark || c.reports?.area_name || 'Spot'}</p>
            <p className="text-xs text-neutral-500">
              {c.workers?.name ?? 'Worker'} · {timeAgo(c.created_at)} · {Math.round(c.distance_from_report_m ?? 0)} m from the report
            </p>
            {c.proof_accuracy_m != null && <p className="text-xs text-neutral-500">Android GPS accuracy ±{Math.round(c.proof_accuracy_m)} m</p>}
            {c.community_verified_at && c.review_status !== 'rejected' && <p className="mt-2 text-sm text-brand-action">Verified by community</p>}
            {c.complaints.length > 0 && (
              <ul className="mt-2 space-y-1 text-sm text-neutral-700" aria-label="Community complaints">
                {c.complaints.map((complaint, index) => (
                  <li key={index}>
                    {CLEANUP_COMPLAINTS[complaint.reason]}
                    {complaint.explanation && <p className="break-words text-neutral-500">{complaint.explanation}</p>}
                  </li>
                ))}
              </ul>
            )}
            {c.review_status === 'pending' ? (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => review(c.id, true)}
                  className="h-10 flex-1 rounded-full bg-brand-action text-sm font-medium text-white disabled:bg-neutral-200 disabled:text-neutral-400"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => review(c.id, false)}
                  className="h-10 flex-1 rounded-full border border-neutral-200 bg-white text-sm font-medium text-neutral-900 disabled:text-neutral-400"
                >
                  Reject
                </button>
              </div>
            ) : (
              <p className={`mt-3 text-sm font-medium ${c.review_status === 'approved' ? 'text-brand-action' : 'text-red-600'}`}>
                {c.review_status === 'approved' ? 'Approved' : 'Rejected — spot reopened'}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
