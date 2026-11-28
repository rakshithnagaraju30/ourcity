import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import LocationPicker from './LocationPicker'
import { boundaryMessage, useCityBoundary } from '../hooks/useCityBoundary'
import { fingerprint } from '../lib/fingerprint'
import { getBestPosition } from '../lib/geolocation'
import { Spinner, XIcon } from './icons'

// "The van didn't come." Two taps from the map: the button that opens this
// sheet, then Confirm. No photo, no form: a location, a date (today or
// yesterday) and a tap. It is the independent check on whether collection
// happened, from people no contractor controls — and it needs no hardware.

// India calendar day, "YYYY-MM-DD".
function indiaDay(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
}

const ERRORS = {
  outside_wards: "This place isn't inside a ward we cover.",
  date_not_allowed: 'Only today or yesterday can be reported.',
  daily_limit_reached: "You've reached today's limit for this. Thank you.",
}

export default function VanDidntComeSheet({ city, map, onClose }) {
  const [loc, setLoc] = useState({ status: 'locating' }) // locating | gps | map
  const [day, setDay] = useState('today')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null) // { status, ward_name }
  const [error, setError] = useState(null)
  const boundary = useCityBoundary(city.id, loc)
  const [adjust, setAdjust] = useState(false)
  const confirmRef = useRef(null)

  // Location is read as the sheet opens. Without GPS, the middle of the map is used.
  useEffect(() => {
    let cancelled = false
    getBestPosition({ maxWaitMs: 6000, goodEnoughM: 50 })
      .then((p) => !cancelled && setLoc({ status: 'gps', lat: p.lat, lng: p.lng, accuracy: p.accuracy }))
      .catch(() => {
        if (cancelled) return
        const c = map?.getCenter()
        setLoc(c ? { status: 'map', lat: c.lat, lng: c.lng } : { status: 'none' })
      })
    return () => {
      cancelled = true
    }
  }, [map])

  useEffect(() => {
    if (loc.status === 'gps' || loc.status === 'map') confirmRef.current?.focus()
  }, [loc.status])

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function confirm() {
    if (boundary.status !== 'inside') return
    setBusy(true)
    setError(null)
    const { data, error } = await supabase.rpc('report_missed_collection', {
      p_city_id: city.id,
      p_lat: loc.lat,
      p_lng: loc.lng,
      p_for_date: indiaDay(day === 'today' ? 0 : -1),
      p_fingerprint: fingerprint,
    })
    setBusy(false)
    if (error) {
      setError(ERRORS[error.message] ?? (error.code === 'PT422' ? boundaryMessage(error.message, city) : null) ?? "Couldn't send that. Try again.")
      return
    }
    setResult(data)
  }

  const ready = ['gps', 'map', 'manual'].includes(loc.status)

  return (
    <>
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="fixed inset-0 z-20 bg-black/20" />
      <section
        role="dialog"
        aria-label="The van didn't come"
        className="fixed inset-x-0 bottom-0 z-20 rounded-t-3xl bg-white px-5 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-lg md:inset-x-auto md:right-4 md:bottom-4 md:w-96 md:rounded-3xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium text-neutral-900">The van didn't come</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-12 items-center justify-center rounded-full text-neutral-900 hover:bg-neutral-100">
            <XIcon />
          </button>
        </div>

        {result ? (
          <div className="pt-2">
            <p className="text-base text-neutral-900">
              {result.status === 'already_reported' ? 'Already noted from this phone' : 'Noted'} for {result.ward_name}, {day}.
            </p>
            <p className="mt-1 text-sm text-neutral-500">These reports are counted against the contractor responsible for this ward.</p>
            <button type="button" onClick={onClose} className="mt-5 h-14 w-full rounded-full bg-brand-action text-base font-medium text-white">
              Done
            </button>
          </div>
        ) : (
          <>
            <p className="text-sm text-neutral-500" aria-live="polite">
              {loc.status === 'locating' && (
                <span className="inline-flex items-center gap-2">
                  <Spinner className="size-4" /> Finding where you are…
                </span>
              )}
              {loc.status === 'gps' && `Your location (within ${Math.round(loc.accuracy)} m)`}
              {loc.status === 'map' && 'Location not available — using the middle of the map.'}
              {loc.status === 'none' && 'Location not available. Move the map to the place and try again.'}
            </p>

            <p role="status" className="mt-2 text-sm">{boundaryMessage(boundary.status, city)}</p>
            {boundary.status === 'unavailable' && <button type="button" onClick={boundary.retry}>Retry boundary check</button>}
            {(adjust || (ready && !['inside', 'checking'].includes(boundary.status))) &&
              <LocationPicker city={city} value={ready ? loc : null} onChange={(p) => { setAdjust(true); setLoc({ ...p, status: 'manual' }) }} />}
            {loc.status === 'none' && <button type="button" onClick={() => setAdjust(true)}>Set it on the map</button>}
            <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Which day">
              {['today', 'yesterday'].map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={day === d}
                  onClick={() => setDay(d)}
                  className={`h-12 rounded-full text-base font-medium ${
                    day === d ? 'bg-brand-blue text-white' : 'border border-neutral-200 bg-white text-neutral-900'
                  }`}
                >
                  {d === 'today' ? 'Today' : 'Yesterday'}
                </button>
              ))}
            </div>

            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

            <button
              ref={confirmRef}
              type="button"
              onClick={confirm}
              disabled={!ready || busy || boundary.status !== 'inside'}
              className="mt-4 h-14 w-full rounded-full bg-brand-action text-base font-medium text-white disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
            >
              {busy ? 'Sending…' : 'Confirm'}
            </button>
          </>
        )}
      </section>
    </>
  )
}
