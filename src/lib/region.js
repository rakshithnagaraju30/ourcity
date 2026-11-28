// City areas and map limits. Nothing here is specific to one city: every
// active city's extent comes from its imported ward boundaries.

// Kogilu uses its original import slug. Keep its records available for field testing.
const hiddenPublicCitySlugs = new Set(['kattigenahalli'])

export function isPublicCitySlug(slug) {
  return !hiddenPublicCitySlugs.has(slug)
}

export const DEFAULT_CITY_SLUG = 'delhi'
export const MAP_MIN_ZOOM = 8

// Same margin the database uses when it checks a new report (degrees, ~2 km).
const REPORT_MARGIN = 0.02
// How far past the city you can pan / zoom out (degrees).
const VIEW_MARGIN_LNG = 1.0
const VIEW_MARGIN_LAT = 0.7

// For the small pin map in the report wizard: anywhere in India.
export const INDIA_BOUNDS = [
  [67.5, 6.0],
  [98.0, 37.6],
]

// The city's ward extent as [[w, s], [e, n]], or null if not imported yet.
export function cityExtent(city) {
  if (!city || city.min_lat == null) return null
  return [
    [city.min_lng, city.min_lat],
    [city.max_lng, city.max_lat],
  ]
}

// The box the map can't be panned past while showing this city. Much wider
// than the city: MapLibre never shows anything outside it, so a tight box
// would stop you zooming out far enough to see the whole city.
export function cityMapBounds(city) {
  const extent = cityExtent(city)
  if (extent) {
    const [[w, s], [e, n]] = extent
    return [
      [w - VIEW_MARGIN_LNG, s - VIEW_MARGIN_LAT],
      [e + VIEW_MARGIN_LNG, n + VIEW_MARGIN_LAT],
    ]
  }
  if (!city) return INDIA_BOUNDS
  return [
    [city.center_lng - 1.2, city.center_lat - 0.9],
    [city.center_lng + 1.2, city.center_lat + 0.9],
  ]
}

// Space kept clear of the floating controls when the map frames the whole
// city (top bar + filter pills above, legend / chip / button below).
export function cityFitPadding() {
  const phone = window.innerWidth < 768
  return phone ? { top: 130, bottom: 170, left: 16, right: 16 } : { top: 120, bottom: 90, left: 40, right: 40 }
}

// Inside the area this city accepts reports from (its ward extent).
export function isInCity(point, city) {
  const extent = cityExtent(city)
  if (!point || !extent) return false
  const [[w, s], [e, n]] = extent
  return (
    point.lng >= w - REPORT_MARGIN &&
    point.lng <= e + REPORT_MARGIN &&
    point.lat >= s - REPORT_MARGIN &&
    point.lat <= n + REPORT_MARGIN
  )
}

// The active city a point is in, or null.
export function cityForPoint(point, cities) {
  return cities.find((c) => isInCity(point, c)) ?? null
}

// "Delhi and Mumbai", "Delhi, Mumbai and Pune"
export function cityNames(cities) {
  const names = cities.map((c) => c.name)
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export function distanceKm(a, b) {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}
