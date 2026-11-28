import { Component, lazy, Suspense, useMemo, useState } from 'react'
import FilterMenu from '../../components/FilterMenu'
import Legend from '../../components/Legend'
import CityMenu from '../../components/CityMenu'
import { useReports } from '../../hooks/useReports'
import { MAP_SPOT_TYPES, mapSpotType } from '../../lib/status'

const ReportMap = lazy(() => import('../../components/ReportMap'))

class MapPreviewBoundary extends Component {
  state = { unavailable: false }

  static getDerivedStateFromError() {
    return { unavailable: true }
  }

  render() {
    return this.state.unavailable ? <p className="oc-map-message">Map preview unavailable. <a href={this.props.mapHref}>Open the community map</a></p> : this.props.children
  }
}

export default function LandingMap({ city, cities, choose, mapHref, cityError, wards, outline }) {
  const [map, setMap] = useState(null)
  const [status, setStatus] = useState('all')
  const { reports, error } = useReports(map, city?.id, wards)
  const visible = useMemo(() => status === 'all' ? reports : reports.filter((report) => mapSpotType(report.status).value === status), [reports, status])

  return (
    <section className="oc-map-frame" aria-label="Live community map preview">
      <div className="oc-map-toolbar">
        <span><span className="oc-live-dot" aria-hidden="true" /> Community map</span>
        {city && <CityMenu cities={cities} city={city} onChoose={choose} label="Choose preview city" className="oc-city-select" />}
      </div>
      <div className="oc-map-area">
        {!map && <p role="status" className="oc-map-message">
          {cityError ? 'Could not load the city list.' : 'Loading the community map…'}
        </p>}
        {city && <MapPreviewBoundary mapHref={mapHref}>
          <Suspense fallback={null}>
            <ReportMap city={city} reports={visible} wards={wards} wardOutline={outline} preview
              onMapReady={setMap} onSelectReport={({ id }) => window.location.assign(`/report/${encodeURIComponent(id)}`)} />
          </Suspense>
        </MapPreviewBoundary>}
        {map && <>
          <div className="oc-map-filter">
            <FilterMenu label="All Status" options={MAP_SPOT_TYPES} value={status} onChange={setStatus} />
          </div>
          <div className="oc-map-zoom" aria-label="Map zoom">
            <button type="button" onClick={() => map.zoomIn()} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => map.zoomOut()} aria-label="Zoom out">−</button>
          </div>
          <Legend className="oc-map-legend" />
          {error && <p role="status" className="oc-map-error">Reports are temporarily unavailable.</p>}
        </>}
      </div>
      <div className="oc-map-footer">
        <span>{city ? `${city.name} ward boundaries` : 'Ward boundaries and reported spots'}</span>
        <a className="oc-link" href={mapHref}>Open full map <span aria-hidden="true">↗</span></a>
      </div>
    </section>
  )
}
