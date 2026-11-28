import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// Reads the per-device daily cap from Postgres. The cap is enforced there;
// the client only uses this number in messages.
export function useDailyLimit() {
  const [limit, setLimit] = useState(null)

  useEffect(() => {
    let cancelled = false
    supabase.rpc('daily_report_limit').then(({ data, error }) => {
      if (!cancelled && !error) setLimit(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return limit
}
