import { createClient } from '@supabase/supabase-js'
import { supabaseConfig } from './supabase'

// The client for signed-in workers and office admins. Its session lives in
// its own storage key, so it never leaks into the public map's client.
// Sessions persist and refresh themselves: a worker signs in once.
export const opsSupabase = supabaseConfig.demo
  ? null
  : createClient(supabaseConfig.url, supabaseConfig.anonKey, {
      auth: {
        storageKey: 'our-city.ops-session',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true, // the office's one-time sign-in link lands here
        flowType: 'implicit',
      },
    })
