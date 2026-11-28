import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { areaName } from '../lib/geocode'
import { cityForPoint } from '../lib/region'

// Area names resolved in this session, and lookups in flight, by report id.
// Together with the database cache this keeps it to one geocode per report:
// a remount, StrictMode or reopening the panel never asks again.
const resolvedAreas = new Map()
const pendingAreas = new Map()

// Resolves { name, cache }: `cache` says whether the name should be saved.
async function resolveArea(report) {
  const result = await areaName(report.lat, report.lng)
  if (result.ok && result.name) return { name: result.name, cache: true }
  // Never an empty line, never a full address: ward, else city.
  const fallback = report.ward_name || report.city_name || 'Delhi'
  // The provider answered but had no locality: save the fallback so it is
  // never asked again. If the call itself failed, show it but don't save,
  // so a later open can still get the real name.
  return { name: fallback, cache: result.ok }
}

function areaFor(report) {
  if (!pendingAreas.has(report.id)) {
    const promise = resolveArea(report).then(async ({ name, cache }) => {
      resolvedAreas.set(report.id, name)
      if (cache) await supabase.rpc('set_report_area', { p_id: report.id, p_area: name })
      return name
    })
    pendingAreas.set(report.id, promise)
  }
  return pendingAreas.get(report.id)
}

// status: 'loading' | 'ok' | 'not_found' | 'error'
export function useReportDetail(reportId, cities) {
  const [state, setState] = useState({ id: null, status: 'loading', report: null, area: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!reportId || cities.length === 0) return
    let cancelled = false
    // One query per panel open.
    supabase.rpc('get_report_detail', { p_id: reportId }).then(({ data, error }) => {
      if (cancelled) return
      if (error) {
        // An id that is not even a valid uuid is simply not available.
        setState({ id: reportId, status: error.code === '22P02' ? 'not_found' : 'error', report: null, area: null })
        return
      }
      const report = Array.isArray(data) ? data[0] : data
      // Only reports in a city the app covers.
      if (!report || !cityForPoint(report, cities)) {
        setState({ id: reportId, status: 'not_found', report: null, area: null })
        return
      }
      const area = report.area_name || resolvedAreas.get(report.id) || null
      setState({ id: reportId, status: 'ok', report, area })
      if (!area) {
        areaFor(report).then((name) => {
          if (!cancelled) setState((prev) => (prev.id === reportId ? { ...prev, area: name } : prev))
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [reportId, attempt, cities])

  const retry = useCallback(() => {
    setState((prev) => ({ ...prev, status: 'loading' }))
    setAttempt((n) => n + 1)
  }, [])

  // Local change without a refetch (the "I saw this too" count).
  const patchReport = useCallback((patch) => {
    setState((prev) => (prev.report ? { ...prev, report: { ...prev.report, ...patch(prev.report) } } : prev))
  }, [])

  // Until the response for THIS id arrives, it is loading.
  const current = state.id === reportId ? state : { id: reportId, status: 'loading', report: null, area: null }
  return { ...current, retry, patchReport }
}
