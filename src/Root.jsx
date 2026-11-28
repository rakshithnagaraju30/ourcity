import { Suspense, lazy } from 'react'
import { isPublicCitySlug } from './lib/region'

// Each page is its own chunk, so the driver page never downloads the map library.
const App = lazy(() => import('./App.jsx'))
const LandingPage = lazy(() => import('./pages/landing/LandingPage.jsx'))
const DriverPage = lazy(() => import('./pages/DriverPage.jsx'))
const ChronicPage = lazy(() => import('./pages/ChronicPage.jsx'))
const ImpactPage = lazy(() => import('./pages/ImpactPage.jsx'))
const WorkPage = lazy(() => import('./pages/work/WorkPage.jsx'))
const OfficePage = lazy(() => import('./pages/office/OfficePage.jsx'))
const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage.jsx'))
const PublicDashboard = lazy(() => import('./pages/dashboard/PublicDashboard.jsx'))
const MissedCollectionAnalytics = lazy(() => import('./pages/MissedCollectionAnalytics.jsx'))

// Tiny path router: /route/:vehicleCode, /chronic/:citySlug, /impact/:citySlug,
// /work (worker app), /office (office dashboard), /dashboard (authority
// dashboard), else the map.
function pickPage(pathname) {
  const [, section, param] = pathname.split('/')
  const value = param ? decodeURIComponent(param) : ''
  if (pathname === '/') {
    const query = new URLSearchParams(window.location.search)
    if (!query.has('city') && !query.has('ward') && query.get('report') !== '1') return <LandingPage />
  }
  if (['analytics', 'impact', 'chronic'].includes(section) && !isPublicCitySlug(value)) return <PublicDashboard />
  if (section === 'missed-collection-analytics') return <MissedCollectionAnalytics />
  if (section === 'analytics') return value ? <ImpactPage citySlug={value} /> : <PublicDashboard />
  if (section === 'work') return <OpsOnly><WorkPage /></OpsOnly>
  if (section === 'office') return <OpsOnly><OfficePage /></OpsOnly>
  if (section === 'dashboard') return <OpsOnly><DashboardPage /></OpsOnly>
  if (section === 'route' && value) return <DriverPage vehicleCode={value} />
  if (section === 'chronic' && value) return <ChronicPage citySlug={value} />
  if (section === 'impact' && value) return <ImpactPage citySlug={value} />
  return <App />
}

// Worker and office pages need the real database (no demo mode).
function OpsOnly({ children }) {
  if (import.meta.env.VITE_DEMO === 'true') {
    return <main className="p-6"><p>Department workspaces require a connected database.</p><a className="mt-4 inline-block text-brand-blue underline" href="/map">Return to community map</a></main>
  }
  return children
}

export default function Root() {
  return <Suspense fallback={null}>{pickPage(window.location.pathname)}</Suspense>
}
