import { Spinner } from '../icons'
import { rateLimitText } from '../../lib/rateLimit'

const MAX_LANDMARK = 120
const MAX_DESCRIPTION = 280

export default function LandmarkStep({ state, dailyLimit, onChange, onSubmit }) {
  const { landmark, description, suggestions, submitting, submitError, rateLimited } = state
  const busy = Boolean(submitting)
  const disabled = busy || rateLimited

  return (
    <div className="flex flex-1 flex-col">
      <label htmlFor="report-landmark" className="text-base font-medium text-neutral-900">
        What's nearby?
      </label>
      <p id="report-landmark-hint" className="text-sm text-neutral-500">
        Addresses are hard to find. A landmark helps the cleaning crew.
      </p>
      <input
        id="report-landmark"
        type="text"
        value={landmark}
        onChange={(e) => onChange({ landmark: e.target.value.slice(0, MAX_LANDMARK) })}
        maxLength={MAX_LANDMARK}
        placeholder="Opposite the bus stop, next to the temple…"
        aria-describedby="report-landmark-hint"
        enterKeyHint="done"
        className="mt-4 h-14 w-full rounded-xl border border-neutral-200 px-4 text-base text-neutral-900 placeholder:text-neutral-400"
      />

      {suggestions?.length > 0 && (
        <div className="mt-3">
          <p className="mb-2 text-xs text-neutral-400">Nearby</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChange({ landmark: s.slice(0, MAX_LANDMARK) })}
                className="h-9 rounded-full bg-neutral-100 px-4 text-sm text-neutral-700"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5">
        <label htmlFor="report-description" className="mb-2 block text-sm text-neutral-500">
          Anything else?
        </label>
        <textarea
          id="report-description"
          value={description}
          onChange={(e) => onChange({ description: e.target.value.slice(0, MAX_DESCRIPTION) })}
          maxLength={MAX_DESCRIPTION}
          className="min-h-20 w-full resize-none rounded-xl border border-neutral-200 p-3 text-base text-neutral-900"
        />
        <p className="text-right text-xs text-neutral-400">
          {description.length}/{MAX_DESCRIPTION}
        </p>
      </div>

      {/* In normal flow (not position:fixed) so the sheet can scroll them
          above the on-screen keyboard. */}
      <div className="mt-auto pt-6">
        <button
          type="button"
          onClick={() => onSubmit({ skip: false })}
          disabled={disabled}
          className={`flex h-14 w-full items-center justify-center gap-2 rounded-full text-base font-medium ${
            submitting === 'submit'
              ? 'cursor-not-allowed bg-neutral-900 text-white'
              : disabled
                ? 'cursor-not-allowed bg-neutral-200 text-neutral-400'
                : 'bg-neutral-900 text-white'
          }`}
        >
          {submitting === 'submit' ? (
            <>
              <Spinner />
              Submitting…
            </>
          ) : (
            submitError ? 'Retry submission' : 'Submit report'
          )}
        </button>
        <button
          type="button"
          onClick={() => onSubmit({ skip: true })}
          disabled={disabled}
          className="mt-2 flex h-12 w-full items-center justify-center gap-2 text-sm text-neutral-500 disabled:cursor-not-allowed disabled:text-neutral-400"
        >
          {submitting === 'skip' ? (
            <>
              <Spinner className="size-4" />
              Submitting…
            </>
          ) : (
            'Skip and submit'
          )}
        </button>

        <div aria-live="polite">
          {submitError && <p role="alert" className="mt-2 text-sm text-red-600">{submitError}</p>}
          {rateLimited && <p className="mt-2 text-sm text-neutral-500">{rateLimitText(dailyLimit)}</p>}
        </div>
      </div>
    </div>
  )
}
