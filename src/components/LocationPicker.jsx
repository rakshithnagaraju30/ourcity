import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { STYLE_URL, addCartoKey } from '../lib/basemap'
import { INDIA_BOUNDS } from '../lib/region'

// Mini map with a draggable pin. Tapping the map also moves the pin, which is
// how people place it when location access is off.
// `follow` = true means `value` came from GPS and the map should jump to it.
export default function LocationPicker({ city, value, follow, onChange, className = 'mt-3 h-32 overflow-hidden rounded-lg' }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const initialRef = useRef({ city, value })

  useEffect(() => {
    onChangeRef.current = onChange
  })

  useEffect(() => {
    const { city, value } = initialRef.current
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      transformRequest: addCartoKey,
      center: value ? [value.lng, value.lat] : [city.center_lng, city.center_lat],
      zoom: value ? 16 : (city.default_zoom ?? 11),
      maxBounds: INDIA_BOUNDS, // the pin can be set in any city; the report step checks which
      // Compact on the mini map: still present (CARTO terms), but it would
      // otherwise cover most of a 128px-tall map.
      attributionControl: { compact: true },
    })
    map.on('click', (e) => onChangeRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng }))
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !value) return
    if (!markerRef.current) {
      // Neutral pin: colour is reserved for report status.
      const marker = new maplibregl.Marker({ draggable: true, color: '#171717' })
        .setLngLat([value.lng, value.lat])
        .addTo(map)
      marker.on('dragend', () => {
        const p = marker.getLngLat()
        onChangeRef.current({ lat: p.lat, lng: p.lng })
      })
      markerRef.current = marker
    } else {
      markerRef.current.setLngLat([value.lng, value.lat])
    }
    if (follow) map.jumpTo({ center: [value.lng, value.lat], zoom: Math.max(map.getZoom(), 16) })
  }, [value, follow])

  return <div ref={containerRef} className={className} />
}
