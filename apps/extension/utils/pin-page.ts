import { browser } from 'wxt/browser'

/** Where a click on a notification leads: Pin's own page, showing one pin. */
export function pinPage(pinId: string): string {
  return `${browser.runtime.getURL('/popup.html')}#pin=${pinId}`
}

export function pinIdFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('pin')
}
