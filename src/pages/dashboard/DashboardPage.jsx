import { useCallback, useEffect, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { Spinner } from '../../components/icons'
import { devAutoSignIn, devAutoSignInEnabled } from '../../lib/devAutoSignIn'
import { definitions } from './definitions'
import Overview from './Overview'
import Hotspots from './Hotspots'
import Wards from './Wards'
import Reports from './Reports'
import Registry from './registry/Registry'
import PublicDashboard from './PublicDashboard'
import EmailSignIn from '../../components/EmailSignIn'
import OurCityWordmark from '../../components/OurCityWordmark'

// /dashboard — the authority dashboard. Desktop-first, dense, plain.
// Every number comes from views pre-computed on a schedule, and every row
// is scoped in Postgres (RLS and the admin-scoped views): a zone admin
// calling the API directly gets nothing outside their zone.
//
// Publishing rule: performance is shown per ward and per agency only.
// Nothing here ranks or names individual sanitation workers.

const SCREENS = [
  { id: 'overview', label: 'Overview' },
  { id: 'hotspots', label: 'Hotspots' },
  { id: 'wards', label: 'Wards' },
  { id: 'reports', label: 'Reports' },
  { id: 'registry', label: 'Registry' }, // /dashboard/registry
]

// /dashboard#<screen>, or /dashboard/registry#<tab>.
function screenFromUrl() {
  if (window.location.pathname.replace(/\/+$/, '') === '/dashboard/registry') return 'registry'
  const id = window.location.hash.replace('#', '')
  return SCREENS.some((s) => s.id === id && s.id !== 'registry') ? id : 'overview'
}

export default function DashboardPage() {
  const [state, setState] = useState({ phase: 'loading' })
  const [screen, setScreenState] = useState(screenFromUrl)

  const setScreen = useCallback((id) => {
    window.history.replaceState(null, '', id === 'registry' ? '/dashboard/registry' : `/dashboard#${id}`)
    setScreenState(id)
  }, [])

  const resolve = useCallback(async () => {
    let { data: auth } = await opsSupabase.auth.getSession()
    // Local development only: sign in as the test admin instead of showing
    // the sign-in screen (see src/lib/devAutoSignIn.js).
    if (!auth?.session && (await devAutoSignIn())) {
      ;({ data: auth } = await opsSupabase.auth.getSession())
    }
    if (!auth?.session) {
      setState({ phase: 'public' })
      return
    }
    const [me, settings, registry] = await Promise.all([
      opsSupabase.rpc('my_dashboard_admin'),
      opsSupabase.rpc('dashboard_settings'),
      opsSupabase.rpc('registry_settings'),
    ])
    if (me.error || settings.error || registry.error) {
      setState({ phase: 'error' })
      return
    }
    if (!me.data) {
      await opsSupabase.auth.signOut({ scope: 'local' })
      setState({ phase: 'public' })
      return
    }
    setState({ phase: 'ready', admin: me.data, settings: { ...settings.data, registry: registry.data }, defs: definitions(settings.data) })
  }, [])

  useEffect(() => {
    document.title = 'OurCity — Dashboard'
    Promise.resolve().then(() => resolve())
    const { data } = opsSupabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') resolve()
    if (event === 'SIGNED_OUT') setState({ phase: 'public' })
    })
    return () => data.subscription.unsubscribe()
  }, [resolve])

  if (state.phase === 'loading') {
    return (
      <main className="flex min-h-dvh items-center justify-center gap-2 bg-neutral-50 text-sm text-neutral-500">
        <Spinner /> Loading…
      </main>
    )
  }
  if (state.phase === 'error') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-neutral-50">
        <p className="text-base text-neutral-500">Couldn't reach the server.</p>
        <button type="button" onClick={() => resolve()} className="h-12 rounded-full bg-brand-blue px-6 text-base font-medium text-white">
          Try again
        </button>
      </main>
    )
  }
  if (state.phase === 'public') {
    const path = window.location.pathname.replace(/\/+$/, '')
    if (path === '/dashboard/authority' || path === '/dashboard/registry') {
      return <EmailSignIn title="Department sign in" redirectPath={path} notAllowedMessage="Use an email registered with your department." />
    }
    return <PublicDashboard />
  }

  const { admin, settings, defs } = state
  const ctx = { admin, settings, defs }
  return (
    <div className="flex min-h-dvh bg-brand-canvas text-brand-ink">
      <nav className="sticky top-0 flex h-dvh w-56 shrink-0 flex-col border-r border-brand-border bg-white p-4" aria-label="Dashboard">
        <OurCityWordmark className="mb-4 ml-3 w-36" />
        <p className="px-3 text-base font-medium text-brand-deep">{admin.city.name}</p>
        <p className="px-3 text-sm text-neutral-500">{admin.zone ? admin.zone.name : 'Whole city'}</p>
        <p className="mt-1 px-3 text-xs text-neutral-400">{admin.name}</p>
        {devAutoSignInEnabled() && <p className="mx-3 mt-2 rounded-lg bg-neutral-100 px-2 py-1 text-xs text-neutral-500">Dev auto sign-in (local only)</p>}
        <ul className="mt-6 flex flex-col gap-1">
          {SCREENS.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                aria-current={screen === s.id ? 'page' : undefined}
                onClick={() => setScreen(s.id)}
                className={`h-10 w-full rounded-lg px-3 text-left text-sm ${
                  screen === s.id ? 'bg-brand-blue font-medium text-white' : 'text-brand-deep hover:bg-brand-light'
                }`}
              >
                {s.label}
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-auto px-3 text-xs text-neutral-400">Numbers refresh every {settings.refresh_minutes} minutes.</p>
        <button
          type="button"
          onClick={() => opsSupabase.auth.signOut({ scope: 'local' })}
          className="mt-2 h-10 rounded-lg px-3 text-left text-sm text-neutral-500 hover:bg-neutral-100"
        >
          Sign out
        </button>
      </nav>
      <main className="min-w-0 flex-1">
        {screen === 'overview' && <Overview {...ctx} />}
        {screen === 'hotspots' && <Hotspots {...ctx} />}
        {screen === 'wards' && <Wards {...ctx} />}
        {screen === 'reports' && <Reports {...ctx} />}
        {screen === 'registry' && <Registry {...ctx} />}
      </main>
    </div>
  )
}
