// Sends workers' web push notifications. Called by the database (pg_net):
//   { type: 'digest' }                  — the morning digest (pg_cron)
//   { type: 'severe', report_id }       — a Severe or Critical report was just made
// Authenticated by a shared secret header, not a user token.
// Each worker gets at most one digest a day and one push per severe report
// (push_log); dead subscriptions are removed.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import webpush from 'npm:web-push@3.6.7'
import { json } from '../_shared/cors.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const DISPATCH_SECRET = Deno.env.get('PUSH_DISPATCH_SECRET') ?? ''
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'https://localhost'

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

function indiaDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

// Records the push first; false if this worker already got this one.
async function claim(workerId: string, kind: 'digest' | 'severe', ref: string) {
  const { error } = await db.from('push_log').insert({ worker_id: workerId, kind, ref })
  return !error
}

async function sendTo(workerId: string, payload: Record<string, unknown>) {
  const { data: subs } = await db.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('worker_id', workerId)
  let sent = 0
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 6 },
      )
      sent++
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id)
    }
  }
  return sent
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (!DISPATCH_SECRET || req.headers.get('x-dispatch-secret') !== DISPATCH_SECRET) {
    return json({ error: 'forbidden' }, 403)
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: 'vapid_not_configured' }, 500)
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE)

  const body = await req.json().catch(() => ({}))

  if (body.type === 'digest') {
    const day = indiaDate()
    const { data: targets, error } = await db.rpc('push_digest_targets')
    if (error) return json({ error: error.message }, 500)
    let workers = 0
    for (const t of targets ?? []) {
      if (!t.open_count || !(await claim(t.worker_id, 'digest', day))) continue
      const n = t.open_count
      workers += (await sendTo(t.worker_id, {
        title: 'Today',
        body: `${n} ${n === 1 ? 'spot' : 'spots'} in your area today.`,
        url: '/work/',
        tag: `digest-${day}`,
      })) > 0 ? 1 : 0
    }
    return json({ ok: true, type: 'digest', workers })
  }

  if (body.type === 'severe' && typeof body.report_id === 'string') {
    const { data: report } = await db
      .from('reports')
      .select('id, severity, landmark, area_name')
      .eq('id', body.report_id)
      .maybeSingle()
    if (!report || ![3, 4].includes(report.severity)) return json({ ok: true, skipped: 'not_severe' })
    const severityLabel = report.severity === 4 ? 'Critical' : 'Severe'
    const place = report.landmark || report.area_name || 'a spot in your area'
    const { data: targets } = await db.rpc('push_severe_targets', { p_report_id: report.id })
    let workers = 0
    for (const t of targets ?? []) {
      if (!(await claim(t.worker_id, 'severe', report.id))) continue
      workers += (await sendTo(t.worker_id, {
        title: `${severityLabel} spot`,
        body: `${severityLabel} spot reported at ${place}.`,
        url: '/work/',
        tag: `severe-${report.id}`,
      })) > 0 ? 1 : 0
    }
    return json({ ok: true, type: 'severe', workers })
  }

  return json({ error: 'unknown_type' }, 400)
})
