import { containsPoint } from './wardGeometry.js'

// DEMO MODE ONLY (npm run demo). An in-memory stand-in for the Supabase client
// so the app can be viewed without Docker, Supabase or any keys.
// Implements only the calls the app makes. Delete this file and the demo
// branch in supabase.js to remove it.

const DAILY_LIMIT = 5

function photo(label, shade) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="100%" height="100%" fill="${shade}"/><text x="50%" y="50%" font-family="sans-serif" font-size="28" fill="#525252" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString()

const cities = [
  { id: 1, slug: 'bengaluru', name: 'Bengaluru', center_lat: 12.9716, center_lng: 77.5946, default_zoom: 11.5 },
  { id: 2, slug: 'delhi', name: 'Delhi', center_lat: 28.6139, center_lng: 77.209, default_zoom: 10.5, min_lat: 28.404, min_lng: 76.839, max_lat: 28.883, max_lng: 77.347, is_active: true },
  { id: 3, slug: 'mumbai', name: 'Mumbai', center_lat: 19.076, center_lng: 72.8777, default_zoom: 11, min_lat: 18.893, min_lng: 72.776, max_lat: 19.27, max_lng: 72.981, is_active: true },
  { id: 8, slug: 'kattigenahalli', name: 'Kogilu (Bengaluru test ward)', center_lat: 13.11777, center_lng: 77.62612, default_zoom: 14, min_lat: 13.0818891664889, min_lng: 77.6075251209173, max_lat: 13.1316007975629, max_lng: 77.6503198602693, is_active: true },
  { id: 4, slug: 'chennai', name: 'Chennai', center_lat: 13.0827, center_lng: 80.2707, default_zoom: 11 },
  { id: 5, slug: 'hyderabad', name: 'Hyderabad', center_lat: 17.385, center_lng: 78.4867, default_zoom: 11 },
  { id: 6, slug: 'kolkata', name: 'Kolkata', center_lat: 22.5726, center_lng: 88.3639, default_zoom: 11 },
  { id: 7, slug: 'pune', name: 'Pune', center_lat: 18.5204, center_lng: 73.8567, default_zoom: 11 },
]

// Small deterministic PRNG so the Delhi sample spread is the same every load.
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

const reports = [
  [12.975, 77.59, 'open', 'Garbage pile near bus stop', 3],
  [12.968, 77.601, 'in_progress', 'Overflowing bin on footpath', 26],
  [12.979, 77.599, 'cleared', 'Roadside dumping, now cleared', 120],
  [12.9352, 77.6245, 'open', 'Debris left after road work', 8],
  [12.9784, 77.6408, 'open', 'Burning waste behind the market', 1],
  [13.0035, 77.5647, 'in_progress', 'Overflowing bins outside the school', 50],
  [12.9166, 77.6101, 'cleared', 'Dead animal removed', 200],
  [13.0285, 77.6197, 'open', 'Large pile on empty plot', 30],
]
  .concat(
    (() => {
      const rand = seeded(42)
      const statuses = ['open', 'open', 'in_progress', 'cleared']
      return Array.from({ length: 300 }, () => [
        28.6139 + (rand() - 0.5) * 0.3,
        77.209 + (rand() - 0.5) * 0.36,
        statuses[Math.floor(rand() * statuses.length)],
        'Sample report',
        rand() * 720, 2,
      ])
    })(),
  )
  .map(([lat, lng, status, description, h, cityId = 1], i) => ({
  id: `demo-${i}`,
  lat,
  lng,
  status,
  city_id: cityId,
  severity: 1 + i % 4,
  description,
  category: 'garbage_pile',
  photo_url: photo('Sample photo', '#e5e5e5'),
  created_at: hoursAgo(h),
  moderation_status: 'approved',
}))

const submittedIds = new Set()
const demoAreas = new Map()
const demoSeen = new Map()
const demoSeenKeys = new Set()
const demoMissed = new Map()
const uploads = new Map()
let todaysSubmissions = 0
let lastSubmittedLocation = null

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function distanceKm(a, b) {
  const dLat = (a.lat - b.lat) * 111
  const dLng = (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(dLat, dLng)
}

// Chainable, awaitable query like supabase-js's builders.
class Query {
  constructor(run) {
    this.run = run
    this.filters = {}
  }
  select() {
    return this
  }
  eq(column, value) {
    this.filters[column] = value
    return this
  }
  single() {
    return this
  }
  order() {
    return this
  }
  abortSignal() {
    return this
  }
  then(onFulfilled, onRejected) {
    return Promise.resolve()
      .then(() => this.run(this))
      .then(onFulfilled, onRejected)
  }
}

const ok = (data) => ({ data, error: null })

// Demo has no PostGIS connection. Use the city's exported ward polygons.
const wardFiles = new Map()
function demoWards(city) {
  if (!wardFiles.has(city.id)) {
    wardFiles.set(city.id, fetch(`/boundaries/${city.slug}.json`).then(async (response) => {
      if (!response.ok) throw new Error('Boundary unavailable')
      return (await response.json()).features
    }).catch((error) => { wardFiles.delete(city.id); throw error }))
  }
  return wardFiles.get(city.id)
}

async function demoLocation(cityId, point) {
  const city = cities.find((c) => c.id === cityId && c.is_active)
  if (!city) return { status: 'city_inactive' }
  if (!Number.isFinite(point.lat) || Math.abs(point.lat) > 90 ||
      !Number.isFinite(point.lng) || Math.abs(point.lng) > 180) return { status: 'invalid_coordinates' }
  const wards = await demoWards(city)
  if (!wards.length) return { status: 'boundary_missing' }
  const ward = wards.find((f) => containsPoint(f.geometry, point))
  return { status: ward ? 'inside' : 'outside', ward }
}

// Legacy seed points were scattered across a rectangle. Check once before
// exposing them to map, detail or analytics reads.
let checkedSamples
function checkSamples() {
  if (!checkedSamples) checkedSamples = Promise.all(reports.map(async (r) =>
    (await demoLocation(r.city_id, r)).status === 'inside' ? null : r.id
  )).then((ids) => {
    const invalid = new Set(ids.filter(Boolean))
    for (let i = reports.length - 1; i >= 0; i--) if (invalid.has(reports[i].id)) reports.splice(i, 1)
  }).catch((err) => { checkedSamples = null; throw err })
  return checkedSamples
}

function fromTable(table) {
  if (table === 'cities') {
    return new Query(async (q) => {
      await wait(150)
      if (!q.filters.slug) {
        const list = q.filters.is_active ? cities.filter((c) => c.is_active) : cities
        return ok([...list].sort((a, b) => a.name.localeCompare(b.name)))
      }
      const city = cities.find((c) => c.slug === q.filters.slug)
      return city ? ok(city) : { data: null, error: { message: 'City not found' } }
    })
  }
  if (table === 'reports') {
    return {
      insert(row) {
        return new Query(async () => {
          await wait(400)
          const { status } = await demoLocation(row.city_id, row)
          if (status !== 'inside') return { data: null, error: { code: 'PT422', message: status } }
          if (todaysSubmissions >= DAILY_LIMIT) {
            return { data: null, error: { code: 'PT429', message: 'daily_report_limit_reached' } }
          }
          todaysSubmissions += 1
          lastSubmittedLocation = { lat: row.lat, lng: row.lng }
          submittedIds.add(row.id)
          reports.push({ ...row, status: 'open', moderation_status: 'approved', created_at: hoursAgo(0) })
          return ok(null)
        })
      },
    }
  }
  if (table === 'report_seen') {
    return {
      insert(row) {
        return new Query(async () => {
          await wait(200)
          const key = row.report_id + ':' + row.fingerprint
          if (demoSeenKeys.has(key)) return { data: null, error: { code: '23505', message: 'duplicate key' } }
          demoSeenKeys.add(key)
          demoSeen.set(row.report_id, (demoSeen.get(row.report_id) ?? 0) + 1)
          return ok(null)
        })
      },
    }
  }
  throw new Error(`demo client: table ${table} not implemented`)
}

// Assign the sample points to the same ward polygons displayed on the map.
async function demoWardCounts(cityId) {
  const city = cities.find((c) => c.id === cityId)
  const points = reports.filter((r) => r.city_id === cityId)
  if (!city || !points.length) return ok([])
  try {
    const features = await demoWards(city)
    const unassigned = new Set(points)
    return ok(features.map(({ properties, geometry }) => {
      let total = 0
      let open = 0
      for (const p of unassigned) {
        if (containsPoint(geometry, p)) {
          unassigned.delete(p)
          total++
          if (p.status !== 'cleared') open++
        }
      }
      return { code: properties.code, total_count: total, open_count: open }
    }))
  } catch (error) {
    return { data: null, error }
  }
}

function rpc(fn, args) {
  return new Query(async () => {
    await wait(200)
    if (fn === 'city_location_status') return ok((await demoLocation(args.p_city_id, { lat: args.p_lat, lng: args.p_lng })).status)
    if (['reports_in_view', 'public_dashboard_summary', 'get_report_detail', 'ward_report_counts'].includes(fn)) await checkSamples()
    if (fn === 'daily_report_limit') return ok(DAILY_LIMIT)
    if (fn === 'ward_report_counts') return demoWardCounts(args.p_city_id)
    if (fn === 'public_dashboard_summary') {
      const cutoff = Date.now() - 30 * 86400000
      return ok(cities.filter((c) => c.is_active).map((city) => {
        const rows = reports.filter((r) => r.city_id === city.id)
        return { city_id: city.id, city_name: city.name, open_reports: rows.filter((r) => r.status !== 'cleared').length,
          cleared_reports: rows.filter((r) => r.status === 'cleared').length, reported_last_30_days: rows.filter((r) => Date.parse(r.created_at) >= cutoff).length }
      }))
    }
    if (fn === 'reports_in_view') {
      return ok(
        reports.filter(
          (r) => r.lat >= args.min_lat && r.lat <= args.max_lat && r.lng >= args.min_lng && r.lng <= args.max_lng,
        ),
      )
    }
    if (fn === 'report_area') {
      // Clearly fictional sample data, only for submissions near the centre.
      const last = lastSubmittedLocation
      if (!last || !cities.some((c) => distanceKm(last, { lat: c.center_lat, lng: c.center_lng }) <= 5)) return ok([])
      return ok([
        { jurisdiction_level: 'ward', jurisdiction_name: 'Sample Ward 110', official_role: 'councillor', official_name: 'Demo Councillor', official_party: 'Sample Party' },
        { jurisdiction_level: 'assembly', jurisdiction_name: 'Sample Assembly', official_role: 'mla', official_name: 'Demo MLA', official_party: 'Sample Party' },
        { jurisdiction_level: 'parliament', jurisdiction_name: 'Sample Lok Sabha', official_role: 'mp', official_name: 'Demo MP', official_party: 'Other Party' },
      ])
    }
    if (fn === 'get_report_detail') {
      const r = reports.find((x) => x.id === args.p_id)
      if (!r) return ok([])
      return ok([{ id: r.id, photo_url: r.photo_url, lat: r.lat, lng: r.lng, area_name: demoAreas.get(r.id) ?? null, landmark: r.landmark ?? (r.description === 'Sample report' ? null : r.description), category: r.category, severity: r.severity, status: r.status, seen_count: 1 + (demoSeen.get(r.id) ?? 0), created_at: r.created_at, ward_name: null, city_name: cities.find((c) => c.id === r.city_id)?.name }])
    }
    if (fn === 'set_report_area') {
      if (!demoAreas.has(args.p_id)) demoAreas.set(args.p_id, args.p_area)
      return ok(null)
    }
    // Spot lifecycle: no spots in demo mode, so no cause screen or verification.
    if (fn === 'spot_at') return ok([])
    if (fn === 'chronic_spots') return ok([])
    if (fn === 'city_impact') return ok({ recurrence_sample: 0, fixed_permanently: 0, predictive_catches: 0 })
    if (fn === 'spot_verification') return ok(null)
    if (fn === 'report_missed_collection') {
      const point = { lat: args.p_lat, lng: args.p_lng }
      const { ward, status: coverage } = await demoLocation(args.p_city_id, point)
      if (!ward) return { data: null, error: { code: 'PT422', message: coverage } }
      const key = [args.p_city_id, ward.properties.code, args.p_fingerprint, args.p_for_date].join(':')
      const status = demoMissed.has(key) ? 'already_reported' : 'recorded'
      demoMissed.set(key, { cityId: args.p_city_id, code: ward.properties.code, day: args.p_for_date })
      return ok({ status, ward_name: ward.properties.name, for_date: args.p_for_date })
    }
    if (fn === 'ward_missed_counts') {
      const since = new Date(Date.now() + 5.5 * 3600000 - 29 * 86400000).toISOString().slice(0, 10)
      const counts = new Map()
      for (const m of demoMissed.values()) {
        if (m.cityId === args.p_city_id && m.day >= since) counts.set(m.code, (counts.get(m.code) ?? 0) + 1)
      }
      return ok(Array.from(counts, ([code, missed_count]) => ({ code, missed_count })))
    }
    if (['route_sheet', 'complete_route_item', 'skip_route_item', 'vote_clean'].includes(fn)) {
      return { data: null, error: { code: 'demo', message: 'Not available in demo mode. Run with the database.' } }
    }
    throw new Error(`demo client: rpc ${fn} not implemented`)
  })
}


const storage = {
  from() {
    return {
      async upload(path, blob) {
        await wait(600)
        uploads.set(path, URL.createObjectURL(blob))
        return { data: { path }, error: null }
      },
      getPublicUrl(path) {
        return { data: { publicUrl: uploads.get(path) } }
      },
    }
  },
}

export const demoSupabase = { from: fromTable, rpc, storage }
