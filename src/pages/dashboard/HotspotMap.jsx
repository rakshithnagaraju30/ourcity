import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { STYLE_URL, addCartoKey } from '../../lib/basemap'
import { cityExtent } from '../../lib/region'
import { RECURRENCE_STEPS } from './definitions'

// Hex cells shaded by how often they came back after being marked clean.
// Black spots get a dark outline; the selected cell a thicker one.
const SRC = 'cells'
const FILL = 'cell-fill'
const BLACK = 'cell-black'
const SELECTED = 'cell-selected'

const fillColor = ['step', ['get', 'recurrences'], RECURRENCE_STEPS[0].color, ...RECURRENCE_STEPS.slice(1).flatMap((s) => [s.min, s.color])]

function toGeoJSON(cells) {
  return {
    type: 'FeatureCollection',
    features: cells.map((c) => ({
      type: 'Feature',
      id: c.cell_id,
      geometry: c.shape,
      properties: { cell_id: c.cell_id, recurrences: c.recurrences, black: c.is_black_spot },
    })),
  }
}

export default function HotspotMap({ city, cells, selected, onSelect }) {
  const boxRef = useRef(null)
  const [map, setMap] = useState(null)
  const onSelectRef = useRef(onSelect)
  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    const extent = cityExtent(city)
    const m = new maplibregl.Map({
      container: boxRef.current,
      style: STYLE_URL,
      transformRequest: addCartoKey,
      ...(extent ? { bounds: extent, fitBoundsOptions: { padding: 24 } } : { center: [city.center_lng, city.center_lat], zoom: 11 }),
      attributionControl: { compact: true },
    })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left')
    m.on('load', () => {
      m.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'cell_id' })
      m.addLayer({ id: FILL, type: 'fill', source: SRC, paint: { 'fill-color': fillColor, 'fill-opacity': 0.8 } })
      m.addLayer({ id: BLACK, type: 'line', source: SRC, filter: ['==', ['get', 'black'], true], paint: { 'line-color': '#171717', 'line-width': 1.5 } })
      m.addLayer({
        id: SELECTED,
        type: 'line',
        source: SRC,
        paint: { 'line-color': '#171717', 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 0] },
      })
      m.on('click', FILL, (e) => {
        const id = e.features?.[0]?.properties?.cell_id
        if (id) onSelectRef.current(id)
      })
      m.on('mouseenter', FILL, () => (m.getCanvas().style.cursor = 'pointer'))
      m.on('mouseleave', FILL, () => (m.getCanvas().style.cursor = ''))
      setMap(m)
    })
    return () => m.remove()
  }, [city])

  useEffect(() => {
    map?.getSource(SRC)?.setData(toGeoJSON(cells))
  }, [map, cells])

  const prevSelected = useRef(null)
  useEffect(() => {
    if (!map) return
    if (prevSelected.current) map.setFeatureState({ source: SRC, id: prevSelected.current }, { selected: false })
    prevSelected.current = selected?.cell_id ?? null
    if (!selected) return
    map.setFeatureState({ source: SRC, id: selected.cell_id }, { selected: true })
    map.flyTo({ center: [selected.center_lng, selected.center_lat], zoom: Math.max(map.getZoom(), 16), duration: 800 })
  }, [map, selected])

  return (
    <div className="relative h-full w-full">
      <div ref={boxRef} className="absolute inset-0" />
      <div className="absolute right-3 bottom-8 rounded-xl border border-neutral-200 bg-white p-3 text-xs text-neutral-700 shadow-sm">
        <p className="font-medium text-neutral-900">Came back after clean-up</p>
        <ul className="mt-2 flex gap-3">
          {RECURRENCE_STEPS.map((s) => (
            <li key={s.label} className="inline-flex items-center gap-1.5">
              <span className="size-3 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
        <p className="mt-2 inline-flex items-center gap-1.5">
          <span className="size-3 rounded-sm border-2 border-neutral-900" aria-hidden="true" />
          Black spot
        </p>
      </div>
    </div>
  )
}
