/** Keeps the app for use without a connection. Not for visitors of a public page. */
export function keepForOffline(): void {
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
  navigator.serviceWorker
    .register(`/sw.js?v=${process.env.PIN_BUILD_ID}`)
    .catch((error) => console.warn('Pin will not open offline', error))
}
