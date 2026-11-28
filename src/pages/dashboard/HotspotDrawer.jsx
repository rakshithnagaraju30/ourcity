import { useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { HOTSPOT_CAUSES, causeInfo } from '../../lib/hotspotCauses'
import { CATEGORIES } from '../../lib/categories'
import { ChevronLeftIcon } from '../../components/icons'
import PhotoRedactor from './PhotoRedactor'
import { Defined, ErrorLine } from './ui'
import { fmtDate } from './format'

// One hotspot cell: every photo oldest first (so a recurring spot is
// visually undeniable), the reported -> cleared -> reported again timeline,
// and the ROOT CAUSE. There is deliberately no "send someone to clean it"
// button: cleaning again is what already failed here.

const ROLE = { councillor: 'Councillor', mla: 'MLA', mp: 'MP', commissioner: 'Commissioner' }
const categoryLabel = (v) => CATEGORIES.find((c) => c.value === v)?.label ?? v

function timeline(reports) {
  const ev = []
  for (const r of reports) {
    ev.push({ at: r.created_at, kind: 'reported', report: r })
    if (r.first_cleared_at) ev.push({ at: r.first_cleared_at, kind: 'cleared', report: r })
    if (r.cleared_at && r.first_cleared_at && new Date(r.cleared_at) > new Date(r.first_cleared_at)) {
      ev.push({ at: r.cleared_at, kind: 'cleared_again', report: r })
    }
  }
  ev.sort((a, b) => new Date(a.at) - new Date(b.at))
  let clearedBefore = false
  return ev.map((e) => {
    const label =
      e.kind === 'reported'
        ? clearedBefore
          ? 'Reported again'
          : 'Reported'
        : e.kind === 'cleared'
          ? 'Marked cleared'
          : 'Marked cleared again'
    if (e.kind !== 'reported') clearedBefore = true
    return { ...e, label }
  })
}

function isCurrent(rep) {
  const today = new Date().toISOString().slice(0, 10)
  return (!rep.term_start || rep.term_start <= today) && (!rep.term_end || rep.term_end >= today)
}

export default function HotspotDrawer({ cell, defs, onBack, onCauseSaved }) {
  const [reports, setReports] = useState(null)
  const [reps, setReps] = useState(null)
  const [error, setError] = useState(null)
  const [cause, setCause] = useState(cell.cause_is_set ? cell.cause : cell.suggested_cause)
  const [note, setNote] = useState(cell.cause_note ?? '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [checking, setChecking] = useState(null) // report being checked for faces / plates

  useEffect(() => {
    let cancelled = false
    const ids = (cell.report_ids ?? []).slice(0, 200)
    Promise.all([
      opsSupabase
        .from('dashboard_reports')
        .select('id, photo_url, thumb_url, after_photo_url, category, severity, status, created_at, first_cleared_at, cleared_at, reopened_count, photos_checked_at')
        .in('id', ids)
        .order('created_at'),
      cell.jurisdiction_id
        ? opsSupabase.from('representatives').select('id, role, name, party, term_start, term_end').eq('jurisdiction_id', cell.jurisdiction_id)
        : Promise.resolve({ data: [] }),
    ]).then(([r, p]) => {
      if (cancelled) return
      if (r.error || p.error) setError("Couldn't load this spot's reports.")
      setReports(r.data ?? [])
      setReps((p.data ?? []).filter(isCurrent))
    })
    return () => {
      cancelled = true
    }
  }, [cell.report_ids, cell.jurisdiction_id])

  const events = useMemo(() => (reports ? timeline(reports) : []), [reports])
  const suggested = causeInfo(cell.suggested_cause)

  async function saveCause(e) {
    e.preventDefault()
    setSaving(true)
    setSaved(false)
    const { error } = await opsSupabase.rpc('set_hotspot_cause', { p_cell_id: cell.cell_id, p_cause: cause, p_note: note })
    setSaving(false)
    if (error) {
      setError("Couldn't save the cause.")
      return
    }
    setSaved(true)
    onCauseSaved(cell.cell_id, cause, note.trim() || null)
  }

  function onPhotoChanged(reportId, patch) {
    setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, ...patch } : r)))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-neutral-200 px-3 py-3">
        <button type="button" onClick={onBack} aria-label="Back to the list" className="flex size-10 items-center justify-center rounded-full hover:bg-neutral-100">
          <ChevronLeftIcon />
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-base font-medium">{cell.place || 'No landmark given'}</h2>
          <p className="text-xs text-neutral-500">{cell.ward_name ?? 'Outside ward boundaries'}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-8">
        <dl className="mt-4 grid grid-cols-3 gap-4">
          <div>
            <dt className="text-xs text-neutral-500"><Defined definition={defs.total}>Reports</Defined></dt>
            <dd className="text-xl font-medium">{cell.total_reports}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500"><Defined definition={defs.recurrences}>Came back</Defined></dt>
            <dd className="text-xl font-medium">{cell.recurrences}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500"><Defined definition={defs.activeMonths}>Active months</Defined></dt>
            <dd className="text-xl font-medium">{cell.active_periods}</dd>
          </div>
        </dl>

        {cell.is_black_spot && (
          <p className="mt-4 rounded-xl border border-neutral-900 p-3 text-sm text-neutral-900">
            <span className="font-medium">Black spot.</span> Marked clean and came back {cell.recurrences} times over {cell.active_periods} months. Cleaning it again will not stop it — the cause below has to be fixed.
          </p>
        )}
        {error && <ErrorLine>{error}</ErrorLine>}

        <h3 className="mt-6 text-sm font-medium">Photos, oldest first</h3>
        <div className="mt-2 flex gap-3 overflow-x-auto pb-2">
          {reports === null && <div className="h-32 w-40 shrink-0 animate-pulse rounded-xl bg-neutral-100" aria-hidden="true" />}
          {reports?.map((r) => (
            <figure key={r.id} className="w-40 shrink-0">
              <img src={r.thumb_url || r.photo_url} alt={`Reported ${fmtDate(r.created_at)}`} loading="lazy" className="h-32 w-40 rounded-xl bg-neutral-100 object-cover" />
              <figcaption className="mt-1 text-xs text-neutral-500">{fmtDate(r.created_at)}</figcaption>
              <button
                type="button"
                onClick={() => setChecking(r)}
                className={`mt-1 h-8 rounded-full px-3 text-xs font-medium ${
                  r.photos_checked_at ? 'text-neutral-500' : 'border border-neutral-200 bg-white text-neutral-900'
                }`}
              >
                {r.photos_checked_at ? 'Photos checked' : 'Check for faces / plates'}
              </button>
            </figure>
          ))}
        </div>
        {(cell.report_ids?.length ?? 0) > 200 && <p className="text-xs text-neutral-400">Showing the first 200 of {cell.report_ids.length}.</p>}

        <h3 className="mt-6 text-sm font-medium">Timeline</h3>
        <ol className="mt-2 border-l border-neutral-200">
          {events.map((e, i) => (
            <li key={`${e.report.id}-${e.kind}-${i}`} className="relative pb-3 pl-4">
              <span
                className={`absolute top-1.5 -left-1 size-2 rounded-full ${e.kind === 'reported' ? 'bg-red-500' : 'bg-emerald-600'}`}
                aria-hidden="true"
              />
              <p className="text-sm text-neutral-900">
                {e.label} <span className="text-neutral-500">· {fmtDate(e.at)}</span>
              </p>
              {e.kind === 'reported' && <p className="text-xs text-neutral-500">{categoryLabel(e.report.category)}</p>}
              {e.kind === 'cleared' && e.report.reopened_count > 0 && (
                <p className="text-xs text-neutral-500">
                  Reopened afterwards{e.report.reopened_count > 1 ? ` ${e.report.reopened_count} times` : ''}
                </p>
              )}
            </li>
          ))}
        </ol>

        <form onSubmit={saveCause} className="mt-6 rounded-xl border border-neutral-200 p-4">
          <h3 className="text-sm font-medium">Root cause</h3>
          <p className="mt-1 text-xs text-neutral-500">
            {cell.suggested_cause === 'unknown' ? 'No suggestion. ' : `Suggested: ${suggested.label}. `}
            {cell.suggestion_reason}
          </p>
          <fieldset className="mt-3 flex flex-col gap-1">
            <legend className="sr-only">Cause</legend>
            {HOTSPOT_CAUSES.map((c) => (
              <label key={c.value} className="flex min-h-10 items-center gap-2 text-sm text-neutral-900">
                <input type="radio" name="cause" value={c.value} checked={cause === c.value} onChange={() => setCause(c.value)} className="size-4 accent-neutral-900" />
                {c.label}
                {c.value === cell.suggested_cause && c.value !== 'unknown' && <span className="text-xs text-neutral-500">(suggested)</span>}
              </label>
            ))}
          </fieldset>
          <p className="mt-3 rounded-xl bg-neutral-50 p-3 text-sm text-neutral-700">
            <span className="font-medium text-neutral-900">What stops it coming back: </span>
            {causeInfo(cause).action}
          </p>
          <label htmlFor="cause-note" className="mt-3 block text-xs text-neutral-500">
            Note (what was found, what was done)
          </label>
          <textarea
            id="cause-note"
            maxLength={500}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1 w-full rounded-xl border border-neutral-200 p-3 text-sm"
          />
          <div className="mt-3 flex items-center gap-3">
            <button type="submit" disabled={saving} className="h-10 rounded-full bg-brand-action px-5 text-sm font-medium text-white disabled:bg-neutral-200 disabled:text-neutral-400">
              {saving ? 'Saving…' : 'Save cause'}
            </button>
            {saved && <p className="text-sm text-neutral-500">Saved</p>}
            {!saved && cell.cause_set_at && <p className="text-xs text-neutral-400">Last set {fmtDate(cell.cause_set_at)}</p>}
          </div>
        </form>

        <h3 className="mt-6 text-sm font-medium">Nearest bin</h3>
        <p className="mt-1 text-sm text-neutral-700">
          {cell.bins_loaded ? `${Math.round(cell.nearest_bin_m)} m from the centre of this spot` : 'No bin data loaded'}
        </p>

        <h3 className="mt-6 text-sm font-medium">Ward representatives</h3>
        <p className="text-xs text-neutral-400">Public record of who covers this ward.</p>
        {reps === null ? null : reps.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">{cell.jurisdiction_id ? 'No representatives loaded for this ward.' : 'This spot is outside the ward boundaries.'}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-1">
            {reps.map((p) => (
              <li key={p.id} className="text-sm text-neutral-900">
                {p.name} <span className="text-neutral-500">· {ROLE[p.role] ?? p.role}{p.party ? `, ${p.party}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {checking && <PhotoRedactor report={checking} onClose={() => setChecking(null)} onChanged={onPhotoChanged} />}
    </div>
  )
}
