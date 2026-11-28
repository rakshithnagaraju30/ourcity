// Worker app service worker (scope /work/).
//  - offline: the app shell and its files are kept, so the Today screen opens
//    with no signal (data comes from the page's own cache and queue)
//  - push: shows the morning digest and severe-spot alerts
const CACHE = 'our-city-work-v1'
const SHELL = '/work/'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

// Same-origin GETs: network first (fresh code and data), cache as fallback.
// Other origins (Supabase API, photos, maps) go straight to the network.
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(req, copy))
        }
        return res
      })
      .catch(async () => (await caches.match(req)) ?? (req.mode === 'navigate' ? caches.match(SHELL) : Response.error())),
  )
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data?.text() }
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Our City', {
      body: data.body || '',
      tag: data.tag,
      icon: '/work/icon-192.png',
      badge: '/work/icon-192.png',
      data: { url: data.url || '/work/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = event.notification.data?.url || '/work/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => w.url.includes('/work/'))
      return open ? open.focus() : self.clients.openWindow(target)
    }),
  )
})
