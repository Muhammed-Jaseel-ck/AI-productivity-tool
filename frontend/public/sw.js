const CACHE_NAME = 'ai-hub-shell-v11'
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  // Never intercept API calls or cross-origin backend SSE streams
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api')) {
    return
  }

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone))
          return response
        }
        // If Render returns a 502/503 boot page on app open, serve cached shell while UI wakes server
        if (request.mode === 'navigate' && response.status >= 500) {
          const cachedShell = await caches.match('/index.html')
          if (cachedShell) return cachedShell
        }
        return response
      })
      .catch(async () => {
        const cached = await caches.match(request)
        if (cached) return cached
        if (request.mode === 'navigate') {
          return caches.match('/index.html')
        }
        return Response.error()
      })
  )
})
