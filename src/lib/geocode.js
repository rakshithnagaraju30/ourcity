// ALL reverse geocoding goes through this file: swap the provider here only.
//
// Current provider: OpenStreetMap Nominatim (no key). Its usage policy:
//   - at most 1 request per second -> every call goes through one queue below
//   - identify the app -> browsers do not allow setting User-Agent, so
//     Nominatim identifies us by the Referer header the browser sends
//   - no bulk lookups -> we only look up on demand, and cache area names in
//     the database so each report costs one lookup in its entire life
// For production traffic, move to a paid provider or a self-hosted instance.
//
// Neither export ever throws.

const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse'
const MIN_GAP_MS = 1100 // a little over 1 second between requests
const TIMEOUT_MS = 5000

let queue = Promise.resolve()
let lastRequestAt = 0

// Runs requests one at a time, spaced at least MIN_GAP_MS apart.
function throttled(task) {
  const run = queue.then(async () => {
    const wait = lastRequestAt + MIN_GAP_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastRequestAt = Date.now()
    return task()
  })
  queue = run.catch(() => {})
  return run
}

// Resolves the parsed JSON, or null on any failure.
function reverse(lat, lng, zoom) {
  return throttled(async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const params = new URLSearchParams({
        format: 'jsonv2',
        lat: String(lat),
        lon: String(lng),
        zoom: String(zoom),
        addressdetails: '1',
        'accept-language': 'en',
      })
      const res = await fetch(`${ENDPOINT}?${params}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
      return res.ok ? await res.json() : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  })
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '')

// The locality a point is in ("Nagarbhavi"), never a street address.
// Preference: suburb -> neighbourhood -> locality -> city name.
// Resolves { ok: true, name } (name may be null if none of those exist)
// or { ok: false } when the lookup itself failed.
export async function areaName(lat, lng) {
  // zoom 14 = suburb level, so the street is not even requested.
  const json = await reverse(lat, lng, 14)
  if (!json) return { ok: false }
  const a = json.address ?? {}
  const name =
    [a.suburb, a.neighbourhood, a.quarter, a.locality, a.city_district, a.city, a.town, a.village]
      .map(clean)
      .find((v) => v && v.length <= 80) ?? null
  return { ok: true, name }
}

// Up to 3 short nearby names (shop, building, road…) offered as landmark
// suggestions in the report wizard. Resolves [] on any failure.
export async function nearbyPlaces(lat, lng, { max = 3, maxLength = 120 } = {}) {
  const json = await reverse(lat, lng, 18)
  if (!json) return []
  const a = json.address ?? {}
  const seen = new Set()
  const out = []
  for (const c of [json.name, a.amenity, a.shop, a.building, a.road, a.neighbourhood, a.quarter, a.suburb]) {
    const text = clean(c)
    if (!text || text.length > maxLength || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    out.push(text)
    if (out.length === max) break
  }
  return out
}
