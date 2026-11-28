import { SEVERITY } from '../lib/severity'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fingerprint } from '../lib/fingerprint'
import { mapSpotType } from '../lib/status'
import { hasSeen, markSeen } from '../lib/seen'
import { NavigationIcon, ShareIcon, ShieldIcon, ThumbsUpIcon, XIcon } from './icons'
import { MOBILE_REPORT_SHEET_HEIGHT } from '../config/reportDetailLayout'
import CleanupVerification from './CleanupVerification'
import { cleanupPhotoUrl } from '../lib/cleanupReview'

// Report detail: a left panel on desktop (lg+), a draggable bottom sheet on phones.

const WASTE_TYPE = {
  garbage_pile: 'Household Waste',
  overflowing_bin: 'Overflowing Bin',
  construction_debris: 'Construction Debris',
  debris: 'Construction Debris', // the wizard's stored value
  dead_animal: 'Dead Animal',
  burning_waste: 'Burning Waste',
  other: 'Other',
}

function titleCase(value) {
  return String(value ?? '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function daysOpen(createdAt) {
  const days = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 86400000))
  if (days === 0) return { value: 'Today', label: 'Reported' }
  return { value: String(days), label: days === 1 ? 'Day' : 'Days' }
}

const SHEET_COLLAPSED = 60 // dvh
const DRAG_THRESHOLD_PX = 70

const PILL = 'inline-flex items-center gap-1.5 text-xs font-medium tracking-wide uppercase'

// ---- Pieces --------------------------------------------------------------

function Pills({ report }) {
  const severity = SEVERITY[report.severity]
  const status = mapSpotType(report.status)
  return (
    <div className="flex min-w-0 items-center gap-2">
      {severity && (
        <>
          <span className={`${PILL} ${severity.text}`}>
            <span className="size-2 rounded-full" style={{ backgroundColor: severity.color }} aria-hidden="true" />
            {severity.label}
          </span>
          <span className="text-neutral-300" aria-hidden="true">
            ·
          </span>
        </>
      )}
      <span className={`${PILL} ${status.text}`}>{status.label}</span>
    </div>
  )
}

function Photo({ report, seen, onSeen, onOpen }) {
  const [loaded, setLoaded] = useState(false)
  return (
    <div className="relative mx-5 mt-1 aspect-[16/11] shrink-0 overflow-hidden rounded-xl bg-neutral-100 lg:mx-0 lg:mt-0 lg:aspect-[4/3] lg:rounded-none">
      {!loaded && <div className="absolute inset-0 animate-pulse bg-neutral-100" aria-hidden="true" />}
      <button type="button" onClick={onOpen} aria-label="Open photo full screen" className="block size-full">
        <img
          src={report.photo_url}
          alt="Reported garbage"
          loading="eager"
          onLoad={() => setLoaded(true)}
          className={`size-full object-cover ${loaded ? '' : 'opacity-0'}`}
        />
      </button>
      <button
        type="button"
        onClick={onSeen}
        disabled={seen}
        className={`absolute right-3 bottom-3 inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium shadow-sm ${
          seen ? 'cursor-default bg-neutral-100 text-neutral-500' : 'bg-white/95 text-neutral-900 backdrop-blur'
        }`}
      >
        <ThumbsUpIcon />
        {seen ? 'You saw this' : 'I saw this too'}
      </button>
    </div>
  )
}

// Cleared reports: before beneath, after clipped by a draggable divider.
// The most persuasive thing the system produces, so it leads the panel.
function BeforeAfter({ report }) {
  const [pos, setPos] = useState(50) // % from the left where "after" begins
  const boxRef = useRef(null)
  const dragging = useRef(false)

  function moveTo(clientX) {
    const box = boxRef.current?.getBoundingClientRect()
    if (!box) return
    setPos(Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100)))
  }
  function onDown(e) {
    dragging.current = true
    e.currentTarget.setPointerCapture?.(e.pointerId)
    moveTo(e.clientX)
  }
  function onMove(e) {
    if (dragging.current) moveTo(e.clientX)
  }
  function onUp() {
    dragging.current = false
  }
  function onKey(e) {
    const step = e.shiftKey ? 10 : 5
    if (e.key === 'ArrowLeft') setPos((p) => Math.max(0, p - step))
    else if (e.key === 'ArrowRight') setPos((p) => Math.min(100, p + step))
    else if (e.key === 'Home') setPos(0)
    else if (e.key === 'End') setPos(100)
    else return
    e.preventDefault()
  }

  const days = daysOpen(report.cleared_at)
  const pill = 'pointer-events-none absolute top-3 inline-flex h-6 items-center rounded-full bg-white/95 px-2.5 text-xs font-medium text-neutral-900 shadow-sm'

  return (
    <div className="mx-5 mt-1 shrink-0 lg:mx-0 lg:mt-0">
      {/* touch-pan-y: sideways drags move the divider, never scroll the panel;
          the handle itself takes no touch scrolling at all. */}
      <div
        ref={boxRef}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        className="relative aspect-[16/11] cursor-ew-resize touch-pan-y overflow-hidden rounded-xl bg-neutral-100 select-none lg:aspect-[4/3] lg:rounded-none"
      >
        <img src={report.photo_url} alt="Before: the reported garbage" loading="eager" draggable="false" className="absolute inset-0 size-full object-cover" />
        <img
          src={cleanupPhotoUrl(report.after_photo_url)}
          alt="After: the spot once cleared"
          loading="eager"
          draggable="false"
          style={{ clipPath: `inset(0 0 0 ${pos}%)` }}
          className="absolute inset-0 size-full object-cover"
        />
        <span className={`${pill} left-3`}>Before</span>
        <span className={`${pill} right-3`}>After</span>
        <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-sm" style={{ left: `${pos}%` }} />
        <button
          type="button"
          role="slider"
          aria-label="Compare before and after"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`${Math.round(100 - pos)}% after`}
          onKeyDown={onKey}
          style={{ left: `${pos}%` }}
          className="absolute top-1/2 flex size-10 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full bg-white text-neutral-900 shadow-lg"
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" />
          </svg>
        </button>
      </div>
      <p className="mt-2 text-sm text-neutral-500 lg:px-5">
        Cleared {days.value === 'Today' ? 'today' : `${days.value} ${days.value === '1' ? 'day' : 'days'} ago`}
      </p>
    </div>
  )
}

function Stat({ value, label, text = false }) {
  return (
    <div className="px-4 py-1 first:pl-0">
      <p className={`${text ? 'text-base' : 'text-xl'} font-medium text-neutral-900`}>{value}</p>
      <p className="mt-0.5 text-xs text-neutral-500">{label}</p>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="shrink-0" aria-hidden="true">
      <div className="mx-5 mt-1 aspect-[16/11] animate-pulse rounded-xl bg-neutral-100 lg:mx-0 lg:mt-0 lg:aspect-[4/3] lg:rounded-none" />
      <div className="px-5 pt-6">
        <div className="h-7 w-2/5 animate-pulse rounded-lg bg-neutral-100" />
        <div className="mt-2 h-5 w-3/5 animate-pulse rounded-lg bg-neutral-100" />
        <div className="mt-4 h-4 w-28 animate-pulse rounded-lg bg-neutral-100" />
      </div>
      <div className="mx-5 mt-6 grid grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-11 animate-pulse rounded-lg bg-neutral-100" />
        ))}
      </div>
    </div>
  )
}

function Message({ text, actionLabel, onAction }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-5 py-16 text-center">
      <p className="text-base text-neutral-500">{text}</p>
      <button
        type="button"
        onClick={onAction}
        className="h-12 rounded-full border border-neutral-200 bg-white px-6 text-base font-medium text-neutral-900"
      >
        {actionLabel}
      </button>
    </div>
  )
}

function PhotoViewer({ url, onClose }) {
  const closeRef = useRef(null)
  useEffect(() => closeRef.current?.focus(), [])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black" role="dialog" aria-label="Photo">
      <img src={url} alt="Reported garbage, full size" className="max-h-full max-w-full object-contain" />
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="Close photo"
        className="absolute top-[calc(1rem+env(safe-area-inset-top))] right-4 flex size-12 items-center justify-center rounded-full bg-white/15 text-white"
      >
        <XIcon className="size-6" />
      </button>
    </div>
  )
}

// ---- Panel ---------------------------------------------------------------

export default function ReportDetailPanel({ detail, keyboardActive, onClose }) {
  const { status, report, area, retry, patchReport } = detail
  const [viewerOpen, setViewerOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const [seenIds, setSeenIds] = useState(() => new Set())
  const [expanded, setExpanded] = useState(true)
  const [dragY, setDragY] = useState(0)
  const dragRef = useRef(null) // { startY, moved }
  const toastTimer = useRef(null)
  const sectionRef = useRef(null)

  const seen = report ? seenIds.has(report.id) || hasSeen(report.id) : false

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  // Focus the panel when it opens, for keyboard and screen-reader users.
  useEffect(() => {
    sectionRef.current?.focus({ preventScroll: true })
  }, [])

  // Escape closes the photo viewer first, then the panel.
  useEffect(() => {
    if (!keyboardActive) return
    function onKeyDown(e) {
      if (e.key !== 'Escape') return
      if (viewerOpen) setViewerOpen(false)
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [keyboardActive, viewerOpen, onClose])

  function showToast(text) {
    setToast(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2000)
  }

  async function share() {
    const url = `${window.location.origin}/report/${encodeURIComponent(report?.id ?? '')}`
    if (navigator.share) {
      try {
        await navigator.share({ title: area ? `Garbage report · ${area}` : 'Garbage report', url })
      } catch {
        // cancelled by the user: nothing to do
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      showToast('Link copied')
    } catch {
      showToast("Couldn't copy the link")
    }
  }

  async function confirmSeen() {
    if (!report || seen) return
    const id = report.id
    // Count goes up straight away; no refetch.
    setSeenIds((prev) => new Set(prev).add(id))
    patchReport((r) => ({ seen_count: r.seen_count + 1 }))
    const { error } = await supabase.from('report_seen').insert({ report_id: id, fingerprint })
    if (!error) {
      markSeen(id)
      return
    }
    // 23505 = this device already confirmed (or reported it): already counted.
    patchReport((r) => ({ seen_count: r.seen_count - 1 }))
    if (error.code === '23505') {
      markSeen(id)
      return
    }
    setSeenIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  // ---- Mobile sheet dragging (handle only) ----
  function onHandleDown(e) {
    dragRef.current = { startY: e.clientY, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  function onHandleMove(e) {
    if (!dragRef.current) return
    const dy = e.clientY - dragRef.current.startY
    if (Math.abs(dy) > 6) dragRef.current.moved = true
    setDragY(dy)
  }
  function onHandleUp() {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = { ...drag, released: true }
    if (dragY > DRAG_THRESHOLD_PX) {
      if (expanded) setExpanded(false)
      else onClose()
    } else if (dragY < -DRAG_THRESHOLD_PX) {
      setExpanded(true)
    }
    setDragY(0)
  }
  function onHandleClick() {
    // A drag is not a tap.
    if (dragRef.current?.moved) {
      dragRef.current = null
      return
    }
    dragRef.current = null
    setExpanded((v) => !v)
  }

  const baseHeight = expanded ? MOBILE_REPORT_SHEET_HEIGHT : SHEET_COLLAPSED
  const sheetHeight = `calc(${baseHeight}dvh - ${dragY}px)`
  const dragging = dragY !== 0

  let body
  if (status === 'loading') {
    body = <Skeleton />
  } else if (status === 'not_found') {
    body = <Message text="This report isn't available" actionLabel="Back to map" onAction={onClose} />
  } else if (status === 'error') {
    body = <Message text="Couldn't load this report" actionLabel="Try again" onAction={retry} />
  } else {
    const days = daysOpen(report.created_at)
    body = (
      <>
        {report.after_photo_url ? (
          <BeforeAfter key={report.id} report={report} />
        ) : (
          <Photo key={report.id} report={report} seen={seen} onSeen={confirmSeen} onOpen={() => setViewerOpen(true)} />
        )}
        <CleanupVerification key={report.id} report={report} retry={retry} />

        <p className="flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs text-neutral-400">
          <ShieldIcon />
          All reports are anonymous
        </p>

        <div className="px-5 pt-4">
          <h2 className="text-2xl font-medium text-neutral-900" aria-live="polite">
            {area ?? <span className="text-neutral-400">Locating…</span>}
          </h2>
          {report.landmark && <p className="mt-0.5 text-base text-neutral-500">{report.landmark}</p>}
          {report.ward_name && report.ward_name !== area && <p className="mt-0.5 text-sm text-neutral-500">{report.ward_name}</p>}
          {report.cleared_at && (
            <p className="mt-2 text-sm text-neutral-500">
              Reported {new Date(report.created_at).toLocaleString()} · Cleaned {new Date(report.cleared_at).toLocaleString()}
            </p>
          )}
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${report.lat},${report.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex h-10 items-center gap-1.5 text-sm font-medium text-neutral-900"
          >
            <NavigationIcon />
            Get directions
          </a>
        </div>

        <div className="mx-5 mt-5 grid grid-cols-3 divide-x divide-neutral-200">
          <Stat value={String(report.seen_count)} label="People saw it" />
          <Stat value={days.value} label={days.label} />
          <Stat value={WASTE_TYPE[report.category] ?? titleCase(report.category)} label="Waste Type" text />
        </div>
      </>
    )
  }

  return (
    <>
      {/* Phones: light backdrop so the map stays visible. Desktop: no backdrop, map stays usable. */}
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 z-10 bg-black/20 lg:hidden"
      />
      <section
        ref={sectionRef}
        tabIndex={-1}
        role="dialog"
        aria-label="Report details"
        style={{ '--sheet-h': sheetHeight, '--sheet-max-h': `${MOBILE_REPORT_SHEET_HEIGHT}dvh` }}
        className={`fixed inset-x-0 bottom-0 z-10 flex h-[var(--sheet-h)] max-h-[var(--sheet-max-h)] flex-col overflow-hidden rounded-t-3xl bg-white shadow-lg outline-none lg:inset-x-auto lg:top-0 lg:left-[var(--rail-width,0px)] lg:h-screen lg:max-h-none lg:w-[420px] lg:rounded-none lg:border-r lg:border-neutral-200 lg:shadow-none motion-safe:lg:animate-panel-in ${
          dragging ? '' : 'transition-[height] duration-200'
        }`}
      >
        <button
          type="button"
          aria-label={expanded ? 'Make details smaller' : 'Make details bigger'}
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
          onClick={onHandleClick}
          className="flex h-6 w-full shrink-0 touch-none justify-center lg:hidden"
        >
          <span className="mx-auto mt-3 h-1 w-10 rounded-full bg-neutral-300" aria-hidden="true" />
        </button>

        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between border-b border-neutral-100 bg-white px-5 py-4">
            {report ? <Pills report={report} /> : <div className="h-4 w-40 animate-pulse rounded bg-neutral-100" />}
            <div className="flex shrink-0 items-center gap-1">
              {report && (
                <button
                  type="button"
                  onClick={share}
                  aria-label="Share report"
                  className="flex size-10 items-center justify-center rounded-full text-neutral-900 hover:bg-neutral-100"
                >
                  <ShareIcon />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex size-10 items-center justify-center rounded-full text-neutral-900 hover:bg-neutral-100"
              >
                <XIcon />
              </button>
            </div>
            {toast && (
              <p
                role="status"
                className="absolute top-full right-5 mt-2 rounded-full bg-brand-deep px-3 py-1.5 text-sm text-white shadow-sm"
              >
                {toast}
              </p>
            )}
          </div>
          {body}
        </div>
      </section>

      {viewerOpen && report && <PhotoViewer url={report.photo_url} onClose={() => setViewerOpen(false)} />}
    </>
  )
}
