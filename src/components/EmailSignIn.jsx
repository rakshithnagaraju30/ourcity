import { useState } from 'react'
import { opsSupabase } from '../lib/opsSupabase'
import OurCityWordmark from './OurCityWordmark'

// Email sign-in: a one-time link back to `redirectPath` (Supabase's default
// email), or the 6-digit code if the email template includes {{ .Token }}.
// No sign-up: only accounts created by the administrator get an email.
export default function EmailSignIn({ title, redirectPath, notAllowedMessage, message }) {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function send(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await opsSupabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}${redirectPath}` },
    })
    setBusy(false)
    if (error) setError(/signups not allowed|not found/i.test(error.message) ? notAllowedMessage : error.message)
    else setSent(true)
  }

  async function verify(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await opsSupabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
    setBusy(false)
    if (error) setError('That code is wrong or has expired.')
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-canvas p-4">
      <div className="w-full max-w-sm rounded-xl border border-brand-border bg-white p-6">
        <OurCityWordmark className="mb-4 w-36" />
        <h1 className="text-base font-medium text-brand-deep">{title}</h1>
        {message && <p className="mt-3 text-sm text-red-600">{message}</p>}
        {!sent ? (
          <form onSubmit={send} className="mt-4 flex flex-col gap-3">
            <label htmlFor="signin-email" className="text-sm text-neutral-500">
              Work email
            </label>
            <input
              id="signin-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 rounded-xl border border-neutral-200 px-4 text-base"
            />
            <button type="submit" disabled={busy} className="h-12 rounded-full bg-brand-action text-base font-medium text-white disabled:bg-neutral-200 disabled:text-neutral-400">
              {busy ? 'Sending…' : 'Email me a sign-in link'}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} className="mt-4 flex flex-col gap-3">
            <p className="text-sm text-neutral-700">
              Check {email} and open the sign-in link. It works once and expires soon.
            </p>
            <label htmlFor="signin-code" className="text-sm text-neutral-500">
              Or enter the code from the email
            </label>
            <input
              id="signin-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-12 rounded-xl border border-neutral-200 px-4 text-base tracking-widest"
            />
            <button type="submit" disabled={busy} className="h-12 rounded-full bg-brand-action text-base font-medium text-white disabled:bg-neutral-200 disabled:text-neutral-400">
              {busy ? 'Checking…' : 'Sign in'}
            </button>
          </form>
        )}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </div>
    </main>
  )
}
