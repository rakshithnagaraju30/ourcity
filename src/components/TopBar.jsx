function ChevronDown() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="size-4 text-neutral-500" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
        clipRule="evenodd"
      />
    </svg>
  )
}

export default function TopBar({ cityName, status, canChoose, pickerOpen, onTogglePicker }) {
  return (
    <div className="mx-4 mt-4 flex h-12 items-center justify-between rounded-full bg-white/95 px-5 shadow-sm backdrop-blur">
      {canChoose ? (
        <button
          type="button"
          onClick={onTogglePicker}
          aria-expanded={pickerOpen}
          aria-controls="city-picker"
          aria-label={`City: ${cityName}. Change city`}
          className="-ml-2 flex h-12 items-center gap-1 rounded-full px-2 text-base font-medium text-neutral-900"
        >
          {cityName}
          <ChevronDown />
        </button>
      ) : (
        <h1 className="text-base font-medium text-neutral-900">{cityName}</h1>
      )}
      <p className={`text-sm ${status.error ? 'text-red-600' : 'text-neutral-500'}`} aria-live="polite">
        {status.text}
      </p>
    </div>
  )
}
