// Worker actions are saved on the phone first (IndexedDB) and sent when there
// is signal, so a clearance done in a no-signal lane is never lost.
import { opsSupabase } from '../../lib/opsSupabase'
import { outboxAll, outboxPut, outboxRemove } from '../../lib/outbox'
import { randomId } from '../../lib/randomId'

const BUCKET = 'report-photos'

export const queueKey = (workerId) => `worker:${workerId}`

export async function queuedJobs(workerId) {
  const jobs = await outboxAll()
  return jobs.filter((j) => j.code === queueKey(workerId)).sort((a, b) => a.id - b.id)
}

export function enqueue(job) {
  return outboxPut(job)
}

function rejection(error) {
  const msg = error?.message ?? ''
  if (msg.includes('proof_too_far')) return 'You look too far from this spot. Move closer and retry.'
  if (error?.code === '42501') return 'This spot is no longer on your list.'
  return "Couldn't save this one. Try again."
}

// 'sent' | 'retry' (no signal / server down) | { rejected: message }
async function send(job) {
  if (job.kind === 'clearance') {
    let url = job.photoUrl
    if (!url) {
      const path = `clearances/${randomId()}.${job.ext}`
      const { error } = await opsSupabase.storage.from(BUCKET).upload(path, job.blob, { contentType: job.type, upsert: false })
      if (error) {
        const status = Number(error.statusCode ?? error.status)
        return status >= 400 && status < 500 ? { rejected: "The photo couldn't be uploaded. Take it again." } : 'retry'
      }
      url = opsSupabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
      await outboxPut({ ...job, photoUrl: url }) // a retry must not upload twice
    }
    const { error } = await opsSupabase.from('clearances').insert({
      report_id: job.reportId,
      worker_id: job.workerId,
      after_photo_url: url,
      lat: job.lat,
      lng: job.lng,
      captured_at: job.capturedAt,
    })
    if (!error || error.message?.includes('already_cleared')) return 'sent'
    return error.code ? { rejected: rejection(error) } : 'retry'
  }

  const { error } = await opsSupabase
    .from('clearance_issues')
    .insert({ report_id: job.reportId, worker_id: job.workerId, reason: job.reason })
  if (!error) return 'sent'
  return error.code ? { rejected: rejection(error) } : 'retry'
}

// Sends what it can, oldest first; stops at the first "no signal".
// Calls onResult(job, result) for each job that finished either way.
let flushing = false
export async function flush(workerId, onResult) {
  if (flushing) return
  flushing = true
  try {
    for (const job of await queuedJobs(workerId)) {
      const result = await send(job)
      if (result === 'retry') break
      await outboxRemove(job.id)
      onResult(job, result)
    }
  } catch {
    // queue unreadable right now; the next attempt tries again
  } finally {
    flushing = false
  }
}
