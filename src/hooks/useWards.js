import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { CLEANUP_REVIEW_UPDATE } from '../lib/cleanupReview'

// Ward boundaries + counts, kept apart on purpose:
//   boundaries — static /boundaries/<slug>.json, generated once, cached by the
//                browser; loaded once per city per session (cache below).
//   counts     — the tiny ward_report_counts RPC, refetched when reports change.
// Merged here, once, so hovering a ward later reads only from memory.

const boundaryCache = new Map() // slug -> Promise<{ wards, outline } | null>

function loadBoundaries(slug) {
  if (!boundaryCache.has(slug)) {
    const base = `${import.meta.env.BASE_URL}boundaries/${encodeURIComponent(slug)}`
    const get = (url) => fetch(url).then((res) => (res.ok ? res.json() : null))
    const promise = Promise.all([get(`${base}.json`), get(`${base}-outline.json`)])
      .then(([wards, outline]) => (wards ? { wards, outline } : null))
      .catch(() => null)
    // A city without imported boundaries (or a failed load) just shows no wards.
    promise.then((result) => {
      if (!result) boundaryCache.delete(slug)
    })
    boundaryCache.set(slug, promise)
  }
  return boundaryCache.get(slug)
}

// [west, south, east, north] of a Polygon / MultiPolygon, for the area chip.
function bboxOf(geometry) {
  let w = Infinity
  let s = Infinity
  let e = -Infinity
  let n = -Infinity
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  for (const polygon of polygons) {
    for (const [x, y] of polygon[0]) {
      if (x < w) w = x
      if (x > e) e = x
      if (y < s) s = y
      if (y > n) n = y
    }
  }
  return [w, s, e, n]
}

function merge(wards, counts) {
  // By code: it is the same in every database, while ids can differ between
  // local and cloud.
  const byCode = new Map((counts ?? []).map((c) => [c.code, c]))
  return {
    type: 'FeatureCollection',
    features: wards.features.map((f) => {
      const c = byCode.get(f.properties.code)
      return {
        ...f,
        properties: {
          ...f.properties,
          id: f.id, // for promoteId: 'id' — feature-state needs it
          open_count: counts ? c?.open_count ?? 0 : null,
          total_count: counts ? c?.total_count ?? 0 : null,
        },
        bbox: bboxOf(f.geometry),
      }
    }),
  }
}

export function useWards(city) {
  const [result, setResult] = useState({ cityId: null, wards: null, outline: null })
  const [version, setVersion] = useState(0)
  const cityId = city?.id ?? null
  const slug = city?.slug ?? null

  useEffect(() => {
    if (!cityId || !slug) return
    let cancelled = false
    // In parallel: the (cached) static file and the fresh counts.
    Promise.all([loadBoundaries(slug), supabase.rpc('ward_report_counts', { p_city_id: cityId })]).then(
      ([boundaries, { data, error }]) => {
        if (cancelled || !boundaries) return
        setResult({
          cityId,
          wards: merge(boundaries.wards, error ? null : (data ?? [])),
          outline: boundaries.outline,
        })
      },
    )
    return () => {
      cancelled = true
    }
  }, [cityId, slug, version])

  // Call after reports change: only the counts are fetched again.
  const refreshCounts = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    const refresh = () => { if (!document.hidden) refreshCounts() }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener(CLEANUP_REVIEW_UPDATE, refresh)
    const interval = setInterval(refresh, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener(CLEANUP_REVIEW_UPDATE, refresh)
      clearInterval(interval)
    }
  }, [refreshCounts])

  const current = result.cityId === cityId ? result : { wards: null, outline: null }
  return { wards: current.wards, outline: current.outline, refreshCounts }
}

// Count reports of the selected map type in wards overlapping the view.
// Uses each ward's bounding box, so wards just touching the edge count too.
export function wardCountInView(wards, [w, s, e, n], spotFilter) {
  if (!wards) return null
  let total = 0
  for (const f of wards.features) {
    const [fw, fs, fe, fn] = f.bbox
    if (fe >= w && fw <= e && fn >= s && fs <= n) {
      const { open_count, total_count } = f.properties
      if (open_count == null || total_count == null) return null
      if (spotFilter === 'garbage') total += open_count
      else if (spotFilter === 'cleared') total += total_count - open_count
      else total += total_count
    }
  }
  return total
}
