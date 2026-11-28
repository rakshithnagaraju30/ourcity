import { useCallback, useEffect, useRef, useState } from 'react'
import OurCityWordmark from '../../components/OurCityWordmark'
import { opsSupabase } from '../../lib/opsSupabase'
import { formatPlate, vehicleClassLabel } from '../../lib/vehicleClasses'
import { compressImage } from '../../lib/compressImage'
import { getBestPosition } from '../../lib/geolocation'
import { distanceKm } from '../../lib/region'
import { SEVERITY, daysSince } from '../../lib/severity'
import { loadMyWorker } from '../../lib/workerAuth'
import { CheckIcon, Spinner } from '../../components/icons'
import { enqueue, flush, queueKey, queuedJobs } from './clearQueue'
import { pushSupported, turnOnAlerts } from './pwa'

// Today: the worker's open spots, severe first, then oldest first.
// Built for a cheap phone, 3G, midday sun and one hand: nothing under 15px,
// every control at least h-12, near-black on white.

const RETRY_MS = 20000
const SKIP_REASONS = [
  { value: 'not_accessible', label: 'Not accessible' },
  { value: 'too_large', label: 'Too large for this vehicle' },
  { value: 'nothing_there', label: 'Nothing there' },
  { value: 'not_my_area', label: 'Not my area' },
]
const SKIP_LABEL = Object.fromEntries(SKIP_REASONS.map((r) => [r.value, r.label]))
const TOO_FAR = 'You look too far from this spot. Move closer and retry.'

const cacheKey = (workerId) => `our-city.work.today.${workerId}`
function readCache(workerId) {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(workerId)) || 'null')
  } catch {
    return null
  }
}
function writeCache(workerId, value) {
  try {
    localStorage.setItem(cacheKey(workerId), JSON.stringify(value))
  } catch {
    // full or blocked: still works online
  }
}

function indiaDayStart() {
  const ist = new Date(Date.now() + 5.5 * 3600000)
  ist.setUTCHours(0, 0, 0, 0)
  return new Date(ist.getTime() - 5.5 * 3600000).toISOString()
}

function wardOf(report) {
  const ward = (report.report_jurisdictions ?? []).map((rj) => rj.jurisdictions).find((j) => j?.level === 'ward')
  return ward?.name ?? null
}

function directionsUrl(r) {
  return `https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lng}&travelmode=driving`
}

async function fetchToday(workerId) {
  const since = indiaDayStart()
  const [open, cleared, issues, sentBack, vehicles] = await Promise.all([
    // Row-level security decides which reports come back; no filtering here.
    opsSupabase
      .from('reports')
      .select('id, lat, lng, photo_url, thumb_url, landmark, area_name, severity, status, created_at, report_jurisdictions(jurisdictions(name, level))')
      .neq('status', 'cleared')
      .order('severity', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: true })
      .limit(200),
    opsSupabase
      .from('clearances')
      .select('id, report_id, created_at, review_status, reports!clearances_report_id_fkey(landmark, area_name)')
      .eq('worker_id', workerId)
      .gte('created_at', since)
      .order('created_at'),
    opsSupabase
      .from('clearance_issues')
      .select('id, report_id, reason, created_at, reports(landmark, area_name)')
      .eq('worker_id', workerId)
      .gte('created_at', since),
    opsSupabase
      .from('clearances')
      .select('id', { count: 'exact', head: true })
      .eq('worker_id', workerId)
      .eq('review_status', 'rejected')
      .is('worker_seen_at', null),
    // Today's vehicle(s). Its wards decide the list above; with no
    // assignment today the worker's standing wards do.
    opsSupabase.rpc('my_vehicle_today'),
  ])
  const failed = [open, cleared, issues, sentBack, vehicles].find((r) => r.error)
  if (failed) return { error: failed.error }
  return {
    data: {
      open: open.data,
      cleared: cleared.data,
      issues: issues.data,
      sentBack: sentBack.count ?? 0,
      vehicles: vehicles.data ?? [],
      fetchedAt: Date.now(),
    },
  }
}

export default function Today({ worker, settings, onSignedOut }) {
  const [data, setData] = useState(() => readCache(worker.id))
  const [offline, setOffline] = useState(false)
  const [queued, setQueued] = useState([]) // jobs waiting on this phone
  const [cards, setCards] = useState({}) // reportId -> { phase: 'checking' | 'error', message }
  const [skipOpen, setSkipOpen] = useState(null)
  const [alerts, setAlerts] = useState(() => (pushSupported() ? Notification.permission : 'unsupported'))
  const inputRef = useRef(null)
  const activeRef = useRef(null)
  const proofRadius = settings?.proof_radius_m ?? 100

  const setCard = useCallback((id, value) => {
    setCards((prev) => {
      const next = { ...prev }
      if (value) next[id] = value
      else delete next[id]
      return next
    })
  }, [])

  const refreshQueue = useCallback(async () => {
    try {
      setQueued(await queuedJobs(worker.id))
    } catch {
      setQueued([])
    }
  }, [worker.id])

  const load = useCallback(async () => {
    // Re-check the worker on every load: a deactivation applies right away.
    const me = await loadMyWorker()
    if (me.notRegistered || me.signedOut) {
      onSignedOut(me.notRegistered ? 'not_registered' : 'signed_out')
      return
    }
    const result = await fetchToday(worker.id)
    if (result.error) {
      setOffline(true)
      return
    }
    setOffline(false)
    setData(result.data)
    writeCache(worker.id, result.data)
  }, [worker.id, onSignedOut])

  const sync = useCallback(async () => {
    let sent = false
    await flush(worker.id, (job, result) => {
      if (result === 'sent') sent = true
      else setCard(job.reportId, { phase: 'error', message: result.rejected })
    })
    await refreshQueue()
    if (sent) load()
  }, [worker.id, load, refreshQueue, setCard])

  useEffect(() => {
    let alive = true
    // Both load asynchronously; state is only set once they return.
    Promise.resolve()
      .then(refreshQueue)
      .then(() => alive && sync())
    Promise.resolve().then(load)
    return () => {
      alive = false
    }
  }, [load, sync, refreshQueue])

  useEffect(() => {
    const onOnline = () => {
      sync()
      load()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [sync, load])

  useEffect(() => {
    if (queued.length === 0) return
    const timer = setInterval(sync, RETRY_MS)
    return () => clearInterval(timer)
  }, [queued.length, sync])

  // ---- Clearing: two taps, no form -------------------------------------
  function startClear(report) {
    activeRef.current = report
    setSkipOpen(null)
    setCard(report.id, null)
    inputRef.current?.click()
  }

  async function handlePhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    const report = activeRef.current
    if (!file || !report) return
    // GPS and time at the exact moment the photo comes back.
    const capturedAt = new Date().toISOString()
    setCard(report.id, { phase: 'checking' })
    const [pos, photo] = await Promise.allSettled([getBestPosition({ maxWaitMs: 10000 }), compressImage(file)])
    if (pos.status === 'rejected') {
      setCard(report.id, { phase: 'error', message: "Couldn't get your location. Turn on location and retry." })
      return
    }
    if (photo.status === 'rejected') {
      setCard(report.id, { phase: 'error', message: "Couldn't read the photo. Take it again." })
      return
    }
    // The proof: no override. The server checks the same distance again.
    const metres = distanceKm(pos.value, report) * 1000
    if (metres > proofRadius) {
      setCard(report.id, { phase: 'error', message: TOO_FAR, detail: `About ${Math.round(metres)} m away.` })
      return
    }
    await enqueue({
      code: queueKey(worker.id),
      kind: 'clearance',
      workerId: worker.id,
      reportId: report.id,
      landmark: report.landmark || report.area_name || null,
      blob: photo.value.blob,
      type: photo.value.type,
      ext: photo.value.ext,
      lat: pos.value.lat,
      lng: pos.value.lng,
      capturedAt,
    })
    setCard(report.id, null)
    await refreshQueue()
    sync()
  }

  async function reportIssue(report, reason) {
    setSkipOpen(null)
    await enqueue({
      code: queueKey(worker.id),
      kind: 'issue',
      workerId: worker.id,
      reportId: report.id,
      landmark: report.landmark || report.area_name || null,
      reason,
    })
    await refreshQueue()
    sync()
  }

  async function ackSentBack() {
    await opsSupabase.rpc('ack_rejected_clearances')
    load()
  }

  async function enableAlerts() {
    setAlerts(await turnOnAlerts(worker.id) === 'on' ? 'granted' : Notification.permission)
  }

  // ---- What to show ---------------------------------------------------
  const queuedIds = new Set(queued.map((j) => j.reportId))
  const handledIds = new Set([
    ...(data?.cleared ?? []).map((c) => c.report_id),
    ...(data?.issues ?? []).map((i) => i.report_id),
  ])
  const open = (data?.open ?? []).filter((r) => !queuedIds.has(r.id) && !handledIds.has(r.id))
  const done = [
    ...(data?.cleared ?? []).map((c) => ({ id: c.id, label: c.reports?.landmark || c.reports?.area_name || 'Spot', note: 'Cleared', waiting: false, ok: true })),
    ...(data?.issues ?? []).map((i) => ({ id: i.id, label: i.reports?.landmark || i.reports?.area_name || 'Spot', note: SKIP_LABEL[i.reason], waiting: false, ok: false })),
    ...queued.map((j) => ({ id: `q${j.id}`, label: j.landmark || 'Spot', note: j.kind === 'clearance' ? 'Cleared' : SKIP_LABEL[j.reason], waiting: true, ok: j.kind === 'clearance' })),
  ]
  const total = open.length + done.length
  const pct = total ? Math.round((done.length / total) * 100) : 0

  return (
    <main className="min-h-dvh bg-neutral-100 pb-[calc(2rem+env(safe-area-inset-bottom))] text-neutral-900">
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

      <header className="sticky top-0 z-10 border-b border-neutral-300 bg-white px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3">
        <OurCityWordmark className="mb-2 w-28" />
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="truncate text-lg font-medium">{worker.name}</h1>
          {data?.vehicles?.length > 0 && (
            <p className="shrink-0 text-right font-mono text-[15px] text-neutral-700">
              {data.vehicles.map((v) => `${formatPlate(v.registration_number)} · ${vehicleClassLabel(v.vehicle_class)}`).join(', ')}
            </p>
          )}
        </div>
        <p className="mt-1 text-[15px] text-neutral-700">
          {done.length} of {total} done
        </p>
        <div
          className="mt-2 h-2 rounded-full bg-neutral-200"
          role="progressbar"
          aria-label="Today's progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done.length}
        >
          <div className="h-2 rounded-full bg-brand-blue" style={{ width: `${pct}%` }} />
        </div>
      </header>

      <div className="flex flex-col gap-2 px-4 pt-3" aria-live="polite">
        {queued.length > 0 && (
          <p className="inline-flex h-10 w-fit items-center rounded-full bg-brand-blue px-4 text-[15px] font-medium text-white">
            {queued.length} waiting to upload
          </p>
        )}
        {offline && <p className="text-[15px] text-neutral-700">No signal — showing the last saved list.</p>}
        {data?.sentBack > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-red-600 bg-white p-3">
            <p className="text-[15px] font-medium text-red-700">
              {data.sentBack === 1 ? '1 clearance was' : `${data.sentBack} clearances were`} sent back by the office. It is on your list again.
            </p>
            <button type="button" onClick={ackSentBack} className="h-12 shrink-0 rounded-full border border-neutral-300 px-4 text-[15px] font-medium">
              OK
            </button>
          </div>
        )}
        {alerts === 'default' && (
          <button
            type="button"
            onClick={enableAlerts}
            className="h-12 rounded-full border border-neutral-300 bg-white text-[15px] font-medium"
          >
            Get alerts for severe spots
          </button>
        )}
      </div>

      {!data && !offline && (
        <p className="flex items-center gap-2 px-4 pt-6 text-base text-neutral-700">
          <Spinner /> Loading today's spots…
        </p>
      )}
      {data && total === 0 && <p className="px-4 pt-6 text-base text-neutral-700">No open spots in your area today.</p>}

      <ol className="px-4 pt-3">
        {open.map((r) => (
          <SpotCard
            key={r.id}
            report={r}
            card={cards[r.id]}
            skipOpen={skipOpen === r.id}
            onClear={() => startClear(r)}
            onToggleSkip={() => setSkipOpen((id) => (id === r.id ? null : r.id))}
            onSkip={(reason) => reportIssue(r, reason)}
          />
        ))}
        {done.map((d) => (
          <li
            key={d.id}
            className={`mb-2 flex min-h-12 items-center gap-3 rounded-xl px-4 py-3 text-[15px] ${
              d.ok ? 'bg-brand-growth text-brand-action' : 'bg-white text-neutral-700'
            }`}
          >
            {d.ok ? <CheckIcon className="size-6 shrink-0 text-brand-action" /> : <span className="size-6 shrink-0" aria-hidden="true" />}
            <span className="min-w-0 flex-1 truncate font-medium">{d.label}</span>
            <span className="shrink-0">
              {d.note}
              {d.waiting ? ' · waiting' : ''}
            </span>
          </li>
        ))}
      </ol>
    </main>
  )
}

function SpotCard({ report, card, skipOpen, onClear, onToggleSkip, onSkip }) {
  const severity = SEVERITY[report.severity]
  const days = daysSince(report.created_at)
  const ward = wardOf(report)
  const place = [report.area_name, ward].filter(Boolean).join(' · ')
  const checking = card?.phase === 'checking'

  return (
    <li className="mb-3 rounded-xl border border-neutral-300 bg-white p-4">
      <div className="flex gap-3">
        {(report.thumb_url || report.photo_url) && (
          <img
            src={report.thumb_url || report.photo_url}
            alt=""
            width="80"
            height="80"
            loading="lazy"
            decoding="async"
            className="size-20 shrink-0 rounded-lg bg-neutral-200 object-cover"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium text-neutral-900">{report.landmark || report.area_name || 'No landmark given'}</p>
          {place && <p className="text-[15px] text-neutral-700">{place}</p>}
          <p className="text-[15px] text-neutral-600">{days === 0 ? 'Reported today' : `Open ${days} ${days === 1 ? 'day' : 'days'}`}</p>
          {severity && (
            <span className={`mt-1.5 inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium ${severity.pill}`}>
              <span className="size-2.5 rounded-full" style={{ backgroundColor: severity.color }} aria-hidden="true" />
              {severity.label}
            </span>
          )}
        </div>
      </div>

      {card?.phase === 'error' && (
        <div className="mt-3" role="alert">
          <p className="text-base font-medium text-red-700">{card.message}</p>
          {card.detail && <p className="text-[15px] text-neutral-700">{card.detail}</p>}
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <a
          href={directionsUrl(report)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-12 items-center justify-center rounded-full border-2 border-neutral-900 bg-white text-base font-medium text-neutral-900"
        >
          Navigate
        </a>
        <button
          type="button"
          onClick={onClear}
          disabled={checking}
          className={`flex h-12 items-center justify-center gap-2 rounded-full text-base font-medium ${
            checking ? 'cursor-not-allowed bg-neutral-300 text-neutral-600' : 'bg-brand-blue text-white'
          }`}
        >
          {checking ? (
            <>
              <Spinner /> Checking…
            </>
          ) : card?.phase === 'error' ? (
            'Retake'
          ) : (
            'Clear it'
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onToggleSkip}
        aria-expanded={skipOpen}
        disabled={checking}
        className="mt-1 h-12 w-full text-[15px] font-medium text-neutral-700 underline-offset-2 disabled:text-neutral-400"
      >
        Can't clear this
      </button>
      {skipOpen && (
        <div className="flex flex-col gap-2">
          {SKIP_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => onSkip(r.value)}
              className="h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-left text-base text-neutral-900"
            >
              {r.label}
            </button>
          ))}
        </div>
      )}
    </li>
  )
}
