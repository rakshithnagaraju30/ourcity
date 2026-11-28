export const SEVERITY = {
  1: { label: 'Minor', description: 'A few bags in one spot', color: '#f59e0b', text: 'text-amber-800', pill: 'bg-amber-50 text-amber-800' },
  2: { label: 'Moderate', description: 'A growing pile that is spreading', color: '#f97316', text: 'text-orange-800', pill: 'bg-orange-50 text-orange-800' },
  3: { label: 'Severe', description: 'A large dump blocking a road or drain', color: '#ef4444', text: 'text-red-700', pill: 'bg-red-50 text-red-700' },
  4: { label: 'Critical', description: 'Waste posing an immediate danger to people', color: '#7f1d1d', text: 'text-red-900', pill: 'bg-red-100 text-red-900' },
}

export const UNRATED = { label: 'Unrated', color: '#c05d32' }

export function daysSince(iso) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))
}
