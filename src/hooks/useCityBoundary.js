import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export async function checkCityBoundary(cityId, point) {
  try {
    const { data, error } = await supabase.rpc('city_location_status', {
      p_city_id: cityId, p_lat: point.lat, p_lng: point.lng,
    })
    return error ? 'unavailable' : data
  } catch {
    return 'unavailable'
  }
}

export function boundaryMessage(status, city) {
  if (status === 'checking') return 'Checking city boundary...'
  if (status === 'outside') return `This location is outside the boundary of ${city.name}. Please select a location within the city or change your selected city.`
  if (status === 'invalid_coordinates') return 'Invalid coordinates. Please place the pin again.'
  if (status === 'city_inactive' || status === 'city_missing') return 'Reporting is unavailable for this city.'
  if (status === 'boundary_missing') return `The boundary for ${city.name} is unavailable. Reporting is paused for this city.`
  if (status !== 'inside' && status !== 'idle') return 'Could not verify the city boundary. Please try again.'
  return ''
}

export function useCityBoundary(cityId, point) {
  const lat = point?.lat
  const lng = point?.lng
  const [attempt, retry] = useState(0)
  const key = JSON.stringify([cityId, lat, lng, attempt])
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (lat == null || lng == null) return
    let current = true
    checkCityBoundary(cityId, { lat, lng }).then((status) => {
      if (current) setResult({ key, status })
    })
    return () => { current = false }
  }, [cityId, key, lat, lng])
  const status = lat == null || lng == null ? 'idle' : result?.key === key ? result.status : 'checking'
  return { status, retry: () => retry((n) => n + 1) }
}
