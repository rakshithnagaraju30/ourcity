import { useEffect, useRef, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { randomId } from '../../lib/randomId'
import { cleanupPhotoUrl } from '../../lib/cleanupReview'
import { XIcon } from '../../components/icons'

// The manual moderation step for faces and number plates. The admin drags a
// box over each face or plate; the browser pixelates and blurs those areas,
// uploads the copy, and redact_report_photo() swaps it in everywhere the
// public sees the photo. The original file is then deleted from storage, so
// the unblurred version stops being served.

const MAX_SIDE = 2000 // px; larger photos are scaled down in the blurred copy
const BLOCK = 24 // pixelation block size, px of the output image

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous' // needed to read the pixels back out of the canvas
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('load'))
    img.src = url
  })
}

// Pixelate, then blur on top, so nothing recognisable survives either way.
function redact(img, boxes) {
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.round(img.naturalWidth * scale)
  const h = Math.round(img.naturalHeight * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, w, h)
  for (const b of boxes) {
    const x = Math.round(b.x * w)
    const y = Math.round(b.y * h)
    const bw = Math.max(1, Math.round(b.w * w))
    const bh = Math.max(1, Math.round(b.h * h))
    const small = document.createElement('canvas')
    small.width = Math.max(1, Math.ceil(bw / BLOCK))
    small.height = Math.max(1, Math.ceil(bh / BLOCK))
    small.getContext('2d').drawImage(canvas, x, y, bw, bh, 0, 0, small.width, small.height)
    ctx.save()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(small, 0, 0, small.width, small.height, x, y, bw, bh)
    const copy = document.createElement('canvas')
    copy.width = w
    copy.height = h
    copy.getContext('2d').drawImage(canvas, 0, 0)
    ctx.beginPath()
    ctx.rect(x, y, bw, bh)
    ctx.clip()
    ctx.filter = `blur(${Math.round(BLOCK / 2)}px)`
    ctx.drawImage(copy, 0, 0)
    ctx.restore()
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), 'image/jpeg', 0.85))
}

export default function PhotoRedactor({ report, onClose, onChanged }) {
  const [which, setWhich] = useState('photo')
  const [boxes, setBoxes] = useState([])
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  const frameRef = useRef(null)
  const closeRef = useRef(null)
  const url = which === 'photo' ? report.photo_url : cleanupPhotoUrl(report.after_photo_url)

  useEffect(() => closeRef.current?.focus(), [])
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function pick(next) {
    setWhich(next)
    setBoxes([])
    setMessage(null)
    setError(null)
  }

  // Box coordinates are fractions of the photo, so they survive any display size.
  function point(e) {
    const r = frameRef.current.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  function onDown(e) {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const p = point(e)
    setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })
  }
  function onMove(e) {
    if (!draft) return
    const p = point(e)
    setDraft((d) => ({ ...d, x1: p.x, y1: p.y }))
  }
  function onUp() {
    if (!draft) return
    const box = { x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), w: Math.abs(draft.x1 - draft.x0), h: Math.abs(draft.y1 - draft.y0) }
    if (box.w > 0.01 && box.h > 0.01) setBoxes((b) => [...b, box])
    setDraft(null)
  }

  async function markChecked() {
    setBusy(true)
    setError(null)
    const { error } = await opsSupabase.rpc('mark_photos_checked', { p_report_id: report.id })
    setBusy(false)
    if (error) {
      setError("Couldn't save that.")
      return
    }
    onChanged(report.id, { photos_checked_at: new Date().toISOString() })
    onClose()
  }

  async function saveBlurred() {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const img = await loadImage(url)
      const blob = await redact(img, boxes)
      const path = `redacted/${randomId()}.jpg`
      const bucket = opsSupabase.storage.from('report-photos')
      const up = await bucket.upload(path, blob, { contentType: 'image/jpeg', upsert: false })
      if (up.error) throw new Error('upload')
      const newUrl = bucket.getPublicUrl(path).data.publicUrl
      const { data: oldPaths, error } = await opsSupabase.rpc('redact_report_photo', { p_report_id: report.id, p_which: which, p_new_url: newUrl })
      if (error) throw new Error('swap')
      const removed = oldPaths?.length ? await bucket.remove(oldPaths) : { error: null }
      const patch = which === 'photo' ? { photo_url: newUrl, thumb_url: newUrl } : { after_photo_url: newUrl }
      onChanged(report.id, { ...patch, photos_checked_at: new Date().toISOString() })
      setBoxes([])
      setMessage(
        removed.error
          ? 'Blurred copy is now the public photo, but the original file could not be deleted. Delete it in Storage.'
          : 'Blurred copy is now the public photo. The original was deleted.',
      )
    } catch (e) {
      setError(
        e.message === 'load'
          ? "Couldn't load this photo."
          : e.message === 'upload'
            ? "Couldn't upload the blurred copy."
            : e.message === 'swap'
              ? "Couldn't replace the photo."
              : "Couldn't read this photo's pixels (the storage server must allow cross-origin reads).",
      )
    }
    setBusy(false)
  }

  const shownBoxes = draft
    ? [...boxes, { x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), w: Math.abs(draft.x1 - draft.x0), h: Math.abs(draft.y1 - draft.y0) }]
    : boxes

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6" role="dialog" aria-modal="true" aria-label="Check photo for faces and number plates">
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-xl bg-white">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <h2 className="text-base font-medium">Faces and number plates</h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="flex size-10 items-center justify-center rounded-full hover:bg-neutral-100">
            <XIcon />
          </button>
        </div>
        <div className="overflow-y-auto p-5">
          <p className="text-sm text-neutral-500">Drag a box over every face and every vehicle number plate. They will be pixelated and blurred in the public photo.</p>
          {report.after_photo_url && (
            <div className="mt-3 flex gap-2" role="group" aria-label="Which photo">
              {[
                ['photo', 'Report photo'],
                ['after', 'Cleared photo'],
              ].map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={which === v}
                  onClick={() => pick(v)}
                  className={`h-8 rounded-full px-3 text-xs font-medium ${which === v ? 'bg-neutral-900 text-white' : 'border border-neutral-200 bg-white text-neutral-900'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div
            ref={frameRef}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="relative mt-3 w-fit max-w-full cursor-crosshair touch-none select-none"
          >
            <img src={url} alt="Photo to check" draggable="false" className="block max-h-[60vh] max-w-full" />
            {shownBoxes.map((b, i) => (
              <span
                key={i}
                className="pointer-events-none absolute border-2 border-white bg-neutral-900/50 outline outline-1 outline-neutral-900"
                style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
              />
            ))}
          </div>
          {boxes.length > 0 && (
            <button type="button" onClick={() => setBoxes((b) => b.slice(0, -1))} className="mt-2 h-8 rounded-full px-3 text-xs font-medium text-neutral-900 hover:bg-neutral-100">
              Undo last box ({boxes.length})
            </button>
          )}
          {message && <p className="mt-3 text-sm text-neutral-700">{message}</p>}
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-3 border-t border-neutral-200 px-5 py-3">
          <button
            type="button"
            onClick={markChecked}
            disabled={busy || boxes.length > 0}
            className="h-10 rounded-full border border-neutral-200 bg-white px-5 text-sm font-medium text-neutral-900 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
          >
            Nothing to blur
          </button>
          <button
            type="button"
            onClick={saveBlurred}
            disabled={busy || boxes.length === 0}
            className="h-10 rounded-full bg-neutral-900 px-5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
          >
            {busy ? 'Saving…' : 'Save blurred copy'}
          </button>
        </div>
      </div>
    </div>
  )
}
