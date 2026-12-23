import { extractPage } from '@pin/core/extract'
import { cleanUrl, isPrivatePage } from '@pin/core/privacy'
import type { PageExtract } from '@pin/core/types'
import { browser } from 'wxt/browser'
import type { PageReport, SiteMessages } from '../../utils/messages'
import { clickMeaning, pageFacts, showsPasswordField } from './page-facts'

const ATTENTION_MS = 60_000
const READ_AFTER_SECONDS = 20

/** One address in one tab. A single-page app goes through many of these without a page load. */
interface View {
  id: number
  url: string
  announced: boolean
  activeSeconds: number
  reportedAt: number
  scrollDepth: number
  selections: number
  copies: number
  addedToCart: boolean
  setPriceAlert: boolean
  read: { page: PageExtract; facts: ReturnType<typeof pageFacts> } | null
}

function newView(announced: boolean): View {
  return {
    // Unique across tabs, and rising, so that the oldest log rows can be found.
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    url: cleanUrl(location.href),
    announced,
    activeSeconds: 0,
    reportedAt: 0,
    scrollDepth: 0,
    selections: 0,
    copies: 0,
    addedToCart: false,
    setPriceAlert: false,
    read: null,
  }
}

/** Measures attention to the page. Nothing is read before 20 active seconds, or on private pages. */
export function watchPage(): void {
  const listeners = new AbortController()
  const { signal } = listeners
  const timer = setInterval(tick, 1000)
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  let url = location.href
  let lastInput = Date.now()
  let lastSelection = ''
  // A reload is not a return visit. Null means that this address must not be watched.
  let view = isPrivatePage(url) ? null : newView(navigation?.type === 'reload')

  const listen = (target: EventTarget, names: string[], handler: (event: Event) => void) => {
    for (const name of names) {
      const onEvent = (event: Event) => {
        // Pages can dispatch events too, to look read or to get themselves pinned.
        if (event.isTrusted) handler(event)
      }
      target.addEventListener(name, onEvent, { signal, capture: true, passive: true })
    }
  }
  listen(window, ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchmove'], () => {
    lastInput = Date.now()
  })
  listen(document, ['scroll'], noteScroll)
  listen(document, ['pointerup', 'keyup'], noteSelection)
  listen(document, ['copy'], () => {
    if (view) view.copies++
  })
  listen(document, ['click'], (event) => {
    if (!view) return
    const meaning = clickMeaning(event.target)
    if (meaning === 'cart') view.addedToCart = true
    if (meaning === 'price-alert') view.setPriceAlert = true
  })
  listen(document, ['visibilitychange'], () => {
    if (document.hidden) leave()
  })
  listen(window, ['pagehide'], leave)

  function stop(): void {
    clearInterval(timer)
    listeners.abort()
    view = null
  }

  async function send<K extends keyof SiteMessages>(
    type: K,
    request: SiteMessages[K]['request'],
  ): Promise<void> {
    // Without an id, Pin was updated or removed while this page was open.
    let goOn = Boolean(browser.runtime?.id)
    try {
      if (goOn) goOn = await browser.runtime.sendMessage({ ...request, type })
    } catch (error) {
      console.debug('Pin is not listening', error)
      goOn = false
    }
    if (!goOn) stop()
  }

  function followRoute(): void {
    if (location.href === url) return
    url = location.href
    if (!isPrivatePage(url) && view?.url === cleanUrl(url)) return
    report()
    view = isPrivatePage(url) ? null : newView(false)
  }

  function tick(): void {
    followRoute()
    if (!view || document.hidden) return
    if (!view.announced) {
      if (showsPasswordField(document)) {
        view = null
        return
      }
      view.announced = true
      void send('visit', { url: location.href })
    }
    if (document.hasFocus() && (Date.now() - lastInput < ATTENTION_MS || isWatchingVideo())) {
      view.activeSeconds++
    }
    if (view.activeSeconds === READ_AFTER_SECONDS && !view.read) {
      const current = view
      requestIdleCallback(() => read(current), { timeout: 5000 })
    }
  }

  function read(current: View): void {
    followRoute()
    if (view !== current || current.read) return
    if (showsPasswordField(document)) {
      view = null
      return
    }
    const page = extractPage(document, location.href)
    // The user did not ask for this, so what they had selected is not Pin's business.
    current.read = { page: { ...page, selection: null }, facts: pageFacts(document) }
  }

  function leave(): void {
    followRoute()
    if (view?.read && showsPasswordField(document)) view = null
    report()
  }

  function report(): void {
    if (!view?.read || view.reportedAt === view.activeSeconds) return
    view.reportedAt = view.activeSeconds
    const { page, facts } = view.read
    const { activeSeconds, scrollDepth, selections, copies, addedToCart, setPriceAlert } = view
    const message: PageReport = {
      viewId: view.id,
      page,
      signals: {
        ...facts,
        activeSeconds,
        scrollDepth,
        selections,
        copies,
        addedToCart,
        setPriceAlert,
        wordCount: page.wordCount,
        priceMinor: page.product?.priceMinor ?? null,
        currency: page.product?.currency ?? null,
        hasPasswordField: false, // Such a page never gets this far.
      },
    }
    void send('page-report', message)
  }

  function noteScroll(): void {
    if (!view) return
    const root = document.documentElement
    const distance = root.scrollHeight - innerHeight
    if (distance > 0) view.scrollDepth = Math.max(view.scrollDepth, Math.min(1, scrollY / distance))
  }

  function noteSelection(): void {
    const text = getSelection()?.toString().trim() ?? ''
    if (view && text && text !== lastSelection) view.selections++
    lastSelection = text
  }
}

/** Watching needs no input. A silent clip that plays by itself is not being watched. */
function isWatchingVideo(): boolean {
  return [...document.querySelectorAll('video')].some((video) => !video.paused && !video.muted)
}
