import { useRef } from 'react'
import LocationPicker from '../LocationPicker'
import { CameraIcon, PinIcon } from '../icons'
import { boundaryMessage } from '../../hooks/useCityBoundary'

const ACCURACY_LIMIT_M = 50

function LocationStrip({ state }) {
  const { location, gpsAccuracy, locationStatus, locationConfirmed } = state

  if (locationStatus === 'locating') {
    return (
      <div className="mt-3 flex items-start gap-3 rounded-xl bg-neutral-50 p-3">
        <PinIcon className="mt-0.5 size-5 shrink-0 text-neutral-400" />
        <p className="text-sm text-neutral-500">Getting your location…</p>
      </div>
    )
  }

  if (locationStatus === 'failed') {
    return (
      <div className="mt-3 flex items-start gap-3 rounded-xl bg-neutral-50 p-3">
        <PinIcon className="mt-0.5 size-5 shrink-0 text-neutral-400" />
        <p className="text-sm text-red-600">Could not get your location</p>
      </div>
    )
  }

  if (!location) return null

  const coords = `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`

  const inaccurate = locationStatus === 'ok' && gpsAccuracy > ACCURACY_LIMIT_M

  return (
    <div className="mt-3 flex items-start gap-3 rounded-xl bg-neutral-50 p-3">
      <PinIcon className="mt-0.5 size-5 shrink-0 text-neutral-500" />
      <span className="flex flex-col">
        <span className="text-sm text-neutral-900">{coords}</span>
        {locationStatus === 'manual' ? (
          <span className="text-xs text-neutral-400">Pin placed by hand</span>
        ) : inaccurate && !locationConfirmed ? (
          <span className="text-xs text-amber-700">Approximate location (within about {Math.round(gpsAccuracy)} m)</span>
        ) : inaccurate ? (
          <span className="text-xs text-neutral-400">You confirmed this spot</span>
        ) : (
          <span className="text-xs text-neutral-400">Accurate to about {Math.round(gpsAccuracy)} m</span>
        )}
      </span>
    </div>
  )
}

export default function PhotoStep({ state, city, cities, onChooseCity, boundary, onPhoto, onToggleMap, onPlacePin, onConfirmLocation, onContinue }) {
  const inputRef = useRef(null)
  const { photo, photoStatus, location, locationStatus, locationConfirmed, mapOpen } = state
  const inCoveredCity = boundary.status === 'inside'
  const canContinue = photoStatus === 'ready' && inCoveredCity && locationConfirmed
  const pinPickerOpen = mapOpen || Boolean(location && !inCoveredCity && boundary.status !== 'checking')

  function openCamera() {
    inputRef.current?.click()
  }

  function handleChange(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // so a retake of the same file still fires change
    if (file) onPhoto(file)
  }

  return (
    <div className="flex flex-1 flex-col">
      {/* Camera only: no gallery option. capture="environment" opens the rear camera. */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleChange}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
      />

      {!photo ? (
        <button
          type="button"
          onClick={openCamera}
          className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-neutral-300"
        >
          <CameraIcon className="h-8 w-8 text-neutral-400" />
          <span className="text-base font-medium text-neutral-900">Take a photo</span>
          <span className="text-xs text-neutral-400">Your location is captured with the photo</span>
        </button>
      ) : (
        <>
          <div className="relative">
            <img src={photo.previewUrl} alt="Your photo" className="aspect-[4/3] w-full rounded-xl object-cover" />
            <button
              type="button"
              // Keeps the current photo until a new one actually comes back,
              // so cancelling the camera loses nothing.
              onClick={openCamera}
              className="absolute top-3 right-3 h-9 rounded-full bg-white/90 px-3 text-sm font-medium text-neutral-900 shadow-sm backdrop-blur"
            >
              Retake
            </button>
          </div>
          {photoStatus === 'compressing' && <p className="mt-2 text-xs text-neutral-400">Preparing photo…</p>}
          {photoStatus === 'error' && (
            <p className="mt-2 text-sm text-red-600">Couldn't read this photo. Please retake it.</p>
          )}

          <LocationStrip state={state} />
          {boundaryMessage(boundary.status, city) && (
            <p role="status" className="mt-2 text-sm text-neutral-700">{boundaryMessage(boundary.status, city)}</p>
          )}
          {boundary.status === 'unavailable' && <button type="button" onClick={boundary.retry}>Retry boundary check</button>}
          {location && !inCoveredCity && boundary.status !== 'checking' && (
            <label className="mt-3 block text-sm">Selected city
              <select className="ml-2 rounded border p-2" value={city.slug} onChange={(e) => onChooseCity(e.target.value)}>
                {cities.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
              </select>
            </label>
          )}

          {inCoveredCity && !locationConfirmed && (
            <div className="mt-3">
              <p className="text-sm text-neutral-700">If the pin is on the garbage spot, confirm it here. You can also move it on the map.</p>
              <button type="button" onClick={onConfirmLocation} className="mt-2 h-12 w-full rounded-full border border-neutral-200 bg-white text-base font-medium text-neutral-900">
                Use this location
              </button>
            </div>
          )}

          {!pinPickerOpen && (location || locationStatus === 'failed') && (
            <button type="button" onClick={onToggleMap} className="mt-2 min-h-10 w-full text-sm font-medium text-sky-700">
              {location ? 'Adjust pin on map' : 'Set location on map'}
            </button>
          )}

          {pinPickerOpen && (
            <>
              <LocationPicker
                city={city}
                value={location}
                follow={locationStatus === 'ok'}
                onChange={onPlacePin}
                className="mt-3 h-40 shrink-0 overflow-hidden rounded-lg"
              />
              <p className="mt-2 text-xs text-neutral-400">
                {location ? 'Drag the pin or tap the map to set the exact spot.' : 'Tap the map to place the pin.'}
              </p>
            </>
          )}
        </>
      )}

      <div className="mt-auto pt-6">
        <button
          type="button"
          onClick={onContinue}
          disabled={!canContinue}
          className={`h-14 w-full rounded-full text-base font-medium ${
            canContinue ? 'bg-neutral-900 text-white' : 'cursor-not-allowed bg-neutral-200 text-neutral-400'
          }`}
        >
          Continue
        </button>
      </div>
    </div>
  )
}
