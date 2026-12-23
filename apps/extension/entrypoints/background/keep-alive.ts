import { browser } from 'wxt/browser'

const PING_MS = 20_000
const LIMIT_MS = 5 * 60_000

/**
 * Chrome stops a service worker after 30 seconds without an extension event or API call. Waiting for
 * a download, a shop or a model does not count, so work that may take longer runs in here.
 *
 * Only for five minutes: a download that hangs would otherwise keep the worker up, and all later work
 * waiting, for good. Once Chrome has stopped the worker, the pending alarm starts the work again.
 */
export async function keepAlive<T>(work: () => Promise<T>): Promise<T> {
  const ping = setInterval(() => browser.runtime.getPlatformInfo(), PING_MS)
  const limit = setTimeout(() => clearInterval(ping), LIMIT_MS)
  try {
    return await work()
  } finally {
    clearInterval(ping)
    clearTimeout(limit)
  }
}
