import { useCallback, useEffect, useRef, useState } from 'react'
import ReportSuccess from './ReportSuccess'
import PhotoStep from './wizard/PhotoStep'
import CategoryStep from './wizard/CategoryStep'
import SeverityStep from './wizard/SeverityStep'
import LandmarkStep from './wizard/LandmarkStep'
import { ChevronLeftIcon, XIcon } from './icons'
import { supabase } from '../lib/supabase'
import { compressImage, isHeic } from '../lib/compressImage'
import { fingerprint } from '../lib/fingerprint'
import { getBestPosition } from '../lib/geolocation'
import { containsPoint } from '../lib/wardGeometry'
import { randomId } from '../lib/randomId'
import { boundaryMessage, checkCityBoundary, useCityBoundary } from '../hooks/useCityBoundary'

const BUCKET = 'report-photos'
const ACCURACY_LIMIT_M = 20
const THUMB_EDGE = 192 // small copy for the driver page on slow connections

// ALL wizard state lives in this one object. Steps read it and write it
// through `update`; no step keeps its own copy.
const INITIAL_STATE = {
  step: 1,
  // Photo, compressed at capture so submit can upload straight away.
  photo: null, // { id, previewUrl, blob, type, ext }
  photoStatus: 'empty', // 'empty' | 'compressing' | 'ready' | 'error'
  capturedAt: null, // ISO time the photo came back from the camera
  // Location is checked before the shutter is enabled.
  location: null, // { lat, lng }
  gpsAccuracy: null, // metres
  locationStatus: 'locating',
  // An accurate GPS fix is required to capture and submit.
  locationConfirmed: false,
  category: null,
  severity: null,
  landmark: '',
  thumb: null, // { photoId, blob, type, ext } small copy, or null (HEIC, failure)
  uploaded: null, // { photoId, url, thumbUrl }; reused on retry
  submitting: false, // false | 'submit' | 'skip'
  submitError: null,
  rateLimited: false,
  reportId: null, // set once submitted -> success view
}

function isRateLimited(error) {
  return error?.code === 'PT429' || Boolean(error?.message?.includes('daily_report_limit_reached'))
}

export default function ReportSheet({ city, cities, wards, onChooseCity, dailyLimit, onClose, onSubmitted }) {
  const [state, setState] = useState(INITIAL_STATE)
  const stateRef = useRef(state)
  const onCloseRef = useRef(onClose)
  const closingRef = useRef(false)
  const sheetRef = useRef(null)
  const titleRef = useRef(null)

  useEffect(() => {
    stateRef.current = state
    onCloseRef.current = onClose
  })

  const update = useCallback((patch) => {
    setState((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))
  }, [])

  const boundary = useCityBoundary(city.id, state.location)
  const cityRef = useRef(city.id)
  useEffect(() => { cityRef.current = city.id }, [city.id])
  const success = Boolean(state.reportId)
  const [locationAttempt, setLocationAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const updateLocation = (patch) => {
      if (!signal.aborted) update((prev) => prev.locationStatus === 'locating' ? patch : {})
    }
    getBestPosition({
      signal,
      goodEnoughM: ACCURACY_LIMIT_M,
      onReading: (pos) => updateLocation({ location: pos, gpsAccuracy: pos.accuracy }),
    }).then((pos) => {
      const accurate = pos.accuracy <= ACCURACY_LIMIT_M
      updateLocation({ location: pos, gpsAccuracy: pos.accuracy, locationStatus: 'ok',
        locationConfirmed: accurate })
    }, () => updateLocation({ locationStatus: 'failed' }))
    return () => controller.abort()
  }, [locationAttempt, update])

  // ---- Navigation -------------------------------------------------------

  const goBack = useCallback(() => {
    update((prev) => ({ step: Math.max(1, prev.step - 1) }))
  }, [update])

  function retryLocation() {
    update({ location: null, gpsAccuracy: null, locationStatus: 'locating', locationConfirmed: false })
    setLocationAttempt((attempt) => attempt + 1)
  }

  // Close through history so the entry pushed on open is removed too.
  function requestClose() {
    if (stateRef.current.submitting) return
    if (window.history.state?.reportSheet) {
      closingRef.current = true
      window.history.back()
    } else {
      onClose()
    }
  }

  // One history entry represents the open sheet. Hardware/browser back pops
  // it: on steps 2-4 we step back and re-arm the entry; on step 1 (or the
  // success view) we let it close the sheet.
  useEffect(() => {
    if (!window.history.state?.reportSheet) {
      window.history.pushState({ ...window.history.state, reportSheet: true }, '')
    }
    function onPopState() {
      if (closingRef.current) {
        closingRef.current = false
        onCloseRef.current()
        return
      }
      const s = stateRef.current
      if (s.submitting || (!s.reportId && s.step > 1)) {
        if (!s.submitting) goBack()
        window.history.pushState({ ...window.history.state, reportSheet: true }, '')
        return
      }
      onCloseRef.current()
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
    }
  }, [goBack])

  // Escape behaves like back.
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== 'Escape' || stateRef.current.submitting) return
      const s = stateRef.current
      if (!s.reportId && s.step > 1) goBack()
      else requestClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  // New step: start at the top and move focus to the title for screen readers.
  useEffect(() => {
    sheetRef.current?.scrollTo({ top: 0 })
    titleRef.current?.focus({ preventScroll: true })
  }, [state.step, success])

  // Release the preview object URL when the photo changes or the sheet closes.
  const previewUrl = state.photo?.previewUrl
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    },
    [previewUrl],
  )

  // ---- Step 1: capture --------------------------------------------------

  function handlePhoto(file) {
    const id = randomId()
    const capturedAt = new Date().toISOString()
    const forThisPhoto = (patch) => (prev) => (prev.photo?.id === id ? patch(prev) : {})

    update({
      photo: { id, previewUrl: URL.createObjectURL(file), blob: null, type: null, ext: null },
      photoStatus: 'compressing',
      capturedAt,
      thumb: null,
      uploaded: null,
      submitError: null,
    })

    // 3. compress now, so the upload is ready by step 4
    compressImage(file).then(
      (compressed) => update(forThisPhoto((prev) => ({ photo: { ...prev.photo, ...compressed }, photoStatus: 'ready' }))),
      () => update(forThisPhoto(() => ({ photoStatus: 'error' }))),
    )
    // 4. a small thumbnail; optional, so a failure is ignored
    if (!isHeic(file)) {
      compressImage(file, { maxEdge: THUMB_EDGE }).then(
        (small) => update(forThisPhoto(() => ({ thumb: { photoId: id, ...small } }))),
        () => {},
      )
    }
  }

  // ---- Submit -----------------------------------------------------------

  async function submit({ skip }) {
    const s = stateRef.current
    if (s.submitting || s.rateLimited || !s.photo?.blob || !s.locationConfirmed || boundary.status !== 'inside') return

    update({ submitting: skip ? 'skip' : 'submit', submitError: null })

    try {
      const checked = await checkCityBoundary(city.id, s.location)
      if (checked !== 'inside' || cityRef.current !== city.id) {
        boundary.retry()
        update({ submitting: false, step: 1, submitError: boundaryMessage(checked, city) })
        return
      }
      const reused = s.uploaded?.photoId === s.photo.id ? s.uploaded : null
      let photoUrl = reused?.url ?? null
      let thumbUrl = reused?.thumbUrl ?? null
      if (!photoUrl) {
        const path = `${randomId()}.${s.photo.ext}`
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(path, s.photo.blob, { contentType: s.photo.type, upsert: false })
        if (error) {
          update({ submitting: false, submitError: 'Photo upload failed. Tap Retry submission to upload it again.' })
          return
        }
        photoUrl = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl

        // Thumbnail is a nice-to-have: a failed upload never blocks the report.
        if (s.thumb?.photoId === s.photo.id) {
          const thumbPath = `thumb/${randomId()}.${s.thumb.ext}`
          const { error: thumbError } = await supabase.storage
            .from(BUCKET)
            .upload(thumbPath, s.thumb.blob, { contentType: s.thumb.type, upsert: false })
          if (!thumbError) thumbUrl = supabase.storage.from(BUCKET).getPublicUrl(thumbPath).data.publicUrl
        }
        update({ uploaded: { photoId: s.photo.id, url: photoUrl, thumbUrl } })
      }

      if (cityRef.current !== city.id) {
        update({ submitting: false, step: 1 })
        return
      }
      const report = {
        id: randomId(),
        city_id: city.id,
        lat: s.location.lat,
        lng: s.location.lng,
        gps_accuracy: s.gpsAccuracy,
        captured_at: s.capturedAt,
        photo_url: photoUrl,
        thumb_url: thumbUrl,
        category: s.category,
        severity: s.severity,
        landmark: skip ? null : s.landmark.trim() || null,
        fingerprint,
      }
      // No .select(): the insert policy does not let anon read the row back.
      const { error } = await supabase.from('reports').insert(report)
      if (error) {
        if (isRateLimited(error)) update({ submitting: false, rateLimited: true })
        else if (error.code === 'PT422') {
          boundary.retry()
          update({ submitting: false, step: 1, submitError: boundaryMessage(error.message, city) })
        } else update({ submitting: false, submitError: "Couldn't send your report. Try again." })
        return
      }

      update({ submitting: false, reportId: report.id })
      onSubmitted({ ...report, status: 'open', created_at: new Date().toISOString() })
    } catch {
      update({ submitting: false, submitError: 'Something went wrong. Try again.' })
    }
  }

  function reportAnother() {
    setState(INITIAL_STATE)
    setLocationAttempt((attempt) => attempt + 1)
  }

  // ---- Render -----------------------------------------------------------

  const capture = state.step === 1 || (state.location && boundary.status !== 'inside')
  const title = capture ? (state.photo ? 'Review your photo' : 'Take a photo') : `Step ${state.step - 1} of 3`
  const ward = wards?.features.find(({ geometry }) => state.location && containsPoint(geometry, state.location))?.properties

  let content
  if (success) {
    content = <ReportSuccess reportId={state.reportId} onDone={requestClose} onReportAnother={reportAnother} />
  } else if (capture) {
    content = <PhotoStep state={state} city={city} ward={ward} cities={cities} boundary={boundary}
      onChooseCity={onChooseCity} onPhoto={handlePhoto} onRetryLocation={retryLocation} onContinue={() => update({ step: 2 })} />
  } else if (state.step === 2) {
    content = <CategoryStep value={state.category} onSelect={(category) => update({ category })} />
  } else if (state.step === 3) {
    content = <SeverityStep value={state.severity} onSelect={(severity) => update({ severity })} />
  } else {
    content = <LandmarkStep state={state} dailyLimit={dailyLimit} onChange={update} onSubmit={submit} />
  }
  const picking = !capture && !success && state.step < 4

  return (
    <div className="fixed inset-0 z-20 flex flex-col">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={requestClose}
        className="absolute inset-0 bg-black/40"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Report a garbage spot"
        className="relative flex h-dvh min-h-0 flex-col overflow-hidden bg-white shadow-lg"
      >
        <div className="mt-2 grid h-12 px-4 shrink-0 grid-cols-[3rem_1fr_3rem] items-center">
          {!success && state.step > 1 ? (
            <button
              type="button"
              aria-label="Back"
              onClick={goBack}
              disabled={Boolean(state.submitting)}
              className="flex size-12 items-center justify-center rounded-full text-neutral-900 disabled:cursor-not-allowed disabled:text-neutral-400"
            >
              <ChevronLeftIcon />
            </button>
          ) : (
            <span />
          )}
          <h2
            ref={titleRef}
            tabIndex={-1}
            className="text-center text-base font-medium text-neutral-900 outline-none"
          >
            {!success && title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            disabled={Boolean(state.submitting)}
            className="flex size-12 items-center justify-center justify-self-end rounded-full text-neutral-500 disabled:cursor-not-allowed disabled:text-neutral-400"
          >
            <XIcon />
          </button>
        </div>

        {!success && !capture && (
          <div role="progressbar" aria-label="Report progress" aria-valuemin={1} aria-valuemax={3}
            aria-valuenow={state.step - 1} className="flex shrink-0 items-center gap-2 px-5 pb-3">
            {[2, 3, 4].map((step) => <span key={step} className={`h-1 flex-1 rounded-full ${step <= state.step ? 'bg-brand-action' : 'bg-slate-200'}`} />)}
          </div>
        )}

        <div ref={sheetRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-5 pt-4">
          {!capture && !success && <figure className="relative mb-5 shrink-0 overflow-hidden rounded-2xl bg-slate-100">
            <img src={state.photo.previewUrl} alt="Your report photo" className="h-36 w-full object-cover" />
            <figcaption className="absolute bottom-2 left-2 rounded-full bg-slate-950/80 px-3 py-1.5 text-xs font-medium text-white">
              {ward ? `${ward.name} · ${ward.zone ? ward.zone + ' ' : ''}#${ward.code}` : city.name}
            </figcaption>
          </figure>}
          {content}
        </div>
        {picking && <div className="shrink-0 border-t border-slate-200 bg-white px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button type="button" disabled={state.step === 2 ? !state.category : !state.severity}
            onClick={() => update({ step: state.step + 1 })}
            className="min-h-12 w-full rounded-xl bg-brand-action font-semibold text-white disabled:bg-brand-growth disabled:text-brand-deep">
            Next
          </button>
        </div>}
      </section>
    </div>
  )
}
