// The only colours in the app. `color` is the sRGB value of the matching
// Tailwind v4 class, for MapLibre paint properties that cannot use classes.
export const STATUSES = [
  { value: 'open', label: 'Open', dotClass: 'bg-red-500', color: '#fb2c36' },
  { value: 'in_progress', label: 'Being cleared', dotClass: 'bg-amber-500', color: '#fe9a00' },
  { value: 'cleared', label: 'Cleared', dotClass: 'bg-emerald-600', color: '#009966' },
]

export function statusInfo(value) {
  return STATUSES.find((s) => s.value === value)
}

export const GARBAGE_SPOTS = { value: 'garbage', label: 'Unresolved', color: '#fb2c36', dotClass: 'bg-red-500', text: 'text-red-600' }
export const CLEANED_SPOTS = { value: 'cleared', label: 'Resolved', color: '#009966', dotClass: 'bg-emerald-600', text: 'text-emerald-600' }
export const MAP_SPOT_TYPES = [GARBAGE_SPOTS, CLEANED_SPOTS]

export function mapSpotType(status) {
  return status === 'cleared' ? CLEANED_SPOTS : GARBAGE_SPOTS
}
