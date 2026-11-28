import { useRef, useState } from 'react'
import LiveCamera from './LiveCamera'
import LocationPicker from '../LocationPicker'
import { PinIcon } from '../icons'
import { boundaryMessage } from '../../hooks/useCityBoundary'
import { isInCityWards } from '../../lib/wardGeometry'

function LocationStrip({ state, city, ward }) {
  const { location, gpsAccuracy, locationStatus, locationConfirmed } = state
  let text = 'Finding location…'
  if (locationStatus === 'locating' && location) text = 'Improving accuracy'
  if (locationConfirmed) text = locationStatus === 'manual' ? 'Location set on map' : 'Location ready'
  if (locationStatus === 'ok' && !locationConfirmed) text = 'Approximate location'
  if (locationStatus === 'failed') text = 'Location unavailable'

  return (
    <div role="status" className="mb-3 flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3">
      <PinIcon className={`mt-0.5 size-5 shrink-0 ${locationConfirmed ? 'text-emerald-700' : 'text-amber-700'}`} />
      <div>
        <p className="text-sm font-semibold text-slate-900">{text}{gpsAccuracy != null && ` · ±${Math.round(gpsAccuracy)} m`}</p>
        <p className="text-sm text-slate-600">{ward ? `${ward.name} · ${ward.zone ? ward.zone + ' ' : ''}#${ward.code}` : city.name}</p>
      </div>
    </div>
  )
}

export default function PhotoStep({ state, city, cities, wards, onChooseCity, boundary, onPhoto, onToggleMap, onPlacePin, onConfirmLocation, onContinue }) {
  const inputRef = useRef(null)
  const [retaking, setRetaking] = useState(false)
  const { photo, photoStatus, location, locationStatus, locationConfirmed, mapOpen } = state
  const inCoveredCity = boundary.status === 'inside'
  const canContinue = photoStatus === 'ready' && inCoveredCity && locationConfirmed
  const pinPickerOpen = mapOpen || Boolean(location && !inCoveredCity && boundary.status !== 'checking')
  const preview = photo && !retaking
  const ward = wards?.features.find((feature) => isInCityWards({ features: [feature] }, location))?.properties

  function acceptCapture(file) {
    setRetaking(false)
    onPhoto(file)
  }

  function openCamera() {
    inputRef.current?.click()
  }

  function handleChange(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // so a retake of the same file still fires change
    if (file) acceptCapture(file)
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

      <LocationStrip state={state} city={city} ward={ward} />
      {!preview ? (
        <>
          <LiveCamera onCapture={acceptCapture} onOpenDeviceCamera={openCamera} />
          {retaking && <button type="button" className="mt-3 py-2 text-sm font-semibold text-sky-800" onClick={() => setRetaking(false)}>Back to photo review</button>}
        </>
      ) : (
        <>
          <img src={photo.previewUrl} alt="Your photo" className="max-h-[52dvh] w-full rounded-2xl bg-slate-950 object-contain" />
          {photoStatus === 'compressing' && <p className="mt-2 text-xs text-neutral-400">Preparing photo…</p>}
          {photoStatus === 'error' && (
            <p className="mt-2 text-sm text-red-600">Couldn't read this photo. Please retake it.</p>
          )}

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

          {inCoveredCity && locationStatus === 'ok' && !locationConfirmed && (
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

      {preview && (
        <div className="mt-auto grid grid-cols-2 gap-3 pt-5">
          <button type="button" onClick={() => setRetaking(true)}
            className="min-h-12 rounded-xl border border-slate-300 px-3 font-semibold text-slate-900">
            Retake
          </button>
          <button type="button" onClick={onContinue} disabled={!canContinue}
            className="min-h-12 rounded-xl bg-slate-900 px-3 font-semibold text-white disabled:bg-slate-200 disabled:text-slate-500">
            Use photo
          </button>
        </div>
      )}
    </div>
  )
}
