import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fingerprint } from '../lib/fingerprint'
import { CLEANUP_COMPLAINTS, CLEANUP_REVIEW_UPDATE } from '../lib/cleanupReview'

const labels = {
  pending: 'Cleanup submitted · awaiting verification',
  verified: 'Verified cleanup',
  rejected: 'Cleanup rejected · spot reopened',
}

function voteKey(review) {
  return `ourcity:cleanup-vote:${review.id ?? `route-${review.route_item_id}`}`
}

export default function CleanupVerification({ report, retry }) {
  const [review, setReview] = useState(null)
  const [voted, setVoted] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [reason, setReason] = useState('')
  const [explanation, setExplanation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let current = true
    supabase.rpc('public_clearance_review', { p_report_id: report.id }).then(({ data, error }) => {
      if (!current) return
      setReview(error ? null : data)
      if (data) {
        try { setVoted(localStorage.getItem(voteKey(data)) === '1') } catch { /* optional device hint */ }
      }
    })
    return () => { current = false }
  }, [report.id, report.status])

  async function vote(clean) {
    if (busy || voted) return
    setBusy(true)
    setError(null)
    const { data, error } = review.id
      ? await supabase.rpc('vote_clearance', {
        p_id: review.id,
        p_fingerprint: fingerprint,
        p_clean: clean,
        p_reason: clean ? null : reason,
        p_explanation: clean ? null : explanation.trim() || null,
      })
      : await supabase.rpc('vote_clean', {
        p_item_id: review.route_item_id, p_fingerprint: fingerprint, p_clean: clean,
      })
    setBusy(false)
    if (error) {
      setError('Could not save your feedback. Refresh the report or try again.')
      return
    }
    try { localStorage.setItem(voteKey(review), '1') } catch { /* the database still enforces one vote */ }
    setVoted(true)
    setChoosing(false)
    setReview({ ...review, status: data })
    if (data === 'rejected') {
      window.dispatchEvent(new Event(CLEANUP_REVIEW_UPDATE))
      retry()
    }
  }

  if (!labels[review?.status]) return null
  return (
    <section className="mx-5 mt-4 rounded-xl border border-brand-border bg-brand-canvas p-4 text-sm" aria-label="Cleanup verification">
      <p role="status" className="font-semibold text-brand-deep">{labels[review.status]}</p>
      {review.status === 'pending' && (
        voted ? <p className="mt-2 text-neutral-600">Your feedback was recorded.</p> : (
          <>
            <p className="mt-2 text-neutral-600">Is this the same location, and has the garbage actually been cleaned?</p>
            {choosing ? (
              <fieldset className="mt-3 space-y-3">
                <legend className="font-semibold">Why is the cleanup incorrect?</legend>
                {Object.entries(CLEANUP_COMPLAINTS).map(([key, label]) => (
                  <label className="flex items-center gap-2" key={key}>
                    <input type="radio" name={`cleanup-reason-${review.id}`} checked={reason === key} onChange={() => setReason(key)} />
                    {label}
                  </label>
                ))}
                <label className="block">
                  <span>Optional explanation</span>
                  <textarea className="mt-1 w-full rounded border border-neutral-300 bg-white p-2"
                    maxLength={240} value={explanation} onChange={(event) => setExplanation(event.target.value)} />
                </label>
                <div className="flex gap-2">
                  <button type="button" className="min-h-10 rounded-lg bg-brand-blue px-3 text-white disabled:opacity-50"
                    disabled={!reason || busy} onClick={() => vote(false)}>Send feedback</button>
                  <button type="button" className="min-h-10 px-3" disabled={busy} onClick={() => setChoosing(false)}>Cancel</button>
                </div>
              </fieldset>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="min-h-10 rounded-lg bg-brand-action px-3 font-medium text-white disabled:opacity-50"
                  disabled={busy} onClick={() => vote(true)}>Yes, this spot is clean</button>
                <button type="button" className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 font-medium"
                  disabled={busy} onClick={() => review.id ? setChoosing(true) : vote(false)}>Report incorrect cleanup</button>
              </div>
            )}
          </>
        )
      )}
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
    </section>
  )
}
