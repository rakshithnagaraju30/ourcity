import { useEffect, useRef, useState } from 'react'

// Two lines on one axis: reports made per day and reports cleared per day.
// Colours: dataviz categorical slots 1 and 2 (validated; orange is below 3:1
// against white, so both lines are direct-labelled and a table view exists).
const SERIES = [
  { key: 'reported', label: 'Reported', color: '#257de0' },
  { key: 'cleared', label: 'Cleared', color: '#f47230' },
]
const H = 224
const PAD = { top: 12, right: 72, bottom: 28, left: 36 }

function niceMax(v) {
  if (v <= 4) return 4
  const step = 10 ** Math.floor(Math.log10(v))
  return Math.ceil(v / step) * step
}

const dayLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export default function DailyChart({ days }) {
  const boxRef = useRef(null)
  const [width, setWidth] = useState(800)
  const [hover, setHover] = useState(null)
  const [asTable, setAsTable] = useState(false)

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(320, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [asTable])

  const max = niceMax(Math.max(1, ...days.flatMap((d) => [d.reported, d.cleared])))
  const innerW = width - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const x = (i) => PAD.left + (days.length <= 1 ? 0 : (i / (days.length - 1)) * innerW)
  const y = (v) => PAD.top + innerH - (v / max) * innerH
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max]
  const path = (key) => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join('')
  const last = days.length - 1

  // Direct labels at the line ends; nudge apart when they would collide.
  const endY = SERIES.map((s) => y(days[last]?.[s.key] ?? 0))
  if (Math.abs(endY[0] - endY[1]) < 14) {
    const mid = (endY[0] + endY[1]) / 2
    const up = endY[0] <= endY[1] ? 0 : 1
    endY[up] = mid - 7
    endY[1 - up] = mid + 7
  }

  function onMove(e) {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) / box.width) * width
    const i = Math.round(((px - PAD.left) / innerW) * (days.length - 1))
    setHover(Math.min(last, Math.max(0, i)))
  }

  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-4">
        <ul className="flex gap-4 text-xs text-neutral-700" aria-label="Legend">
          {SERIES.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setAsTable((v) => !v)}
          className="h-8 rounded-full border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-900"
        >
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>

      {asTable ? (
        <div className="mt-3 max-h-64 overflow-y-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-white text-xs text-neutral-500">
              <tr>
                <th className="py-2 font-medium">Day</th>
                <th className="py-2 text-right font-medium">Reported</th>
                <th className="py-2 text-right font-medium">Cleared</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-t border-neutral-100">
                  <td className="py-1.5 text-neutral-700">{dayLabel(d.day)}</td>
                  <td className="py-1.5 text-right text-neutral-900">{d.reported}</td>
                  <td className="py-1.5 text-right text-neutral-900">{d.cleared}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={boxRef} className="relative mt-2">
          <svg
            width={width}
            height={H}
            viewBox={`0 0 ${width} ${H}`}
            role="img"
            aria-label={`Reported and cleared per day. Last day: ${days[last]?.reported ?? 0} reported, ${days[last]?.cleared ?? 0} cleared.`}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
            className="block touch-none"
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="#e5e5e5" strokeWidth="1" />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize="12" fill="#737373">
                  {Math.round(t)}
                </text>
              </g>
            ))}
            {days.map((d, i) =>
              i % 7 === 0 || i === last ? (
                <text key={d.day} x={x(i)} y={H - 8} textAnchor="middle" fontSize="12" fill="#737373">
                  {dayLabel(d.day)}
                </text>
              ) : null,
            )}
            {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} stroke="#a3a3a3" strokeWidth="1" />}
            {SERIES.map((s, si) => (
              <g key={s.key}>
                <path d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                <circle cx={x(last)} cy={y(days[last]?.[s.key] ?? 0)} r="4" fill={s.color} stroke="#ffffff" strokeWidth="2" />
                <text x={x(last) + 10} y={endY[si]} dy="0.32em" fontSize="12" fill="#404040">
                  {s.label} {days[last]?.[s.key] ?? 0}
                </text>
                {hover != null && <circle cx={x(hover)} cy={y(days[hover][s.key])} r="4" fill={s.color} stroke="#ffffff" strokeWidth="2" />}
              </g>
            ))}
          </svg>
          {hover != null && (
            <div
              className="pointer-events-none absolute top-2 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-700 shadow-sm"
              style={{ left: Math.min(x(hover) + 12, width - 150) }}
            >
              <p className="font-medium text-neutral-900">{dayLabel(days[hover].day)}</p>
              {SERIES.map((s) => (
                <p key={s.key} className="mt-0.5 flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                  {s.label} {days[hover][s.key]}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
