import { browser } from 'wxt/browser'

/**
 * Chrome stops a service worker after 30 seconds without an extension event or API call. Waiting for
 * a download, a shop or a model does not count, so work that may take longer runs in here.
 */
export async function keepAlive<T>(work: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => browser.runtime.getPlatformInfo(), 20_000)
  try {
    return await work()
  } finally {
    clearInterval(timer)
  }
}
