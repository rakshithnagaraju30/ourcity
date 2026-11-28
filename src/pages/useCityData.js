import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// Loads a city row by slug plus one RPC result for it.
// Returns { city, data, status: 'loading' | 'ok' | 'not_found' | 'error' }.
export function useCityData(citySlug, rpcName) {
  const [result, setResult] = useState({ city: null, data: null, status: 'loading' })

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('cities').select('id, slug, name').eq('slug', citySlug).single(),
      supabase.rpc(rpcName, { p_city_slug: citySlug }),
    ]).then(([cityRes, dataRes]) => {
      if (cancelled) return
      if (cityRes.error || !cityRes.data) setResult({ city: null, data: null, status: 'not_found' })
      else if (dataRes.error) setResult({ city: cityRes.data, data: null, status: 'error' })
      else setResult({ city: cityRes.data, data: dataRes.data, status: 'ok' })
    })
    return () => {
      cancelled = true
    }
  }, [citySlug, rpcName])

  return result
}
