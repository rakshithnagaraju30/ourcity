// Home-screen install + offline shell + web push for the worker app.
// Scoped to /work/ so the public map is never controlled by this worker.
import { opsSupabase } from '../../lib/opsSupabase'

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY

export function installManifest() {
  if (document.querySelector('link[rel="manifest"]')) return
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = '/work/manifest.webmanifest'
  document.head.append(link)
  const theme = document.createElement('meta')
  theme.name = 'theme-color'
  theme.content = '#171717'
  document.head.append(theme)
  document.title = 'Our City — Work'
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null
  try {
    return await navigator.serviceWorker.register('/work/sw.js', { scope: '/work/' })
  } catch {
    return null
  }
}

export function pushSupported() {
  return Boolean(VAPID_PUBLIC_KEY) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

// Asks once (from a tap), subscribes, and stores the subscription for this worker.
// Resolves 'on' | 'denied' | 'failed'.
export async function turnOnAlerts(workerId) {
  if (!pushSupported()) return 'failed'
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return 'denied'
  try {
    const reg = await navigator.serviceWorker.ready
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) }))
    const json = sub.toJSON()
    const { error } = await opsSupabase.from('push_subscriptions').insert({
      worker_id: workerId,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    })
    if (error && error.code !== '23505') return 'failed' // 23505: already saved
    return 'on'
  } catch {
    return 'failed'
  }
}
