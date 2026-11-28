import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { STYLE_URL, addCartoKey } from '../lib/basemap'
import { SEVERITY, UNRATED } from '../lib/severity'
import { MAP_MIN_ZOOM, cityExtent, cityFitPadding, cityMapBounds } from '../lib/region'
import { WARD_FILL_OPACITY, WARD_FILL_OPACITY_HOVER, wardFillColor } from '../config/wardChoropleth'
import { MOBILE_REPORT_SHEET_HEIGHT } from '../config/reportDetailLayout'
import WardCard from './WardCard'

const SOURCE_ID = 'reports'
const LAYER_ID = 'reports'
const CLUSTER_LAYER_ID = 'report-clusters'
const CLUSTER_COUNT_LAYER_ID = 'report-cluster-counts'
const EMPTY = { type: 'FeatureCollection', features: [] }
const PIN_LAYERS = [LAYER_ID, CLUSTER_LAYER_ID]

// Ward polygons and the city outline, all beneath the report pins.
const WARD_SOURCE_ID = 'wards'
const WARD_FILL_ID = 'ward-fill'
const WARD_LINE_ID = 'ward-line'
const WARD_LINE_HOVER_ID = 'ward-line-hover'
const OUTLINE_SOURCE_ID = 'city-outline'
const OUTLINE_LAYER_ID = 'city-outline'
const HOVERED = ['boolean', ['feature-state', 'hover'], false]

// A real mouse: hover cards. Otherwise (touch): tap cards.
const canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches

function severityColor(property, fallback = UNRATED.color) {
  return ['match', ['get', property],
    ...Object.entries(SEVERITY).flatMap(([level, info]) => [Number(level), info.color]),
    fallback]
}

// Older reports may have no rating. Only those clusters use a count scale.
const unratedClusterColor = ['step', ['get', 'point_count'],
  SEVERITY[2].color, 5, SEVERITY[3].color, 15, SEVERITY[4].color]

// Database rows are lat/lng; GeoJSON is [longitude, latitude]. Flip here.
function toGeoJSON(reports) {
  return {
    type: 'FeatureCollection',
    features: reports.map((r) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
      properties: { id: r.id, status: r.status, severity: SEVERITY[r.severity] ? Number(r.severity) : 0 },
    })),
  }
}

// The selected report: a large teardrop in its severity colour, clearly unlike
// the circle pins. Anchored at its tip, which sits on the exact spot.
function teardropElement(color) {
  const el = document.createElement('div')
  el.setAttribute('role', 'img')
  el.setAttribute('aria-label', 'Selected report')
  el.className = 'pointer-events-none drop-shadow-md'
  el.innerHTML =
    '<svg width="40" height="52" viewBox="0 0 40 52" aria-hidden="true">' +
    '<path d="M20 51C20 51 38 31.5 38 19A18 18 0 0 0 2 19C2 31.5 20 51 20 51Z" stroke="#ffffff" stroke-width="2.5"/>' +
    '<circle cx="20" cy="19" r="6.5" fill="#ffffff"/></svg>'
  el.querySelector('path').setAttribute('fill', color)
  return el
}

const PANEL_WIDTH_PX = 420 // desktop detail panel (lg and up)

// Keeps the selected pin in the part of the map NOT covered by the panel.
function panelPadding(map) {
  if (window.matchMedia('(min-width: 1024px)').matches) {
    return { top: 0, right: 0, bottom: 0, left: PANEL_WIDTH_PX }
  }
  const coveredHeight = Math.round(window.innerHeight * MOBILE_REPORT_SHEET_HEIGHT / 100)
  const bottom = Math.max(0, Math.min(coveredHeight, map.getContainer().clientHeight - 48))
  return { top: 0, right: 0, bottom, left: 0 }
}
const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 }

export default function ReportMap({ city, reports, wards, wardOutline, selected, onSelectReport, onMapReady, preview = false }) {
  const containerRef = useRef(null)
  const onMapReadyRef = useRef(onMapReady)
  const onSelectRef = useRef(onSelectReport)
  const clearWardRef = useRef(() => {})
  // Camera before a report was opened (restored on close), and the teardrop.
  const savedCameraRef = useRef(null)
  const markerRef = useRef(null)
  const cityRef = useRef(city)
  const [map, setMap] = useState(null)
  // Hovered / tapped ward id: a ref, never state, so the mouse moving over
  // wards never re-renders this component.
  const hoveredWardRef = useRef(null)
  const wardCardRef = useRef(null)

  useEffect(() => {
    onMapReadyRef.current = onMapReady
    onSelectRef.current = onSelectReport
    cityRef.current = city
  })

  // Create the map once, at the first city. Later city changes move the
  // camera instead of rebuilding the map.
  const hasCity = Boolean(city)
  const fitPadding = preview ? 28 : null

  useEffect(() => {
    if (!hasCity) return
    const city = cityRef.current
    const instance = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      transformRequest: addCartoKey,
      // Opens framed on the whole city when its extent is known.
      ...(cityExtent(city)
        ? { bounds: cityExtent(city), fitBoundsOptions: { padding: fitPadding ?? cityFitPadding() } }
        : { center: [city.center_lng, city.center_lat], zoom: city.default_zoom ?? 11 }),
      maxBounds: cityMapBounds(city), // this city and its surroundings
      minZoom: MAP_MIN_ZOOM,
      attributionControl: { compact: preview },
      ...(preview && { cooperativeGestures: true, dragRotate: false }),
    })

    instance.on('load', () => {
      // ---- Wards (added first, so they sit under every report layer) ----
      instance.addSource(WARD_SOURCE_ID, { type: 'geojson', data: EMPTY, promoteId: 'id' })
      instance.addSource(OUTLINE_SOURCE_ID, { type: 'geojson', data: EMPTY })
      instance.addLayer({
        id: WARD_FILL_ID,
        type: 'fill',
        source: WARD_SOURCE_ID,
        paint: {
          'fill-color': wardFillColor(),
          'fill-opacity': ['case', HOVERED, WARD_FILL_OPACITY_HOVER, WARD_FILL_OPACITY],
        },
      })
      instance.addLayer({
        id: WARD_LINE_ID,
        type: 'line',
        source: WARD_SOURCE_ID,
        paint: { 'line-color': '#D96A52', 'line-width': 0.6, 'line-opacity': 0.5 },
      })
      // Shown only for the hovered ward, by feature-state (no refiltering).
      instance.addLayer({
        id: WARD_LINE_HOVER_ID,
        type: 'line',
        source: WARD_SOURCE_ID,
        paint: { 'line-color': '#B93D26', 'line-width': 2.5, 'line-opacity': ['case', HOVERED, 1, 0] },
      })
      instance.addLayer({
        id: OUTLINE_LAYER_ID,
        type: 'line',
        source: OUTLINE_SOURCE_ID,
        paint: { 'line-color': '#cc494c', 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [5, 3] },
      })

      const setHovered = (id) => {
        if (hoveredWardRef.current === id) return
        if (hoveredWardRef.current != null) {
          instance.setFeatureState({ source: WARD_SOURCE_ID, id: hoveredWardRef.current }, { hover: false })
        }
        hoveredWardRef.current = id
        if (id != null) instance.setFeatureState({ source: WARD_SOURCE_ID, id }, { hover: true })
      }

      // Desktop hover: memory only, zero network requests.
      instance.on('mousemove', WARD_FILL_ID, (e) => {
        if (!canHover()) return
        const ward = e.features?.[0]
        if (!ward) return
        setHovered(ward.id)
        wardCardRef.current?.show(ward.properties)
        wardCardRef.current?.move(e.originalEvent.clientX, e.originalEvent.clientY)
      })
      instance.on('mouseleave', WARD_FILL_ID, () => {
        if (!canHover()) return
        setHovered(null)
        wardCardRef.current?.hide()
      })

      // Touch: tap a ward for its card. Pins always win; a tap elsewhere dismisses.
      instance.on('click', (e) => {
        if (canHover()) return
        const pinHit = instance.queryRenderedFeatures(e.point, { layers: PIN_LAYERS }).length > 0
        const ward = pinHit ? null : instance.queryRenderedFeatures(e.point, { layers: [WARD_FILL_ID] })[0]
        if (!ward) {
          setHovered(null)
          wardCardRef.current?.hide()
          return
        }
        setHovered(ward.id)
        wardCardRef.current?.pin(ward.properties)
      })
      clearWardRef.current = () => {
        setHovered(null)
        wardCardRef.current?.hide()
      }

      // Clustered source: nearby reports merge into count bubbles and split
      // apart as you zoom in.
      instance.addSource(SOURCE_ID, {
        type: 'geojson',
        data: EMPTY,
        cluster: true,
        clusterProperties: { maxSeverity: ['max', ['get', 'severity']] },
        clusterRadius: 50,
        clusterMaxZoom: 15,
      })

      // A cluster shows the highest severity among its visible reports.
      instance.addLayer({
        id: CLUSTER_LAYER_ID,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': severityColor('maxSeverity', unratedClusterColor),
          'circle-opacity': 0.9,
          'circle-radius': ['step', ['get', 'point_count'], 20, 5, 25, 15, 32, 30, 39],
        },
      })
      instance.addLayer({
        id: CLUSTER_COUNT_LAYER_ID,
        type: 'symbol',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-font': ['Montserrat Medium', 'Open Sans Regular', 'Noto Sans Regular'],
          'text-size': 14,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#ffffff' },
      })

      // Single reports use the same severity palette as the filter.
      instance.addLayer({
        id: LAYER_ID,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': severityColor('severity'),
          'circle-radius': 8,
        },
      })

      instance.on('click', CLUSTER_LAYER_ID, async (e) => {
        const feature = e.features?.[0]
        if (!feature) return
        const source = instance.getSource(SOURCE_ID)
        const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id)
        instance.easeTo({ center: feature.geometry.coordinates, zoom })
      })

      instance.on('click', LAYER_ID, (e) => {
        const feature = e.features?.[0]
        if (!feature) return
        const [lng, lat] = feature.geometry.coordinates
        onSelectRef.current?.({ id: feature.properties.id, lat, lng, status: feature.properties.status, severity: feature.properties.severity })
      })

      for (const id of [LAYER_ID, CLUSTER_LAYER_ID]) {
        instance.on('mouseenter', id, () => {
          instance.getCanvas().style.cursor = 'pointer'
        })
        instance.on('mouseleave', id, () => {
          instance.getCanvas().style.cursor = ''
        })
      }

      setMap(instance)
      onMapReadyRef.current?.(instance)
    })

    return () => {
      instance.remove()
      setMap(null)
      onMapReadyRef.current?.(null)
    }
  }, [hasCity, fitPadding, preview])

  // Switching city jumps the camera; moveend then refetches that area.
  useEffect(() => {
    if (!map || !city) return
    // A different city: closing a report panel must not fly back to the old one.
    savedCameraRef.current = null
    map.setMaxBounds(cityMapBounds(city))
    const extent = cityExtent(city)
    if (extent) map.fitBounds(extent, { padding: fitPadding ?? cityFitPadding(), animate: false })
    else map.jumpTo({ center: [city.center_lng, city.center_lat], zoom: city.default_zoom ?? 11 })
  }, [map, city, fitPadding])

  // Client-side filter on the already-loaded reports; no refetch. Filtering
  // the data (not the layer) keeps cluster counts in step with the filter.
  useEffect(() => {
    map?.getSource(SOURCE_ID)?.setData(toGeoJSON(reports))
  }, [map, reports])

  // Selected report: teardrop marker + camera. The first selection remembers
  // the camera; closing the panel goes back to it. Switching between reports
  // keeps that original camera.
  const selectedId = selected?.id ?? null
  const selectedLat = selected?.lat
  const selectedLng = selected?.lng
  const selectedSeverity = selected?.severity
  // After a city switch the camera was re-framed: ease to the open report again.
  const cityId = city?.id

  useEffect(() => {
    if (!map) return
    markerRef.current?.remove()
    markerRef.current = null

    if (!selectedId || selectedLat == null || selectedLng == null) {
      const saved = savedCameraRef.current
      savedCameraRef.current = null
      if (saved) map.easeTo({ center: saved.center, zoom: saved.zoom, padding: NO_PADDING, duration: 600 })
      return
    }

    if (!savedCameraRef.current) savedCameraRef.current = { center: map.getCenter(), zoom: map.getZoom() }
    const color = (SEVERITY[selectedSeverity] ?? UNRATED).color
    markerRef.current = new maplibregl.Marker({ element: teardropElement(color), anchor: 'bottom' })
      .setLngLat([selectedLng, selectedLat])
      .addTo(map)
    // padding, not a shifted centre: the pin lands in the visible part of the
    // map, beside the desktop panel or above the mobile sheet.
    map.easeTo({
      center: [selectedLng, selectedLat],
      zoom: Math.max(map.getZoom(), 15),
      padding: panelPadding(map),
      duration: 600,
    })
  }, [map, selectedId, selectedLat, selectedLng, selectedSeverity, cityId])

  useEffect(() => () => markerRef.current?.remove(), [])

  // Boundaries + merged counts arrive once per city (counts again after new
  // reports). Hover never touches this.
  useEffect(() => {
    map?.getSource(WARD_SOURCE_ID)?.setData(wards ?? EMPTY)
  }, [map, wards])
  useEffect(() => {
    map?.getSource(OUTLINE_SOURCE_ID)?.setData(wardOutline ?? EMPTY)
  }, [map, wardOutline])

  // Lift the attribution above the "Report a spot" button so it stays visible
  // (required by CARTO's terms).
  // MapLibre's CSS sets `.maplibregl-map { position: relative }`, which beats
  // Tailwind's `absolute` on the same element and collapses it to 0 height.
  // So the outer div does the positioning and the map fills it.
  return (
    <div className="absolute inset-0">
      <div
        ref={containerRef}
        className={preview ? 'h-full w-full' : 'h-full w-full [&_.maplibregl-ctrl-bottom-right]:bottom-[calc(4.5rem+env(safe-area-inset-bottom))]!'}
      />
      <WardCard ref={wardCardRef} onClose={() => clearWardRef.current()} />
    </div>
  )
}
