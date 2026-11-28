import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { isInCityWards } from '../lib/wardGeometry'
import { CLEANUP_REVIEW_UPDATE } from '../lib/cleanupReview'

const DEBOUNCE_MS = 300
export const VIEW_LIMIT = 1000 // must match the limit in reports_in_view()

// Fetches approved reports inside the map's current bounds.
// Refetches on 'moveend' only (never 'move'), debounced.
export function useReports(map, cityId, wards) {
  const [fetched, setFetched] = useState([])
  // Reports submitted in this session. They are pending, so reports_in_view
  // never returns them; keeping them here stops them vanishing on the next pan.
  const [local, setLocal] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!map || !cityId) return
    let timer = null
    let controller = null

    async function fetchInView() {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      const bounds = map.getBounds()

      setLoading(true)
      const { data, error } = await supabase
        .rpc('reports_in_view', {
          min_lat: bounds.getSouth(),
          min_lng: bounds.getWest(),
          max_lat: bounds.getNorth(),
          max_lng: bounds.getEast(),
        })
        .select('id, city_id, lat, lng, photo_url, description, status, severity, created_at, spot_id')
        .eq('city_id', cityId)
        .abortSignal(signal)

      if (signal.aborted) return
      if (error) {
        setError(error)
      } else {
        setError(null)
        setFetched(data)
      }
      setLoading(false)
    }

    function scheduleFetch(delay) {
      clearTimeout(timer)
      timer = setTimeout(fetchInView, delay)
    }

    const refresh = () => {
      if (!document.hidden) scheduleFetch(DEBOUNCE_MS)
    }
    scheduleFetch(0)
    map.on('moveend', refresh)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener(CLEANUP_REVIEW_UPDATE, refresh)
    const interval = setInterval(refresh, 60_000)

    return () => {
      map.off('moveend', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener(CLEANUP_REVIEW_UPDATE, refresh)
      clearInterval(interval)
      clearTimeout(timer)
      controller?.abort()
    }
  }, [map, cityId])

  const reports = useMemo(() => {
    const ids = new Set(fetched.map((r) => r.id))
    return [...fetched, ...local.filter((r) => !ids.has(r.id))].filter((r) =>
      r.city_id === cityId && isInCityWards(wards, r))
  }, [fetched, local, cityId, wards])

  // Adds a just-submitted report to the map without refetching.
  const addReport = useCallback((report) => setLocal((prev) => [...prev, report]), [])

  return { reports, fetchedCount: fetched.length, loading, error, addReport }
}
