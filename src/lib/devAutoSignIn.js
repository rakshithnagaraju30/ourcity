// TEMPORARY DEV CONVENIENCE — skips the dashboard sign-in screen.
//
// Only when ALL of these hold:
//   * `npm run dev` (import.meta.env.DEV) — never in a build, cloud or not;
//   * the backend is the LOCAL Supabase stack;
//   * VITE_DEV_DASHBOARD_EMAIL and VITE_DEV_DASHBOARD_PASSWORD are set in .env.local.
// It signs in as that test account; the database rules (RLS) still apply in
// full, exactly as for a real sign-in. To turn it off, delete the two lines
// from .env.local. To remove it entirely, delete this file and its one call
// in DashboardPage.jsx.
import { opsSupabase } from './opsSupabase'
import { backend } from './supabase'

let tried = false // once per page load, so "Sign out" really signs out

export function devAutoSignInEnabled() {
  return import.meta.env.DEV && backend === 'local' && Boolean(import.meta.env.VITE_DEV_DASHBOARD_EMAIL)
}

// Resolves true if it signed in.
export async function devAutoSignIn() {
  if (!import.meta.env.DEV || backend !== 'local' || tried) return false
  tried = true
  const email = import.meta.env.VITE_DEV_DASHBOARD_EMAIL
  const password = import.meta.env.VITE_DEV_DASHBOARD_PASSWORD
  if (!email || !password) return false
  const { error } = await opsSupabase.auth.signInWithPassword({ email, password })
  if (error) {
    console.warn(`[our-city] dev auto sign-in failed for ${email}: ${error.message}. Run: npm run ops:accounts -- --local --dev-password <password>`)
    return false
  }
  console.info(`[our-city] dev auto sign-in as ${email} (local only)`)
  return true
}
