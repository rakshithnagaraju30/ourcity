import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { XIcon } from './icons'

const OFFSET = 16
const EDGE = 8

// "MCD #80" from authority "MCD" and code "80"; a code like "NDMC_9" gives "NDMC #9".
function codeLine({ authority, code, zone }) {
  const number = String(code ?? '').match(/(\d+)$/)?.[1] ?? code
  const ref = authority && number ? `${authority} #${number}` : (number ?? '')
  return [ref, zone].filter(Boolean).join(' · ')
}

// The ward info card. Driven imperatively by the map through `ref`
// (show / move / pin / hide), so moving the mouse never re-renders the map;
// only this card re-renders, and only when the ward under the cursor changes.
//   hover mode (desktop): follows the cursor, pointer-events-none — otherwise
//                         the card would steal the mouse and the hover flickers
//   tap mode (touch):     fixed bottom-centre, with a close button
export default function WardCard({ ref, onClose }) {
  const [card, setCard] = useState(null) // { props, mode }
  const elRef = useRef(null)
  const cursorRef = useRef({ x: 0, y: 0 })

  // Places the card 16px right/below the cursor, flipping at viewport edges.
  function place() {
    const el = elRef.current
    if (!el || el.dataset.mode !== 'hover') return
    const { x, y } = cursorRef.current
    const { width, height } = el.getBoundingClientRect()
    let left = x + OFFSET
    let top = y + OFFSET
    if (left + width > window.innerWidth - EDGE) left = x - OFFSET - width
    if (top + height > window.innerHeight - EDGE) top = y - OFFSET - height
    el.style.transform = `translate(${Math.max(EDGE, left)}px, ${Math.max(EDGE, top)}px)`
  }

  useImperativeHandle(ref, () => ({
    show(props) {
      setCard((prev) => (prev?.mode === 'hover' && prev.props.id === props.id ? prev : { props, mode: 'hover' }))
    },
    move(x, y) {
      cursorRef.current = { x, y }
      place()
    },
    pin(props) {
      setCard({ props, mode: 'tap' })
    },
    hide() {
      setCard(null)
    },
  }))

  // New content can change the size: re-place before paint.
  useLayoutEffect(place, [card])

  if (!card) return null
  const { props, mode } = card
  const total = Number(props.total_count) || 0
  const line = codeLine(props)

  const content = (
    <>
      <p className="text-base font-medium text-neutral-900">{props.name}</p>
      {line && <p className="mt-0.5 font-mono text-xs text-neutral-400">{line}</p>}
      {props.zone && <p className="text-sm text-neutral-500">{props.zone}</p>}
      {props.total_count == null ? <p className="mt-1.5 text-sm text-neutral-500">Report counts unavailable</p> : total > 0 ? (
        <p className="mt-1.5 text-sm font-medium text-red-600">
          {total} {total === 1 ? 'report' : 'reports'}
        </p>
      ) : (
        <p className="mt-1.5 text-sm text-neutral-400">No reports yet</p>
      )}
    </>
  )

  const shell = 'w-auto min-w-[200px] max-w-[260px] rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-lg'

  if (mode === 'hover') {
    return (
      <div
        ref={elRef}
        data-mode="hover"
        aria-hidden="true"
        className={`pointer-events-none fixed top-0 left-0 z-[5] transition-opacity duration-100 ${shell}`}
      >
        {content}
      </div>
    )
  }

  return (
    <div
      ref={elRef}
      data-mode="tap"
      role="status"
      className={`pointer-events-auto fixed bottom-[calc(14.5rem+env(safe-area-inset-bottom))] left-1/2 z-[5] -translate-x-1/2 pr-10 ${shell}`}
    >
      {content}
      <button
        type="button"
        aria-label="Close ward details"
        onClick={onClose}
        className="absolute top-1 right-1 flex size-10 items-center justify-center rounded-full text-neutral-500"
      >
        <XIcon className="size-4" />
      </button>
    </div>
  )
}
