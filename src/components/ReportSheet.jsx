import { useCallback, useEffect, useRef, useState } from 'react'
import ReportSuccess from './ReportSuccess'
import PhotoStep from './wizard/PhotoStep'
import CategoryStep from './wizard/CategoryStep'
import SeverityStep from './wizard/SeverityStep'
import LandmarkStep from './wizard/LandmarkStep'
import CauseStep from './wizard/CauseStep'
import { ChevronLeftIcon, XIcon } from './icons'
import { supabase } from '../lib/supabase'
import { compressImage, isHeic } from '../lib/compressImage'
import { fingerprint } from '../lib/fingerprint'
import { getBestPosition } from '../lib/geolocation'
import { randomId } from '../lib/randomId'
import { nearbyPlaces } from '../lib/geocode'
import { boundaryMessage, checkCityBoundary, useCityBoundary } from '../hooks/useCityBoundary'
import { rateLimitText } from '../lib/rateLimit'

const BUCKET = 'report-photos'
const ADVANCE_DELAY_MS = 150
const ACCURACY_LIMIT_M = 50
const THUMB_EDGE = 192 // small copy for the driver page on slow connections

const STEP_TITLES = {
  1: 'Take a photo',
  2: 'What kind of waste?',
  3: 'How bad is it?',
  4: 'Help people find it',
  // Only for a spot that already exists and is chronic.
  5: 'This keeps coming back',
}
const PROGRESS_WIDTH = { 1: 'w-1/4', 2: 'w-2/4', 3: 'w-3/4', 4: 'w-full', 5: 'w-full' }

// ALL wizard state lives in this one object. Steps read it and write it
// through `update`; no step keeps its own copy.
const INITIAL_STATE = {
  step: 1,
  // Photo, compressed at capture so submit can upload straight away.
  photo: null, // { id, previewUrl, blob, type, ext }
  photoStatus: 'empty', // 'empty' | 'compressing' | 'ready' | 'error'
  capturedAt: null, // ISO time the photo came back from the camera
  // Location, read at the moment of capture.
  location: null, // { lat, lng }
  gpsAccuracy: null, // metres; null once the pin is placed by hand
  locationStatus: 'idle', // 'idle' | 'locating' | 'ok' | 'failed' | 'manual'
  // True once the location can be trusted: an accurate GPS reading, or the
  // person has placed/confirmed the pin. Continue stays disabled until then.
  locationConfirmed: false,
  mapOpen: false,
  category: null,
  severity: null,
  landmark: '',
  description: '',
  suggestions: [],
  suggestionsFor: null, // location key the suggestions belong to
  thumb: null, // { photoId, blob, type, ext } small copy, or null (HEIC, failure)
  spotCheck: null, // { key, chronic } — is this an existing chronic spot?
  cause: null, // answer on the cause screen
  pendingSkip: false, // which submit button led to the cause screen
  uploaded: null, // { photoId, url, thumbUrl }; reused on retry
  submitting: false, // false | 'submit' | 'skip'
  submitError: null,
  rateLimited: false,
  reportId: null, // set once submitted -> success view
}

const locationKey = (loc) => `${loc.lat.toFixed(5)},${loc.lng.toFixed(5)}`

function isRateLimited(error) {
  return error?.code === 'PT429' || Boolean(error?.message?.includes('daily_report_limit_reached'))
}

export default function ReportSheet({ city, cities, onChooseCity, dailyLimit, onClose, onSubmitted, cameraInputRef }) {
  const [state, setState] = useState(INITIAL_STATE)
  const stateRef = useRef(state)
  const onCloseRef = useRef(onClose)
  const closingRef = useRef(false)
  const advanceTimer = useRef(null)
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

  // ---- Navigation -------------------------------------------------------

  const goBack = useCallback(() => {
    clearTimeout(advanceTimer.current)
    update((prev) => (prev.step > 1 ? { step: prev.step - 1 } : {}))
  }, [update])

  function startGeocode() {
    const s = stateRef.current
    if (!s.location) return
    const key = city.id + '/' + locationKey(s.location)
    if (s.suggestionsFor === key) return // once per location, not per visit
    update({ suggestions: [], suggestionsFor: key, spotCheck: null })
    nearbyPlaces(s.location.lat, s.location.lng).then((list) => {
      update((prev) => (prev.suggestionsFor === key ? { suggestions: list } : {}))
    })
    // Same matching the database does on insert. If this fails or is slow,
    // the report simply goes in without the cause question.
    supabase
      .rpc('spot_at', {
        p_city_id: city.id,
        p_lat: s.location.lat,
        p_lng: s.location.lng,
      })
      .then(({ data }) => {
        const chronic = Boolean(Array.isArray(data) ? data[0]?.is_chronic : data?.is_chronic)
        update((prev) => (prev.suggestionsFor === key ? { spotCheck: { key, chronic } } : {}))
      })
  }

  function goTo(step) {
    clearTimeout(advanceTimer.current)
    update({ step })
    if (step === 4) startGeocode()
  }

  function selectAndAdvance(patch, nextStep) {
    update(patch)
    clearTimeout(advanceTimer.current)
    advanceTimer.current = setTimeout(() => goTo(nextStep), ADVANCE_DELAY_MS)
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
      clearTimeout(advanceTimer.current)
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

  // Runs the moment the camera returns: location, time and compression are
  // taken together, so the location belongs to the photo, not to when the
  // sheet opened or when the user submits.
  function handlePhoto(file) {
    const id = randomId()
    const capturedAt = new Date().toISOString()
    const forThisPhoto = (patch) => (prev) => (prev.photo?.id === id ? patch(prev) : {})

    update({
      photo: { id, previewUrl: URL.createObjectURL(file), blob: null, type: null, ext: null },
      photoStatus: 'compressing',
      capturedAt,
      location: null,
      gpsAccuracy: null,
      locationStatus: 'locating',
      locationConfirmed: false,
      mapOpen: false,
      thumb: null,
      uploaded: null,
      submitError: null,
    })

    // 1-2. location + accuracy: best reading over a few seconds. A rough
    // reading opens the map and must be confirmed before continuing.
    getBestPosition().then(
      (pos) => {
        // Outside every city we cover also opens the map, so the pin can be moved.
        const accurate = pos.accuracy <= ACCURACY_LIMIT_M
        update(
          forThisPhoto(() => ({
            location: { lat: pos.lat, lng: pos.lng },
            gpsAccuracy: pos.accuracy,
            locationStatus: 'ok',
            locationConfirmed: accurate,
            mapOpen: !accurate,
          })),
        )
      },
      () => update(forThisPhoto(() => ({ locationStatus: 'failed', locationConfirmed: false, mapOpen: true }))),
    )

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

  function placePin(point) {
    update({ location: point, gpsAccuracy: null, locationStatus: 'manual', locationConfirmed: true, mapOpen: true })
  }

  // The rough reading is in fact right: accept it as is.
  function confirmLocation() {
    update({ locationConfirmed: true, mapOpen: false })
  }

  // ---- Submit -----------------------------------------------------------

  async function submit({ skip, fromCause = false }) {
    const s = stateRef.current
    if (s.submitting || s.rateLimited || !s.photo?.blob || !s.locationConfirmed || boundary.status !== 'inside') return

    // A repeat report of a chronic spot asks one more question first.
    if (!fromCause && s.spotCheck?.key === city.id + '/' + locationKey(s.location) && s.spotCheck.chronic) {
      clearTimeout(advanceTimer.current)
      update({ step: 5, pendingSkip: skip, cause: null, submitError: null })
      return
    }

    update({ submitting: skip ? 'skip' : 'submit', submitError: null })

    try {
      const checked = await checkCityBoundary(city.id, s.location)
      if (checked !== 'inside' || cityRef.current !== city.id) {
        boundary.retry()
        update({ submitting: false, step: 1, mapOpen: true, submitError: boundaryMessage(checked, city) })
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
          update({ submitting: false, submitError: 'Photo upload failed. Your answers are kept — try again.' })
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
        cause_guess: fromCause ? s.cause : null,
        category: s.category,
        severity: s.severity,
        landmark: skip ? null : s.landmark.trim() || null,
        description: skip ? null : s.description.trim() || null,
        fingerprint,
      }
      // No .select(): the insert policy does not let anon read the row back.
      const { error } = await supabase.from('reports').insert(report)
      if (error) {
        if (isRateLimited(error)) update({ submitting: false, rateLimited: true })
        else if (error.code === 'PT422') {
          boundary.retry()
          update({ submitting: false, step: 1, mapOpen: true, submitError: boundaryMessage(error.message, city) })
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
    clearTimeout(advanceTimer.current)
    setState(INITIAL_STATE)
  }

  // ---- Render -----------------------------------------------------------

  const title = success ? '' : STEP_TITLES[state.location && boundary.status !== 'inside' ? 1 : state.step]

  let content
  const correcting = state.location && boundary.status !== 'inside' && state.step > 1
  if (success) {
    content = <ReportSuccess reportId={state.reportId} onDone={requestClose} onReportAnother={reportAnother} />
  } else if (state.step === 1 || correcting) {
    content = (
      <PhotoStep
        inputRef={cameraInputRef}
        state={state}
        city={city}
        boundary={boundary}
        cities={cities}
        onChooseCity={onChooseCity}
        onPhoto={handlePhoto}
        onToggleMap={() => update((prev) => ({ mapOpen: !prev.mapOpen }))}
        onPlacePin={placePin}
        onConfirmLocation={confirmLocation}
        onContinue={() => goTo(2)}
      />
    )
  } else if (state.step === 2) {
    content = <CategoryStep value={state.category} onSelect={(category) => selectAndAdvance({ category }, 3)} />
  } else if (state.step === 3) {
    content = <SeverityStep value={state.severity} onSelect={(severity) => selectAndAdvance({ severity }, 4)} />
  } else if (state.step === 4) {
    content = <LandmarkStep state={state} dailyLimit={dailyLimit} onChange={update} onSubmit={submit} />
  } else {
    content = (
      <CauseStep
        state={state}
        rateLimitText={rateLimitText(dailyLimit)}
        onAnswer={(cause) => {
          update({ cause })
          stateRef.current = { ...stateRef.current, cause }
          submit({ skip: stateRef.current.pendingSkip, fromCause: true })
        }}
      />
    )
  }
  const totalSteps = state.step === 5 ? 5 : 4

  // Phones: full-width bottom sheet. Desktop (md+): a 400px panel at the bottom-right.
  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-end md:items-end md:p-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={requestClose}
        className="absolute inset-0 bg-black/40"
      />
      {/* min-h is capped at 90dvh so the sheet never grows taller than the
          screen (e.g. with the keyboard open) and hides its own header. */}
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Report a garbage spot"
        className="relative flex max-h-[90dvh] min-h-[min(560px,90dvh)] flex-col overflow-y-auto rounded-t-3xl bg-white px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] shadow-lg md:max-h-[calc(100dvh-2rem)] md:w-[400px] md:rounded-3xl md:pb-8"
      >
        <div className="mx-auto mt-3 h-1 w-10 shrink-0 rounded-full bg-neutral-300" aria-hidden="true" />

        <div className="mt-4 grid h-10 shrink-0 grid-cols-[3rem_1fr_3rem] items-center">
          {!success && state.step > 1 ? (
            <button
              type="button"
              aria-label="Back"
              onClick={goBack}
              disabled={Boolean(state.submitting)}
              className="-ml-3 flex size-12 items-center justify-center rounded-full text-neutral-900 disabled:cursor-not-allowed disabled:text-neutral-400"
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
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            disabled={Boolean(state.submitting)}
            className="-mr-3 flex size-12 items-center justify-center justify-self-end rounded-full text-neutral-500 disabled:cursor-not-allowed disabled:text-neutral-400"
          >
            <XIcon />
          </button>
        </div>

        {!success && (
          <div
            className="mt-3 h-1 shrink-0 rounded-full bg-neutral-100"
            role="progressbar"
            aria-label={`Step ${state.step} of ${totalSteps}`}
            aria-valuemin={1}
            aria-valuemax={totalSteps}
            aria-valuenow={state.step}
          >
            <div className={`h-1 rounded-full bg-neutral-900 transition-all duration-300 ${PROGRESS_WIDTH[state.step]}`} />
          </div>
        )}

        <div className="mt-6 flex flex-1 flex-col">{content}</div>
      </section>
    </div>
  )
}
