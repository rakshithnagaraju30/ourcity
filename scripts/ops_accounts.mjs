// Creates logins for office admins and workers (admin task; there is no
// self-registration). Same steps as the worker-access edge function, for
// when it is not available (e.g. local edge runtime off) or for admins.
//
//   node scripts/ops_accounts.mjs --local                     # local stack, test accounts
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/ops_accounts.mjs \
//       --admin "Delhi City Office (test)=you@example.com"    # cloud
//
// Options:
//   --admin "<office name>=<email>"   make that email an admin of that office (repeatable)
//   --dashboard-admin "<city slug>=<email>"              city-wide authority dashboard admin (repeatable)
//   --dashboard-admin "<city slug>:<zone code>=<email>"  zone dashboard admin, e.g. "mumbai:K/E=you@example.com"
//   --links <url>                     print one-time sign-in links for workers, redirecting to <url>
//   --dev-password <pw>               (--local only) password for the dashboard test admins,
//                                     used by the dev auto sign-in (see README)
// With --local and no --admin / --dashboard-admin, creates the test admins below.
// The service role key is read from the environment / local stack, never printed.
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const values = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []))

let url = process.env.SUPABASE_URL
let serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (flag('--local')) {
  const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['supabase', 'status', '-o', 'env'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  const env = Object.fromEntries(
    out.split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]),
  )
  url = env.API_URL
  serviceKey = env.SERVICE_ROLE_KEY || env.SECRET_KEY
}
if (!url || !serviceKey) {
  console.error('Need --local, or SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.')
  process.exit(1)
}

const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

// --dev-password <pw>: give the dashboard test admins a password, so the
// dashboard can sign itself in during local development. Never on the cloud.
const devPassword = values('--dev-password')[0] ?? null
if (devPassword && !flag('--local')) {
  console.error('--dev-password only works with --local (it is for the local test accounts).')
  process.exit(1)
}
if (devPassword && devPassword.length < 6) {
  console.error('--dev-password must be at least 6 characters.')
  process.exit(1)
}
const workerEmail = (id) => `worker-${id}@workers.example.com`

async function findUserByEmail(email) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    const hit = data.users.find((u) => u.email === email)
    if (hit || data.users.length < 200) return hit ?? null
  }
  return null
}

async function ensureUser(attrs) {
  const existing = await findUserByEmail(attrs.email)
  if (existing) return existing
  let { data, error } = await db.auth.admin.createUser(attrs)
  if (error && attrs.phone && /phone/i.test(error.message)) {
    const { phone: _p, phone_confirm: _c, ...rest } = attrs
    ;({ data, error } = await db.auth.admin.createUser(rest))
  }
  if (error) throw error
  return data.user
}

// ---- office admins ----
let admins = values('--admin')
if (flag('--local') && admins.length === 0 && values('--dashboard-admin').length === 0) {
  admins = ['Delhi City Office (test)=admin.delhi@example.com', 'Mumbai K/East Ward Office (test)=admin.mumbai@example.com']
}
for (const spec of admins) {
  const [office, email] = spec.split('=')
  const { data: o } = await db.from('offices').select('id, name').eq('name', office).maybeSingle()
  if (!o) {
    console.error(`  no office named "${office}"`)
    continue
  }
  const user = await ensureUser({ email, email_confirm: true, app_metadata: { role: 'office_admin' } })
  const { error } = await db.from('office_admins').upsert({ auth_user_id: user.id, office_id: o.id, name: email.split('@')[0] })
  console.log(error ? `  admin ${email}: ${error.message}` : `admin  ${email} -> ${o.name}`)
}

// ---- authority dashboard admins (/dashboard) ----
let dashAdmins = values('--dashboard-admin')
if (flag('--local') && dashAdmins.length === 0) {
  dashAdmins = ['delhi=dash.delhi@example.com', 'mumbai:K/E=dash.mumbai.ke@example.com']
}
for (const spec of dashAdmins) {
  const eq = spec.lastIndexOf('=')
  const [slug, zoneCode] = spec.slice(0, eq).split(':')
  const email = spec.slice(eq + 1)
  const { data: city } = await db.from('cities').select('id, name').eq('slug', slug).maybeSingle()
  if (!city) {
    console.error(`  no city with slug "${slug}"`)
    continue
  }
  let zone = null
  if (zoneCode) {
    ;({ data: zone } = await db.from('jurisdictions').select('id, name').eq('city_id', city.id).eq('level', 'zone').eq('code', zoneCode).maybeSingle())
    if (!zone) {
      console.error(`  no zone "${zoneCode}" in ${city.name} (import the zones first)`)
      continue
    }
  }
  const user = await ensureUser({ email, email_confirm: true, app_metadata: { role: 'dashboard_admin' } })
  // Local only: a password for the dev auto sign-in (VITE_DEV_DASHBOARD_* in .env.local).
  if (devPassword) {
    const { error: pwError } = await db.auth.admin.updateUserById(user.id, { password: devPassword })
    console.log(pwError ? `  dev password for ${email}: ${pwError.message}` : `  dev password set for ${email}`)
  }
  const { error } = await db.from('admins').upsert({
    auth_user_id: user.id,
    city_id: city.id,
    scope: zone ? 'zone' : 'city',
    zone_jurisdiction_id: zone?.id ?? null,
    name: email.split('@')[0],
  })
  console.log(error ? `  dashboard admin ${email}: ${error.message}` : `dashboard ${email} -> ${city.name}${zone ? ` / ${zone.name}` : ' (whole city)'}`)
}

// ---- workers ----
const { data: workers, error } = await db.from('workers').select('id, name, phone, auth_user_id, is_active').eq('is_active', true)
if (error) throw error
const redirect = values('--links')[0]
for (const w of workers) {
  let authId = w.auth_user_id
  if (!authId) {
    const user = await ensureUser({
      email: workerEmail(w.id), email_confirm: true, phone: w.phone, phone_confirm: true, app_metadata: { role: 'worker' },
    })
    authId = user.id
    await db.from('workers').update({ auth_user_id: authId }).eq('id', w.id)
  }
  let line = `worker ${w.name} (${w.phone}) login ready`
  if (redirect) {
    const { data, error: e } = await db.auth.admin.generateLink({ type: 'magiclink', email: workerEmail(w.id), options: { redirectTo: redirect } })
    line += e ? ` — link failed: ${e.message}` : `\n       sign-in link: ${data.properties.action_link}`
  }
  console.log(line)
}
