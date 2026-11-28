import { useCallback, useEffect, useRef, useState } from 'react'
import OurCityWordmark from '../components/OurCityWordmark'
import { supabase } from '../lib/supabase'
import { compressImage } from '../lib/compressImage'
import { getBestPosition } from '../lib/geolocation'
import { distanceKm } from '../lib/region'
import { randomId } from '../lib/randomId'
import { outboxAll, outboxPut, outboxRemove } from '../lib/outbox'
import { CheckIcon, Spinner } from '../components/icons'

// Driver route sheet. Built for a cheap phone, poor signal and bright sun:
// no map library, small images, big plain controls, and every action is
// queued on the phone first so a dropped connection loses nothing.

const BUCKET = 'report-photos'
const PROOF_EDGE = 1024
const RETRY_MS = 20000

const SKIP_REASONS = [
  { value: 'not_accessible', label: 'Not accessible' },
  { value: 'too_large', label: 'Too large for this vehicle' },
  { value: 'nothing_there', label: 'Nothing there' },
  { value: 'not_our_area', label: 'Not our area' },
]
const SKIP_LABEL = Object.fromEntries(SKIP_REASONS.map((r) => [r.value, r.label]))

const TOO_FAR = 'You look too far from this spot'

function rejectionMessage(error) {
  const msg = error?.message ?? ''
  if (msg.includes('proof_too_far')) return TOO_FAR
  if (msg.includes('route_item_closed')) return 'This one was already closed.'
  if (msg.includes('route_item_not_found')) return 'This one is no longer on your sheet.'
  return "Couldn't save this one. Try again."
}

function cacheKey(code) {
  return `our-city.route.${code}`
}

function readCache(code) {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(code)) || 'null')
  } catch {
    return null
  }
}

function writeCache(code, sheet) {
  try {
    localStorage.setItem(cacheKey(code), JSON.stringify(sheet))
  } catch {
    // storage full or blocked: the page still works online
  }
}

function formatDate(isoDate) {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).format(
    new Date(`${isoDate}T00:00:00`),
  )
}

function directionsUrl(item) {
  return `https://www.google.com/maps/dir/?api=1&destination=${item.lat},${item.lng}&travelmode=driving`
}

// Sends one queued job. Returns 'sent', 'retry' (no signal / server down),
// or { rejected: message } (the server said no; retrying will not help).
async function sendJob(job) {
  if (job.kind === 'done') {
    let photoUrl = job.photoUrl
    if (!photoUrl) {
      const path = `proof/${randomId()}.${job.ext}`
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(path, job.blob, { contentType: job.type, upsert: false })
      if (error) {
        const status = Number(error.statusCode ?? error.status)
        return status >= 400 && status < 500 ? { rejected: "The photo couldn't be uploaded. Take it again." } : 'retry'
      }
      photoUrl = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
      // Remember the upload so a retry does not upload it twice.
      await outboxPut({ ...job, photoUrl })
    }
    const { error } = await supabase.rpc('complete_route_item', {
      p_code: job.code,
      p_item_id: job.itemId,
      p_lat: job.lat,
      p_lng: job.lng,
      p_accuracy: job.accuracy,
      p_captured_at: job.capturedAt,
      p_photo_url: photoUrl,
    })
    if (!error) return 'sent'
    return error.code ? { rejected: rejectionMessage(error) } : 'retry'
  }

  const { error } = await supabase.rpc('skip_route_item', {
    p_code: job.code,
    p_item_id: job.itemId,
    p_reason: job.reason,
  })
  if (!error) return 'sent'
  return error.code ? { rejected: rejectionMessage(error) } : 'retry'
}

function stateForJob(job) {
  if (job.kind === 'done') return 'done'
  return job.reason === 'nothing_there' ? 'not_found' : 'skipped'
}

export default function DriverPage({ vehicleCode }) {
  const [sheet, setSheet] = useState(() => readCache(vehicleCode))
  const [loadState, setLoadState] = useState('loading') // 'loading' | 'ok' | 'offline' | 'not_found'
  // Actions taken on this phone that the server may not have yet: itemId -> { state, reason, queued }
  const [local, setLocal] = useState({})
  // Per-card working state: itemId -> { phase: 'locating' | 'error', message }
  const [cards, setCards] = useState({})
  const [skipOpen, setSkipOpen] = useState(null)
  const [queuedCount, setQueuedCount] = useState(0)
  const inputRef = useRef(null)
  const activeItemRef = useRef(null)
  const flushingRef = useRef(false)

  const setCard = useCallback((id, value) => {
    setCards((prev) => {
      const next = { ...prev }
      if (value) next[id] = value
      else delete next[id]
      return next
    })
  }, [])

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('route_sheet', { p_code: vehicleCode })
    if (error) {
      setLoadState(readCache(vehicleCode) ? 'offline' : 'error')
      return
    }
    if (!data) {
      setLoadState('not_found')
      return
    }
    writeCache(vehicleCode, data)
    setSheet(data)
    setLoadState('ok')
  }, [vehicleCode])

  const flush = useCallback(async () => {
    if (flushingRef.current) return
    flushingRef.current = true
    let sentAny = false
    try {
      const jobs = (await outboxAll()).filter((j) => j.code === vehicleCode).sort((a, b) => a.id - b.id)
      let remaining = jobs.length
      for (const job of jobs) {
        const result = await sendJob(job)
        if (result === 'retry') break
        await outboxRemove(job.id)
        remaining -= 1
        if (result === 'sent') {
          sentAny = true
          setLocal((prev) => ({ ...prev, [job.itemId]: { ...prev[job.itemId], queued: false } }))
        } else {
          // Undo the optimistic change and say why on the card.
          setLocal((prev) => {
            const next = { ...prev }
            delete next[job.itemId]
            return next
          })
          setCard(job.itemId, { phase: 'error', message: result.rejected })
        }
      }
      setQueuedCount(remaining)
    } catch {
      // Queue unreadable right now; the next attempt will try again.
    } finally {
      flushingRef.current = false
    }
    if (sentAny) load()
  }, [vehicleCode, load, setCard])

  // First load: fetch the sheet, restore anything still queued, send it.
  useEffect(() => {
    let cancelled = false
    outboxAll()
      .then((jobs) => {
        if (cancelled) return
        const mine = jobs.filter((j) => j.code === vehicleCode)
        setQueuedCount(mine.length)
        setLocal(Object.fromEntries(mine.map((j) => [j.itemId, { state: stateForJob(j), reason: j.reason, queued: true }])))
      })
      .catch(() => {})
      .finally(() => {
        load()
        flush()
      })
    return () => {
      cancelled = true
    }
  }, [vehicleCode, load, flush])

  // Signal back: send the queue and refresh.
  useEffect(() => {
    const onOnline = () => {
      flush()
      load()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [flush, load])

  // While anything is queued, keep trying.
  useEffect(() => {
    if (queuedCount === 0) return
    const timer = setInterval(flush, RETRY_MS)
    return () => clearInterval(timer)
  }, [queuedCount, flush])

  async function enqueue(job, item) {
    const jobState = stateForJob(job)
    setLocal((prev) => ({ ...prev, [item.id]: { state: jobState, reason: job.reason, queued: true } }))
    setCard(item.id, null)
    setSkipOpen(null)
    try {
      await outboxPut(job)
    } catch {
      setLocal((prev) => {
        const next = { ...prev }
        delete next[item.id]
        return next
      })
      setCard(item.id, { phase: 'error', message: "Couldn't save on this phone. Try again." })
      return
    }
    setQueuedCount((n) => n + 1)
    flush()
  }

  function startClear(item) {
    activeItemRef.current = item
    setSkipOpen(null)
    inputRef.current?.click()
  }

  async function handlePhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    const item = activeItemRef.current
    if (!file || !item) return

    // GPS and time at the moment of the photo, as in the citizen flow.
    const capturedAt = new Date().toISOString()
    setCard(item.id, { phase: 'locating' })
    const [pos, photo] = await Promise.allSettled([
      getBestPosition({ maxWaitMs: 10000 }),
      compressImage(file, { maxEdge: PROOF_EDGE }),
    ])

    if (pos.status === 'rejected') {
      setCard(item.id, { phase: 'error', message: "Couldn't get your location. Turn on location and try again." })
      return
    }
    if (photo.status === 'rejected') {
      setCard(item.id, { phase: 'error', message: "Couldn't read this photo. Try again." })
      return
    }

    // Same check the server makes, done here first so the answer is instant
    // even with no signal.
    const metres = distanceKm(pos.value, item) * 1000
    if (metres > (sheet?.proof_radius_m ?? 100)) {
      setCard(item.id, {
        phase: 'error',
        message: TOO_FAR,
        detail: `About ${Math.round(metres)} m away. Go to the spot and try again.`,
      })
      return
    }

    enqueue(
      {
        code: vehicleCode,
        itemId: item.id,
        kind: 'done',
        blob: photo.value.blob,
        type: photo.value.type,
        ext: photo.value.ext,
        lat: pos.value.lat,
        lng: pos.value.lng,
        accuracy: pos.value.accuracy,
        capturedAt,
      },
      item,
    )
  }

  function skip(item, reason) {
    enqueue({ code: vehicleCode, itemId: item.id, kind: 'skip', reason }, item)
  }

  // ---- Render -----------------------------------------------------------

  if (loadState === 'not_found') {
    return (
      <Shell>
        <p className="p-4 text-base text-neutral-900">This route link is not valid. Ask your supervisor for the right link.</p>
      </Shell>
    )
  }
  if (!sheet) {
    return (
      <Shell>
        {loadState === 'loading' ? (
          <p className="flex items-center gap-2 p-4 text-base text-neutral-500">
            <Spinner /> Loading today's route…
          </p>
        ) : (
          <div className="p-4">
            <p className="text-base text-red-600">Couldn't load the route. Check your signal.</p>
            <button
              type="button"
              onClick={load}
              className="mt-4 h-12 w-full rounded-full bg-brand-blue text-base font-medium text-white"
            >
              Try again
            </button>
          </div>
        )}
      </Shell>
    )
  }

  const items = sheet.items.map((item) => {
    const mine = local[item.id]
    // The phone's action counts until the server has it.
    if (mine && item.state === 'pending') return { ...item, state: mine.state, skip_reason: mine.reason, queued: mine.queued }
    return { ...item, queued: false }
  })
  const open = items.filter((i) => i.state === 'pending')
  const closed = items.filter((i) => i.state !== 'pending')
  const total = items.length
  const doneCount = closed.length
  const pct = total ? Math.round((doneCount / total) * 100) : 0

  return (
    <Shell>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhoto}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
      />

      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white px-4 pt-3 pb-3">
        <OurCityWordmark className="mb-2 w-28" />
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-base font-medium text-neutral-900">{sheet.vehicle}</h1>
          <p className="text-sm text-neutral-500">{formatDate(sheet.date)}</p>
        </div>
        <p className="mt-1 text-sm text-neutral-500">
          {doneCount} of {total} done
        </p>
        <div
          className="mt-2 h-1.5 rounded-full bg-neutral-200"
          role="progressbar"
          aria-label="Route progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={doneCount}
        >
          <div className="h-1.5 rounded-full bg-brand-blue" style={{ width: `${pct}%` }} />
        </div>
      </header>

      <div aria-live="polite" className="px-4">
        {loadState === 'offline' && (
          <p className="mt-3 text-sm text-neutral-500">No signal — showing the last saved list.</p>
        )}
        {queuedCount > 0 && (
          <p className="mt-3 text-sm text-neutral-500">
            {queuedCount} saved on this phone. They will send when there is signal.
          </p>
        )}
      </div>

      {total === 0 && <p className="p-4 text-base text-neutral-500">Nothing on today's sheet.</p>}

      <ol className="flex flex-col gap-3 p-4">
        {open.map((item) => (
          <RouteCard
            key={item.id}
            item={item}
            card={cards[item.id]}
            skipOpen={skipOpen === item.id}
            onNavigateHref={directionsUrl(item)}
            onClear={() => startClear(item)}
            onToggleSkip={() => setSkipOpen((id) => (id === item.id ? null : item.id))}
            onSkip={(reason) => skip(item, reason)}
          />
        ))}
        {closed.map((item) => (
          <li key={item.id} className="flex min-h-12 items-center gap-3 rounded-xl bg-white px-4 py-3 text-sm text-neutral-500">
            <CheckIcon className="size-5 shrink-0 text-brand-action" />
            <span className="min-w-0 flex-1 truncate">
              {item.sequence}. {item.landmark || 'No landmark given'}
            </span>
            <span className="shrink-0">
              {item.state === 'done'
                ? 'Cleared'
                : item.state === 'not_found'
                  ? 'Nothing there'
                  : SKIP_LABEL[item.skip_reason] ?? 'Skipped'}
              {item.queued ? ' · waiting for signal' : ''}
            </span>
          </li>
        ))}
      </ol>
    </Shell>
  )
}

function Shell({ children }) {
  return <main className="min-h-dvh bg-neutral-50 pb-[env(safe-area-inset-bottom)]">{children}</main>
}

function RouteCard({ item, card, skipOpen, onNavigateHref, onClear, onToggleSkip, onSkip }) {
  const locating = card?.phase === 'locating'
  return (
    <li className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-blue text-sm text-white">
          {item.sequence}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium text-neutral-900">{item.landmark || 'No landmark given'}</p>
          {item.ward && <p className="text-sm text-neutral-500">{item.ward}</p>}
          {item.is_chronic && item.recur_days > 0 && (
            <span className="mt-2 inline-flex h-6 items-center rounded-full bg-orange-50 px-2.5 text-xs text-orange-900">
              Comes back every {item.recur_days} {item.recur_days === 1 ? 'day' : 'days'}
            </span>
          )}
        </div>
        {item.thumb_url && (
          <img
            src={item.thumb_url}
            alt=""
            loading="lazy"
            decoding="async"
            width="64"
            height="64"
            className="size-16 shrink-0 rounded-lg bg-neutral-100 object-cover"
          />
        )}
      </div>

      {card?.phase === 'error' && (
        <div className="mt-3" role="alert">
          <p className="text-base text-red-600">{card.message}</p>
          {card.detail && <p className="text-sm text-neutral-500">{card.detail}</p>}
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <a
          href={onNavigateHref}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-12 items-center justify-center rounded-full border border-neutral-200 bg-white text-base font-medium text-neutral-900"
        >
          Navigate
        </a>
        <button
          type="button"
          onClick={onClear}
          disabled={locating}
          className={`flex h-12 items-center justify-center gap-2 rounded-full text-base font-medium ${
            locating ? 'cursor-not-allowed bg-neutral-200 text-neutral-400' : 'bg-brand-blue text-white'
          }`}
        >
          {locating ? (
            <>
              <Spinner /> Checking…
            </>
          ) : card?.phase === 'error' ? (
            'Try again'
          ) : (
            'Mark cleared'
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onToggleSkip}
        aria-expanded={skipOpen}
        disabled={locating}
        className="mt-1 h-12 w-full text-sm text-neutral-500 disabled:cursor-not-allowed disabled:text-neutral-400"
      >
        Can't do this one
      </button>
      {skipOpen && (
        <div className="flex flex-col gap-2">
          {SKIP_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => onSkip(r.value)}
              className="h-12 w-full rounded-xl border border-neutral-200 bg-white px-4 text-left text-base text-neutral-900"
            >
              {r.label}
            </button>
          ))}
        </div>
      )}
    </li>
  )
}
