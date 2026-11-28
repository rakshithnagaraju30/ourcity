import { useCallback, useEffect, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { NOT_REGISTERED, WORKER_AUTH_MODE, loadMyWorker, rememberSignIn, sessionExpired, signOut, workerAuth } from '../../lib/workerAuth'
import { Spinner } from '../../components/icons'
import OurCityWordmark from '../../components/OurCityWordmark'
import Today from './Today'
import { installManifest, registerServiceWorker } from './pwa'

const SETTINGS_KEY = 'our-city.work.settings'

function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')
  } catch {
    return null
  }
}

// /work — the worker app. Signed out: how to sign in. Signed in: Today.
export default function WorkPage() {
  const [state, setState] = useState({ phase: 'loading' }) // loading | signedOut | ready
  const [settings, setSettings] = useState(readSettings)

  // Inside the service worker's scope, installable to the home screen.
  useEffect(() => {
    if (window.location.pathname === '/work') {
      window.history.replaceState(null, '', `/work/${window.location.search}${window.location.hash}`)
    }
    installManifest()
    registerServiceWorker()
  }, [])

  const resolve = useCallback(async (message) => {
    if (sessionExpired()) await signOut()
    const me = await loadMyWorker()
    if (me.worker) {
      rememberSignIn()
      setState({ phase: 'ready', worker: me.worker })
      return
    }
    if (me.error) {
      // Signed in but offline: use the last known worker.
      try {
        const cached = JSON.parse(localStorage.getItem('our-city.work.me') || 'null')
        if (cached) {
          setState({ phase: 'ready', worker: cached })
          return
        }
      } catch {
        // fall through
      }
    }
    setState({ phase: 'signedOut', message: me.notRegistered ? NOT_REGISTERED : message })
  }, [])

  useEffect(() => {
    // A sign-in link that failed or expired comes back with an error in the URL.
    const hash = new URLSearchParams(window.location.hash.slice(1))
    const linkError = hash.get('error_description')
      ? 'This sign-in link has expired or was already used. Ask your office for a new one.'
      : null
    Promise.resolve(linkError).then(resolve)
    const { data } = opsSupabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') resolve()
      if (event === 'SIGNED_OUT') setState((s) => (s.phase === 'ready' ? { phase: 'signedOut' } : s))
    })
    return () => data.subscription.unsubscribe()
  }, [resolve])

  useEffect(() => {
    if (state.phase !== 'ready') return
    try {
      localStorage.setItem('our-city.work.me', JSON.stringify(state.worker))
    } catch {
      // ignore
    }
    opsSupabase.rpc('ops_settings').then(({ data }) => {
      if (!data) return
      setSettings(data)
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(data))
      } catch {
        // ignore
      }
    })
  }, [state])

  const onSignedOut = useCallback((why) => {
    try {
      localStorage.removeItem('our-city.work.me')
    } catch {
      // ignore
    }
    setState({ phase: 'signedOut', message: why === 'not_registered' ? NOT_REGISTERED : null })
  }, [])

  if (state.phase === 'loading') {
    return (
      <main className="flex min-h-dvh items-center justify-center gap-2 bg-white text-base text-neutral-700">
        <Spinner /> Loading…
      </main>
    )
  }
  if (state.phase === 'ready') {
    return <Today worker={state.worker} settings={settings} onSignedOut={onSignedOut} />
  }
  return <SignIn message={state.message} />
}

function SignIn({ message }) {
  const [phone, setPhone] = useState('')
  const [sentTo, setSentTo] = useState(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function requestCode(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const result = await workerAuth.requestCode(phone)
    setBusy(false)
    if (result.error) setError(result.error)
    else setSentTo(result.phone)
  }

  async function verify(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const result = await workerAuth.verifyCode(sentTo, code)
    setBusy(false)
    if (result.error) setError(result.error)
  }

  return (
    <main className="min-h-dvh bg-white px-5 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-8 text-neutral-900">
      <OurCityWordmark className="mb-4 w-36" />
      <h1 className="text-xl font-medium text-brand-deep">Sign in to Work</h1>
      {message && (
        <p role="alert" className="mt-4 rounded-xl border-2 border-red-600 p-3 text-base font-medium text-red-700">
          {message}
        </p>
      )}

      {WORKER_AUTH_MODE === 'magicLink' ? (
        <p className="mt-4 text-base text-neutral-700">
          Open the sign-in link your office sent you on WhatsApp. You only need to do this once — you stay signed in.
        </p>
      ) : !sentTo ? (
        <form onSubmit={requestCode} className="mt-6 flex flex-col gap-3">
          <label htmlFor="work-phone" className="text-base font-medium">
            Your mobile number
          </label>
          <input
            id="work-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98765 43210"
            className="h-14 rounded-xl border-2 border-neutral-400 px-4 text-lg"
          />
          <button type="submit" disabled={busy} className="h-14 rounded-full bg-brand-action text-lg font-medium text-white disabled:bg-neutral-400">
            {busy ? 'Sending…' : 'Send code'}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} className="mt-6 flex flex-col gap-3">
          <label htmlFor="work-code" className="text-base font-medium">
            Code sent to {sentTo}
          </label>
          <input
            id="work-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="h-14 rounded-xl border-2 border-neutral-400 px-4 text-lg tracking-widest"
          />
          <button type="submit" disabled={busy} className="h-14 rounded-full bg-brand-action text-lg font-medium text-white disabled:bg-neutral-400">
            {busy ? 'Checking…' : 'Sign in'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-base font-medium text-red-700">{error}</p>}
    </main>
  )
}
