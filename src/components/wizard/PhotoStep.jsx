import { useState } from 'react'
import LiveCamera from './LiveCamera'
import { PinIcon } from '../icons'
import { boundaryMessage } from '../../hooks/useCityBoundary'

export default function PhotoStep({ state, city, ward, cities, onChooseCity, boundary, onPhoto, onRetryLocation, onContinue }) {
  const [retaking, setRetaking] = useState(false)
  const { photo, photoStatus, location, gpsAccuracy, locationStatus, locationConfirmed } = state
  const canCapture = locationConfirmed && boundary.status === 'inside'
  const preview = photo && !retaking
  let locationLabel = 'Finding your location…'
  if (locationStatus === 'locating' && location) locationLabel = 'Improving accuracy'
  if (locationStatus === 'ok' && !locationConfirmed) locationLabel = 'Location is still approximate'
  if (locationStatus === 'failed') locationLabel = 'Location unavailable'
  if (locationConfirmed) locationLabel = canCapture ? 'Location locked' : 'Checking reporting area'
  if (locationConfirmed && boundary.status === 'outside') locationLabel = 'Outside reporting area'
  if (locationConfirmed && boundary.status === 'unavailable') locationLabel = 'Couldn’t verify reporting area'

  function acceptCapture(file) {
    setRetaking(false)
    onPhoto(file)
  }

  return (
    <div className="flex flex-1 flex-col">
      <div role="status" className="mb-3 flex gap-3 rounded-2xl border border-slate-200 bg-white p-3">
        <PinIcon className={`size-5 shrink-0 ${canCapture ? 'text-emerald-700' : 'text-amber-700'}`} />
        <div>
          <p className="text-sm font-semibold">{locationLabel}{gpsAccuracy != null && ` · ±${Math.round(gpsAccuracy)} m`}</p>
          <p className="text-sm text-slate-600">{ward ? `${ward.name} · ${ward.zone ? ward.zone + ' ' : ''}#${ward.code}` : city.name}</p>
          {locationStatus === 'locating' && <p className="text-sm text-slate-600">Stand still near the spot while GPS settles.</p>}
        </div>
      </div>
      {!preview ? (
        <>
          <LiveCamera canCapture={canCapture} onCapture={acceptCapture} />
          {retaking && <button type="button" className="mt-3 py-2 text-sm font-semibold text-brand-blue" onClick={() => setRetaking(false)}>Back to photo review</button>}
        </>
      ) : (
        <>
          <img src={photo.previewUrl} alt="Your photo" className="max-h-[52dvh] w-full rounded-2xl bg-slate-950 object-contain" />
          {photoStatus === 'compressing' && <p className="mt-2 text-xs text-neutral-400">Preparing photo…</p>}
          {photoStatus === 'error' && (
            <p className="mt-2 text-sm text-red-600">Couldn't read this photo. Please retake it.</p>
          )}

        </>
      )}

      {location && boundary.status !== 'inside' && locationConfirmed && (
        <p role="status" className="mt-3 text-sm text-slate-700">{boundaryMessage(boundary.status, city)}</p>
      )}
      {boundary.status === 'outside' && (
        <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">Selected city
          <select className="rounded-lg border border-slate-300 p-2" value={city.slug} onChange={(e) => onChooseCity(e.target.value)}>
            {cities.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
          </select>
        </label>
      )}
      {boundary.status === 'unavailable' && <button type="button" className="mt-3 font-medium text-brand-blue" onClick={boundary.retry}>Retry boundary check</button>}
      {(locationStatus === 'failed' || (!locationConfirmed && locationStatus === 'ok') || boundary.status === 'outside') && (
        <button type="button" className="mt-3 min-h-11 font-medium text-brand-blue" onClick={onRetryLocation}>Retry location</button>
      )}
      {state.submitError && <p role="alert" className="mt-3 text-sm text-rose-800">{state.submitError}</p>}

      {preview && (
        <div className="mt-auto grid grid-cols-2 gap-3 pt-5">
          <button type="button" onClick={() => setRetaking(true)}
            className="min-h-12 rounded-xl border border-slate-300 px-3 font-semibold text-slate-900">
            Retake
          </button>
          <button type="button" onClick={onContinue} disabled={!canCapture || photoStatus !== 'ready'}
            className="min-h-12 rounded-xl bg-brand-action px-3 font-semibold text-white disabled:bg-slate-200 disabled:text-slate-500">
            Use photo
          </button>
        </div>
      )}
    </div>
  )
}
