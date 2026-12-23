import { createEmbed, type Embed } from '@pin/core/search/embed'
import { browser } from 'wxt/browser'

const embedHere = createEmbed(browser.runtime.getURL('/ort-wasm-simd-threaded.wasm'))

/** Chrome stops a service worker after 30 idle seconds, and a download does not count as activity. */
export const embed: Embed = async (texts, kind) => {
  const keepAlive = setInterval(() => browser.runtime.getPlatformInfo(), 20_000)
  try {
    return await embedHere(texts, kind)
  } finally {
    clearInterval(keepAlive)
  }
}
