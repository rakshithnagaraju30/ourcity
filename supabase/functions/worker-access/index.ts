// Gives an enrolled worker a login. Called by an OFFICE ADMIN from the office
// dashboard, never by workers: there is no self-registration.
//
// POST { worker_id, magic_link?: boolean, redirect_to?: string }
//   1. checks the caller is an office admin who can see this worker — through
//      the caller's own token, so row-level security decides, not this code
//   2. creates the worker's auth user (phone confirmed) if there is none yet,
//      and links it to the workers row
//   3. with magic_link, returns a one-time sign-in link for the office to send
//      by hand (WhatsApp) — the pilot path, no SMS needed
import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { corsHeaders, json } from '../_shared/cors.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

// A login email the worker never sees; magic links need one.
const workerEmail = (id: string) => `worker-${id}@workers.example.com`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json({ error: 'not_signed_in' }, 401)

  let body: { worker_id?: string; magic_link?: boolean; redirect_to?: string }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  if (!body.worker_id) return json({ error: 'worker_id_required' }, 400)

  // As the caller: RLS limits what they can see.
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: admin } = await asCaller.from('office_admins').select('office_id').maybeSingle()
  if (!admin) return json({ error: 'not_an_office_admin' }, 403)

  const { data: worker } = await asCaller
    .from('workers')
    .select('id, office_id, phone, auth_user_id, is_active')
    .eq('id', body.worker_id)
    .maybeSingle()
  if (!worker || worker.office_id !== admin.office_id) return json({ error: 'worker_not_found' }, 404)
  if (!worker.is_active) return json({ error: 'worker_inactive' }, 409)

  const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const email = workerEmail(worker.id)

  let authUserId: string | null = worker.auth_user_id
  if (!authUserId) {
    const base = { email, email_confirm: true, app_metadata: { role: 'worker' } }
    let { data: created, error } = await service.auth.admin.createUser({
      ...base,
      phone: worker.phone,
      phone_confirm: true,
    })
    // Without an SMS provider (the magic-link pilot), auth may refuse phones:
    // the login then works by link only.
    if (error && /phone/i.test(error.message)) {
      ;({ data: created, error } = await service.auth.admin.createUser(base))
    }
    if (error || !created.user) return json({ error: 'could_not_create_login', detail: error?.message }, 409)
    authUserId = created.user.id
    const { error: linkError } = await service.from('workers').update({ auth_user_id: authUserId }).eq('id', worker.id)
    if (linkError) return json({ error: 'could_not_link_login', detail: linkError.message }, 500)
  }

  let link: string | null = null
  if (body.magic_link) {
    const { data, error } = await service.auth.admin.generateLink({
      type: 'magiclink',
      email,
      options: body.redirect_to ? { redirectTo: body.redirect_to } : undefined,
    })
    if (error) return json({ error: 'could_not_make_link', detail: error.message }, 500)
    link = data.properties.action_link
  }

  return json({ linked: true, link })
})
