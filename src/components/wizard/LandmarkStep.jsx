import { Spinner } from '../icons'
import { rateLimitText } from '../../lib/rateLimit'

export default function LandmarkStep({ state, dailyLimit, onChange, onSubmit }) {
  const { landmark, submitting, submitError, rateLimited } = state
  const skip = !landmark.trim()

  return (
    <form className="flex flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); onSubmit({ skip }) }}>
      <h2 className="text-2xl font-bold text-slate-900"><label htmlFor="report-landmark">Landmark</label></h2>
      <p id="report-landmark-hint" className="mt-2 text-sm text-slate-600">A nearby shop, junction, or building is enough.</p>
      <input id="report-landmark" value={landmark} maxLength={120} onChange={(e) => onChange({ landmark: e.target.value })}
        placeholder="Near the bus stop" aria-describedby="report-landmark-hint"
        className="mt-4 min-h-12 rounded-xl border border-slate-300 px-4 text-base" />

      <div className="sticky bottom-0 mt-auto bg-white pt-4">
        {submitError && <p role="alert" className="mb-2 text-sm text-rose-800">{submitError}</p>}
        {rateLimited && <p role="status" className="mb-2 text-sm text-slate-600">{rateLimitText(dailyLimit)}</p>}
        <button type="submit" disabled={Boolean(submitting) || rateLimited} className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold disabled:opacity-50 ${skip && !submitError ? 'bg-slate-100 text-slate-900' : 'bg-brand-action text-white'}`}>
          {submitting ? <><Spinner /> Submitting…</> : submitError ? 'Retry submission' : skip ? 'Skip and submit' : 'Submit report'}
        </button>
      </div>
    </form>
  )
}
