import { useCallback, useEffect, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { Spinner } from '../../components/icons'
import EmailSignIn from '../../components/EmailSignIn'
import OurCityWordmark from '../../components/OurCityWordmark'
import Overview from './Overview'
import Workers from './Workers'
import Spots from './Spots'
import Verify from './Verify'

// /office — the zone office dashboard. Desktop-first and plain.
// Everything it shows comes through row-level security: an office can only
// ever read and change its own zone, whatever the UI does.

const SCREENS = [
  { id: 'overview', label: 'Overview' },
  { id: 'workers', label: 'Workers' },
  { id: 'spots', label: 'Spots' },
  { id: 'verify', label: 'Verify' },
]

const NOT_ADMIN = "This account isn't an office admin. Ask your administrator to add you."

export default function OfficePage() {
  const [state, setState] = useState({ phase: 'loading' })
  const [screen, setScreen] = useState('overview')

  const resolve = useCallback(async (message) => {
    const { data: auth } = await opsSupabase.auth.getSession()
    if (!auth?.session) {
      setState({ phase: 'signedOut', message })
      return
    }
    const { data, error } = await opsSupabase
      .from('office_admins')
      .select('office_id, name, offices(id, name, city_id, zone_jurisdiction_id)')
      .eq('auth_user_id', auth.session.user.id)
      .maybeSingle()
    if (error) {
      setState({ phase: 'error' })
      return
    }
    if (!data?.offices) {
      await opsSupabase.auth.signOut({ scope: 'local' })
      setState({ phase: 'signedOut', message: NOT_ADMIN })
      return
    }
    setState({ phase: 'ready', admin: data, office: data.offices })
  }, [])

  useEffect(() => {
    document.title = 'OurCity — Office'
    Promise.resolve().then(() => resolve())
    const { data } = opsSupabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') resolve()
      if (event === 'SIGNED_OUT') setState({ phase: 'signedOut' })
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
  if (state.phase === 'signedOut') {
    return <EmailSignIn title="Office sign in" redirectPath="/office" notAllowedMessage={NOT_ADMIN} message={state.message} />
  }

  const { office, admin } = state
  return (
    <div className="flex min-h-dvh bg-brand-canvas text-brand-ink">
      <nav className="flex w-56 shrink-0 flex-col border-r border-brand-border bg-white p-4" aria-label="Office">
        <OurCityWordmark className="mb-4 ml-3 w-36" />
        <p className="px-3 text-base font-medium text-brand-deep">{office.name}</p>
        <p className="px-3 text-xs text-neutral-400">{admin.name}</p>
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
        <button
          type="button"
          onClick={() => opsSupabase.auth.signOut({ scope: 'local' })}
          className="mt-auto h-10 rounded-lg px-3 text-left text-sm text-neutral-500 hover:bg-neutral-100"
        >
          Sign out
        </button>
      </nav>
      <main className="min-w-0 flex-1 p-8">
        <div className="mx-auto max-w-6xl">
          {screen === 'overview' && <Overview />}
          {screen === 'workers' && <Workers office={office} />}
          {screen === 'spots' && <Spots />}
          {screen === 'verify' && <Verify />}
        </div>
      </main>
    </div>
  )
}
