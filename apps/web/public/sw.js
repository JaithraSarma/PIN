// Lets Pin open without a connection. It keeps the pages and files of the app itself. It never
// touches requests to other hosts, such as Supabase, and never keeps a public page.

const CACHE = `pin-${new URL(location.href).searchParams.get('v')}`
const PAGES = ['/', '/settings', '/privacy']
const PATIENCE_MS = 5000

self.addEventListener('install', (event) => {
  event.waitUntil(keepApp().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(dropOldCaches().then(() => self.clients.claim()))
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const { origin, pathname } = new URL(request.url)
  if (request.method !== 'GET' || origin !== location.origin) return
  if (request.mode === 'navigate') {
    if (PAGES.includes(pathname)) event.respondWith(openPage(request, pathname))
  } else if (pathname.startsWith('/_next/static/')) {
    event.respondWith(openFile(request))
  }
})

/**
 * The pages are the same for everyone, so they can be kept. Each is kept together with its
 * Content-Security-Policy header, so the nonce in one still fits the other.
 */
async function keepApp() {
  const cache = await caches.open(CACHE)
  const files = new Set()
  for (const path of PAGES) {
    const response = await fetch(path, { cache: 'reload' })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    await cache.put(path, response.clone())
    for (const [file] of (await response.text()).matchAll(/\/_next\/static\/[\w./~-]+/g)) {
      files.add(file)
    }
  }
  for (const file of files) {
    const response = await fetch(file)
    if (!response.ok) throw new Error(`${file} answered ${response.status}`)
    await cache.put(file, response.clone())
    if (!file.endsWith('.css')) continue
    for (const [, font] of (await response.text()).matchAll(/url\(["']?([^"')]+\.woff2)/g)) {
      await cache.add(new URL(font, response.url))
    }
  }
}

/** Only our own: the search model is in another cache of the same site. */
async function dropOldCaches() {
  const names = await caches.keys()
  const old = names.filter((name) => name.startsWith('pin-') && name !== CACHE)
  await Promise.all(old.map((name) => caches.delete(name)))
}

/** The newest version if it arrives soon and is not an error, otherwise the one that was kept. */
async function openPage(request, path) {
  const kept = await caches.match(path, { cacheName: CACHE, ignoreVary: true })
  if (!kept) return fetch(request)
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, kept))
  const fresh = fetch(request).then(
    (response) => (response.ok ? response : kept),
    () => kept,
  )
  return Promise.race([fresh, late])
}

/** The names of these files change with their content. */
async function openFile(request) {
  const cache = await caches.open(CACHE)
  const kept = await cache.match(request, { ignoreVary: true })
  if (kept) return kept
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}
