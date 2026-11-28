import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export function useMissedCollectionCounts(cityId) {
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (cityId == null) return
    let active = true
    supabase.rpc('ward_missed_counts', { p_city_id: cityId }).then(({ data, error }) => {
      if (!active) return
      setResult({
        cityId,
        error,
        counts: error ? null : new Map((data ?? []).map(({ code, missed_count }) => [code, Number(missed_count)])),
      })
    })
    return () => { active = false }
  }, [cityId])

  return result && result.cityId === cityId ? result : { counts: null, error: null }
}
