// How workers sign in. ONE module, two implementations, picked by
// VITE_WORKER_AUTH_MODE:
//   phoneOtp  — SMS code: signInWithOtp({ phone }) then verifyOtp. Needs an SMS
//               provider configured in Supabase Auth. The production path.
//   magicLink — a one-time link the office generates and sends by hand over
//               WhatsApp. No SMS provider, costs nothing. The pilot path (default).
//
// There is NO self-registration: logins are only created by the office
// (worker-access function), auth sign-ups are off, and OTPs are requested with
// shouldCreateUser: false. After any sign-in the worker row is checked; no
// active row means immediate sign-out.
import { opsSupabase } from './opsSupabase'

export const WORKER_AUTH_MODE = import.meta.env.VITE_WORKER_AUTH_MODE === 'phoneOtp' ? 'phoneOtp' : 'magicLink'

export const NOT_REGISTERED = "This number isn't registered. Ask your office to add you."
const SESSION_DAYS = 90
const SIGNED_IN_AT_KEY = 'our-city.ops-signed-in-at'

// "9876543210" / "+91 98765 43210" -> "+919876543210"
export function normalizePhone(input) {
  const digits = String(input ?? '').replace(/[^\d+]/g, '')
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits
  const bare = digits.replace(/^\+/, '').replace(/^0/, '')
  if (/^\d{10}$/.test(bare)) return `+91${bare}`
  if (/^91\d{10}$/.test(bare)) return `+${bare}`
  return null
}

const phoneOtp = {
  mode: 'phoneOtp',
  async requestCode(phone) {
    const normalized = normalizePhone(phone)
    if (!normalized) return { error: 'Enter a 10-digit mobile number.' }
    const { error } = await opsSupabase.auth.signInWithOtp({ phone: normalized, options: { shouldCreateUser: false } })
    // An unknown number gets the same answer as "not registered".
    if (error) return { error: /not found|signups not allowed|user not found/i.test(error.message) ? NOT_REGISTERED : error.message }
    return { phone: normalized }
  },
  async verifyCode(phone, code) {
    const { error } = await opsSupabase.auth.verifyOtp({ phone, token: code.trim(), type: 'sms' })
    return error ? { error: 'That code is wrong or has expired.' } : {}
  },
}

const magicLink = {
  mode: 'magicLink',
  // Nothing to request: the office sends the link. Opening it signs in
  // (opsSupabase picks the session up from the URL).
}

export const workerAuth = WORKER_AUTH_MODE === 'phoneOtp' ? phoneOtp : magicLink

export function rememberSignIn() {
  try {
    if (!localStorage.getItem(SIGNED_IN_AT_KEY)) localStorage.setItem(SIGNED_IN_AT_KEY, String(Date.now()))
  } catch {
    // storage blocked: sessions then last as long as Supabase keeps them
  }
}

// Signed in for 90 days, then sign in again once.
export function sessionExpired() {
  try {
    const at = Number(localStorage.getItem(SIGNED_IN_AT_KEY))
    return Boolean(at) && Date.now() - at > SESSION_DAYS * 86400000
  } catch {
    return false
  }
}

export async function signOut() {
  try {
    localStorage.removeItem(SIGNED_IN_AT_KEY)
  } catch {
    // ignore
  }
  await opsSupabase.auth.signOut({ scope: 'local' })
}

// The signed-in user's own worker row. RLS returns it only while the worker
// (and their office) is active, so a deactivated worker is turned away on
// the very next request, not at the next sign-in.
// Resolves { worker } | { notRegistered: true } | { error }.
export async function loadMyWorker() {
  // The stored session (no network), so a worker with no signal is not signed out.
  const { data: auth } = await opsSupabase.auth.getSession()
  const user = auth?.session?.user
  if (!user) return { signedOut: true }
  const { data, error } = await opsSupabase
    .from('workers')
    .select('id, name, phone, office_id, offices(name)')
    .eq('auth_user_id', user.id)
    .maybeSingle()
  if (error) return { error } // offline or server trouble: keep the session
  if (!data) {
    await signOut()
    return { notRegistered: true }
  }
  return { worker: data }
}
