import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import AreaChip from './components/AreaChip'
import { DashboardFilters, DashboardNav } from './components/MapDashboard'
import Legend from './components/Legend'
import MapControls from './components/MapControls'
import ReportDetailPanel from './components/ReportDetailPanel'
import ReportMap from './components/ReportMap'
import ReportSheet from './components/ReportSheet'
import ReportFromPhone from './components/ReportFromPhone'
import { CameraIcon } from './components/icons'
import VanDidntComeSheet from './components/VanDidntComeSheet'
import { useCities } from './hooks/useCity'
import { useDailyLimit } from './hooks/useDailyLimit'
import { useReportDetail } from './hooks/useReportDetail'
import { useWards } from './hooks/useWards'
import { VIEW_LIMIT, useReports } from './hooks/useReports'
import { cityForPoint } from './lib/region'
import { markSeen } from './lib/seen'
import { SEVERITY } from './lib/severity'
import { isInCityWards } from './lib/wardGeometry'
import { mapSpotType } from './lib/status'

const WardLeaderboard = lazy(() => import('./pages/WardLeaderboard'))
const isLeaderboard = () => window.location.pathname.split('/')[1] === 'leaderboard'
const requestedWard = () => new URLSearchParams(window.location.search).get('ward')
const requestedReport = () => window.location.pathname === '/' && new URLSearchParams(window.location.search).get('report') === '1'
const reportButton = 'pointer-events-auto mb-4 h-14 items-center justify-center gap-2.5 rounded-full bg-slate-900 text-sm font-bold text-white shadow-lg'

function countStatus({ cityError, reportsError, loading, count, capped }) {
  if (cityError) return { error: true, text: "Couldn't load the map" }
  if (reportsError) return { error: true, text: "Couldn't load reports" }
  if (loading && count === 0) return { error: false, text: 'Loading…' }
  return { error: false, text: `${count}${capped ? '+' : ''} ${count === 1 ? 'spot' : 'spots'} in view` }
}

// The detail panel is a real route: /report/:reportId
function reportIdFromPath() {
  const match = window.location.pathname.match(/^\/report\/([^/]+)\/?$/)
  return match ? decodeURIComponent(match[1]) : null
}

export default function App() {
  const { cities, city, choose: chooseCity, error: cityError } = useCities()
  const [leaderboard, setLeaderboard] = useState(isLeaderboard)
  const linkedWard = useRef(requestedWard())
  const [map, setMap] = useState(null)
  const dailyLimit = useDailyLimit()
  // Any city with exported boundaries gets wards; nothing here is city-specific.
  const { wards, outline: wardOutline, refreshCounts } = useWards(city)
  const { reports, fetchedCount, loading, error: reportsError, addReport } = useReports(map, city?.id, wards)
  const [statusFilter, setStatusFilter] = useState('all')
  const [severity, setSeverity] = useState('all')
  const [sheetOpen, setSheetOpen] = useState(requestedReport)
  const cameraInputRef = useRef(null)
  const closeSheet = useCallback(() => setSheetOpen(false), [])
  const [vanSheetOpen, setVanSheetOpen] = useState(false)
  const closeVanSheet = useCallback(() => setVanSheetOpen(false), [])

  function scanToReport() {
    // Mount the file input during the tap so the browser still permits capture.
    flushSync(() => setSheetOpen(true))
    cameraInputRef.current?.click()
  }

  // Selected report: { id, lat?, lng?, status? }. A pin click knows where it
  // is straight away; a shared link learns it from the detail query.
  const [selected, setSelected] = useState(() => {
    const id = reportIdFromPath()
    return id ? { id } : null
  })
  const detail = useReportDetail(selected?.id ?? null, cities)

  // The map and leaderboard share the same sidebar, city data and map instance.
  const syncLocation = useCallback(() => {
    const board = isLeaderboard()
    setLeaderboard(board)
    const slug = new URLSearchParams(window.location.search).get('city')
    if (slug) chooseCity(slug)
    linkedWard.current = requestedWard()
    const id = reportIdFromPath()
    if (id) setStatusFilter('all')
    setSelected((prev) => (id ? (prev?.id === id ? prev : { id }) : null))
    if (board) {
      closeSheet()
      closeVanSheet()
    }
  }, [chooseCity, closeSheet, closeVanSheet])

  useEffect(() => {
    window.addEventListener('popstate', syncLocation)
    return () => window.removeEventListener('popstate', syncLocation)
  }, [syncLocation])

  function navigate(event) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const url = event.currentTarget.href
    if (url !== window.location.href) window.history.pushState(null, '', url)
    syncLocation()
  }

  const openReport = useCallback((pin) => {
    const url = `/report/${encodeURIComponent(pin.id)}`
    if (window.location.pathname === url) return
    // One history entry for the panel: switching pins replaces it, so a
    // single Back always returns to the map.
    if (window.history.state?.reportPanel) window.history.replaceState({ reportPanel: true }, '', url)
    else window.history.pushState({ reportPanel: true }, '', url)
    setSelected(pin)
  }, [])

  const closeReport = useCallback(() => {
    if (window.history.state?.reportPanel) {
      window.history.back() // popstate clears the selection
    } else {
      // Opened from a shared link: there is no map entry to go back to.
      window.history.replaceState(null, '', '/')
      setSelected(null)
    }
  }, [])

  // A shared link to a report in another city: switch to that city.
  const detailCity = detail.report ? cityForPoint(detail.report, cities) : null
  useEffect(() => {
    if (detailCity && city && detailCity.slug !== city.slug) chooseCity(detailCity.slug)
  }, [detailCity, city, chooseCity])

  // Picking a city closes any open report first.
  const pickCity = useCallback(
    (slug) => {
      if (slug === city?.slug) return
      if (selected) closeReport()
      chooseCity(slug)
    },
    [city, selected, closeReport, chooseCity],
  )

  const onSubmitted = useCallback(
    (report) => {
      markSeen(report.id) // the reporter is already the "1" in "People saw it"
      addReport(report)
      refreshCounts() // only the small counts RPC; the boundary file stays cached
    },
    [addReport, refreshCounts],
  )

  // Where the map should put the teardrop: the pin's own data if clicked,
  // otherwise the loaded report (shared link).
  const mapSelection = selected
    ? {
        id: selected.id,
        lat: selected.lat ?? detail.report?.lat,
        lng: selected.lng ?? detail.report?.lng,
        status: detail.report?.status ?? selected.status,
        severity: detail.report?.severity ?? selected.severity,
      }
    : null
  const panelOpen = Boolean(selected)

  const visible = useMemo(() => reports.filter((r) =>
    (statusFilter === 'all' || mapSpotType(r.status).value === statusFilter) &&
    (severity === 'all' || String(r.severity) === severity)), [reports, statusFilter, severity])
  const focusWard = useCallback((ward) => {
    const [west, south, east, north] = ward.bbox
    map.fitBounds([[west, south], [east, north]], { padding: { top: 112, left: 20, right: 20, bottom: 104 }, maxZoom: 16 })
  }, [map])
  useEffect(() => {
    if (leaderboard || !linkedWard.current || !map || !wards) return
    const ward = wards.features.find((f) => String(f.properties.code) === linkedWard.current)
    linkedWard.current = null
    if (ward) focusWard(ward)
  }, [map, wards, focusWard, leaderboard])
  function changeSpotFilter(value) {
    setStatusFilter(value)
    if (mapSelection && value !== 'all' && (!mapSelection.status || mapSpotType(mapSelection.status).value !== value)) closeReport()
  }
  const status = countStatus({
    cityError,
    reportsError,
    loading,
    count: visible.length,
    capped: fetchedCount >= VIEW_LIMIT,
  })

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-slate-100 text-slate-900 [--rail-width:clamp(13rem,16vw,17.5rem)] lg:flex-row">
      <DashboardNav cities={cities} city={city} onChoose={pickCity} onNavigate={navigate} leaderboard={leaderboard} />
      <div className="relative min-h-0 min-w-0 flex-1">
      {(!leaderboard || map) && <main aria-label="Community reporting map" inert={leaderboard} className={`absolute inset-0 overflow-hidden ${leaderboard ? 'invisible' : ''}`}>
      <ReportMap
        city={city}
        reports={visible}
        wards={wards}
        wardOutline={wardOutline}
        selected={isInCityWards(wards, mapSelection) ? mapSelection : null}
        onSelectReport={openReport}
        onMapReady={setMap}
      />

      {/* On desktop the open panel covers the left 420px, so the floating
          controls move into the visible part of the map. */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-[6] ${panelOpen ? 'lg:left-[420px]' : ''}`}
      >
        <DashboardFilters key={city?.id} wards={wards} onWard={map ? focusWard : null} severity={severity} setSeverity={setSeverity} status={statusFilter} setStatus={changeSpotFilter} count={status} />
      </div>

      <Legend showUnrated={visible.some((r) => !SEVERITY[r.severity])}
        className={`absolute bottom-[calc(9.5rem+env(safe-area-inset-bottom))] left-4 md:bottom-20 ${panelOpen ? 'lg:left-[436px]' : ''}`}
      />
      <AreaChip
        map={map}
        wards={wards}
        spotFilter={statusFilter}
        className={`absolute bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 md:bottom-4 ${panelOpen ? 'lg:left-[436px]' : ''}`}
      />
      <MapControls map={map} city={city} cities={cities} onChooseCity={pickCity} />

      {city && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex gap-2 px-4 pb-[env(safe-area-inset-bottom)] md:justify-end">
          {/* Tap 1 of 2: the sheet opens with the location already found. */}
          <button
            type="button"
            onClick={() => setVanSheetOpen(true)}
            className="pointer-events-auto mb-4 h-14 shrink-0 rounded-full border border-neutral-200 bg-white px-5 text-base font-medium text-neutral-900 shadow-sm"
          >
            Van didn't come
          </button>
          <button type="button" onClick={scanToReport}
            className={reportButton + ' flex min-w-0 flex-1 px-3 md:flex-none md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:hidden'}>
            <CameraIcon className="size-5 shrink-0" />
            Scan to report
          </button>
          <ReportFromPhone city={city} className={reportButton + ' hidden px-6 [@media(min-width:768px)_and_(pointer:fine)]:inline-flex'} />
        </div>
      )}
      {vanSheetOpen && <VanDidntComeSheet city={city} map={map} onClose={closeVanSheet} />}

      {/* Outside the map, and never keyed by camera state, so moving the map
          does not remount it. */}
      {panelOpen && <ReportDetailPanel detail={detail} keyboardActive={!sheetOpen && !vanSheetOpen} onClose={closeReport} />}

      {city && sheetOpen && (
        <ReportSheet city={city} cities={cities} onChooseCity={pickCity} dailyLimit={dailyLimit} onClose={closeSheet} onSubmitted={onSubmitted} cameraInputRef={cameraInputRef} />
      )}
      </main>}
      {leaderboard && <main aria-label="Ward leaderboard" className="absolute inset-0 flex flex-col bg-white">
        <Suspense fallback={<p role="status" className="p-6">Loading ward leaderboard...</p>}>
          {city ? <WardLeaderboard key={city.id} city={city} wards={wards} onNavigate={navigate} />
            : <p role="status" className="p-6">{cityError ? 'Could not load cities.' : 'Loading ward leaderboard...'}</p>}
        </Suspense>
      </main>}
      </div>
    </div>
  )
}
