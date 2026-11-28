// Number and date formatting shared by the dashboard screens.

export function fmtPct(rate, digits = 1) {
  if (rate == null) return '—'
  return `${(Number(rate) * 100).toFixed(digits)}%`
}

export function fmtHours(h) {
  if (h == null) return '—'
  const n = Number(h)
  return n < 10 ? n.toFixed(1) : String(Math.round(n))
}

export function fmtDate(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function fmtDateTime(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
