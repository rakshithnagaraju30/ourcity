import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { DEFAULT_CITY_SLUG, isPublicCitySlug } from '../lib/region'

const EMPTY_CITIES = []
const STORAGE_KEY = 'our-city.city'

function readSaved() {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function save(slug) {
  try {
    localStorage.setItem(STORAGE_KEY, slug)
  } catch {
    // storage blocked: the choice just won't survive a reload
  }
}

// The cities the app offers (cities.is_active) and the one being viewed:
// the saved choice, else DEFAULT_CITY_SLUG, else the first.
export function useCities() {
  const [cityRows, setCities] = useState(null)
  const cities = cityRows ?? EMPTY_CITIES
  const [error, setError] = useState(null)
  const [slug, setSlug] = useState(() => new URLSearchParams(window.location.search).get('city') || readSaved())

  useEffect(() => {
    let cancelled = false
    supabase
      .from('cities')
      .select('id, slug, name, center_lat, center_lng, default_zoom, min_lat, min_lng, max_lat, max_lng')
      .eq('is_active', true)
      .order('name')
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setError(error)
        else setCities((data ?? []).filter((row) => isPublicCitySlug(row.slug)))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const choose = useCallback((next) => {
    setSlug(next)
    save(next)
    if (['/', '/leaderboard', '/leaderboard/', '/missed-collection-analytics', '/missed-collection-analytics/'].includes(window.location.pathname)) {
      const url = new URL(window.location.href)
      url.searchParams.set('city', next)
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])

  const city =
    cities.find((c) => c.slug === slug) ?? cities.find((c) => c.slug === DEFAULT_CITY_SLUG) ?? cities[0] ?? null

  return { cities, city, choose, error, loading: cityRows === null && !error }
}
