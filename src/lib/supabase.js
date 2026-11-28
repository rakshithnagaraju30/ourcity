import { createClient } from '@supabase/supabase-js'
import { demoSupabase } from './demoSupabase'

// Which backend the app talks to is decided by the Vite mode:
//   npm run dev    -> .env.local        (local Supabase in Docker)
//   npm run cloud  -> .env.cloud.local  (Supabase cloud project)
//   npm run demo   -> in-memory stand-in, nothing saved
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
const demo = import.meta.env.VITE_DEMO === 'true'
const envFile = import.meta.env.MODE === 'cloud' ? '.env.cloud.local' : '.env.local'

// The browser key must be the public one. A secret / service_role key would
// bypass every security rule for anyone who opens the page.
function isSecretKey(key) {
  if (key.startsWith('sb_secret_')) return true
  try {
    const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.role === 'service_role'
  } catch {
    return false // not a JWT (e.g. sb_publishable_...): fine
  }
}

function checkConfig() {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(`Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Fill them in ${envFile}.`)
  }
  try {
    new URL(supabaseUrl)
  } catch {
    throw new Error(`VITE_SUPABASE_URL in ${envFile} is not a valid URL: "${supabaseUrl}"`)
  }
  if (isSecretKey(supabaseAnonKey)) {
    throw new Error(
      `VITE_SUPABASE_ANON_KEY in ${envFile} is a SECRET key. Use the publishable / anon key instead, and rotate the secret key if this was ever deployed.`,
    )
  }
}

if (!demo) checkConfig()

export const backend = demo ? 'demo' : new URL(supabaseUrl).hostname.endsWith('.supabase.co') ? 'cloud' : 'local'

if (import.meta.env.DEV) console.info(`[our-city] Supabase backend: ${backend}${demo ? '' : ` (${supabaseUrl})`}`)

// The PUBLIC client never holds a login: a worker signed in on /work who
// opens the public map must still see it as the public (anon) does.
// Worker / office pages use opsSupabase.js instead.
export const supabase = demo
  ? demoSupabase
  : createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })

export const supabaseConfig = { url: supabaseUrl, anonKey: supabaseAnonKey, demo }
