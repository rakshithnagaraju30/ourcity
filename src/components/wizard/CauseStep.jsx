import { CAUSES } from '../../lib/causes'
import { Spinner } from '../icons'

// Shown only when the spot already exists and is chronic. Choosing an answer
// (or "Not sure") submits the report.
export default function CauseStep({ state, rateLimitText, onAnswer }) {
  const { cause, submitting, submitError, rateLimited } = state
  const busy = Boolean(submitting)
  const disabled = busy || rateLimited

  return (
    <div className="flex flex-1 flex-col">
      <p className="text-sm text-neutral-500">Do you know why?</p>

      <div className="mt-4 flex flex-col gap-3">
        {CAUSES.map((c) => {
          const selected = cause === c.value
          return (
            <button
              key={c.value}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onAnswer(c.value)}
              className={`flex h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 text-left text-base ${
                selected
                  ? 'border-neutral-900 bg-neutral-900 text-white'
                  : 'border-neutral-200 bg-white text-neutral-900 disabled:cursor-not-allowed disabled:text-neutral-400'
              }`}
            >
              {c.question}
              {selected && submitting && <Spinner className="size-5 shrink-0" />}
            </button>
          )
        })}
      </div>

      <div className="mt-auto pt-6">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAnswer(null)}
          className="flex h-12 w-full items-center justify-center gap-2 text-sm text-neutral-500 disabled:cursor-not-allowed disabled:text-neutral-400"
        >
          {busy && !cause ? (
            <>
              <Spinner className="size-4" />
              Submitting…
            </>
          ) : (
            'Not sure'
          )}
        </button>
        <div aria-live="polite">
          {submitError && <p className="mt-2 text-sm text-red-600">{submitError}</p>}
          {rateLimited && <p className="mt-2 text-sm text-neutral-500">{rateLimitText}</p>}
        </div>
      </div>
    </div>
  )
}
