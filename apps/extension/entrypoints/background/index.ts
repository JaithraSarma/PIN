import { PinDb, removeSelection } from '@pin/core/db'
import { browser } from 'wxt/browser'
import { defineBackground } from 'wxt/utils/define-background'
import { hasConsent } from '../../utils/consent'
import type { Result } from '../../utils/messages'
import { getSetting, setSetting } from '../../utils/settings'
import { applyCapture, considerPage, recordVisit } from './capture'
import { labelVisit, tidyCapture } from './capture-log'
import * as cloud from './cloud'
import { deleteEverything } from './delete-everything'
import { embed } from './embedder'
import { highlightTab } from './highlight'
import { keepAlive } from './keep-alive'
import { noteGroqConsent, PENDING_ALARM, processPending } from './pending'
import { type PinRequest, pinTab, reportPin } from './pin-tab'
import { removePin } from './remove-pin'
import { listen } from './router'
import * as watches from './watches'

const HOURLY_ALARM = 'hourly'
const SYNC_ALARM = 'sync'
const DONE: Result = { ok: true }
const CAPTURE_FAILED: Result = {
  ok: false,
  reason: 'The browser did not start automatic pinning. Try again.',
}

export default defineBackground(() => {
  const db = new PinDb()
  cloud.syncAfterChanges(db)

  // Every listener is added before anything is awaited, or the event that started the worker is lost.
  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    await browser.contextMenus.removeAll()
    browser.contextMenus.create({
      id: 'pin-page',
      title: 'Pin this page',
      contexts: ['page', 'link', 'image'],
    })
    browser.contextMenus.create({
      id: 'pin-selection',
      title: 'Pin selection',
      contexts: ['selection'],
    })
    if (reason === 'install') await browser.tabs.create({ url: '/onboarding.html' })
    await resume(db)
  })
  browser.runtime.onStartup.addListener(() => resume(db))

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (tab?.id === undefined) return
    const request: PinRequest =
      info.menuItemId === 'pin-selection'
        ? { source: 'selection', text: info.selectionText ?? '', frameId: info.frameId }
        : { source: 'page' }
    await reportPin(db, tab.id, await pinTab(db, tab.id, request), 'menu')
    await highlightTab(db, tab.id)
    await processPending(db)
  })

  browser.permissions.onAdded.addListener(async () => {
    await applyCapture(db)
    await watches.armRequested(db)
    await processPending(db)
  })
  browser.permissions.onRemoved.addListener(async () => {
    await applyCapture(db)
    await noteGroqConsent(db)
    // Without consent this sends nothing, but the settings then say at once that sync has stopped.
    if (!(await hasConsent('cloud'))) await cloud.sync(db)
  })
  browser.notifications.onClicked.addListener(watches.openFromNotification)

  browser.alarms.onAlarm.addListener(async ({ name }) => {
    if (name === PENDING_ALARM) await processPending(db)
    if (name === watches.ARMING_ALARM) await watches.armRequested(db)
    if (name === SYNC_ALARM || name === cloud.SYNC_SOON_ALARM) await syncAndProcess(db)
    if (name === HOURLY_ALARM) {
      // First, so that a watch cancelled on another device is not checked once more.
      await cloud.syncUnlessWaiting(db)
      await watches.checkWatches(db)
      await watches.armRequested(db)
      await tidyCapture(db, Date.now())
      await processPending(db)
    }
  })

  listen(
    {
      'pin-tab': async ({ tabId }) => {
        const result = await pinTab(db, tabId, { source: 'popup' })
        await reportPin(db, tabId, result, 'popup')
        inBackground(highlightTab(db, tabId))
        inBackground(processPending(db))
        return result
      },
      embed: async ({ texts, kind }) => {
        try {
          return Array.from(await keepAlive(() => embed(texts, kind)))
        } catch (error) {
          console.error('Text could not be embedded', error)
          return null
        }
      },
      'pin-opened': async ({ pinId }) => {
        await labelVisit(db, pinId, 'save')
        return DONE
      },
      'delete-pin': ({ pinId }) => removePin(db, pinId),
      'highlight-tab': async ({ tabId }) => {
        await highlightTab(db, tabId)
        return DONE
      },
      'remove-selection': async ({ pinId, text }) => {
        await removeSelection(db, pinId, text)
        inBackground(processPending(db))
        return DONE
      },
      'request-watch': async ({ pinId, kind, dropPercent }) => {
        await labelVisit(db, pinId, 'save')
        return watches.requestWatch(db, pinId, kind, dropPercent)
      },
      'finish-watch': ({ pinId }) => watches.finishWatch(db, pinId),
      'drop-watch-request': async ({ pinId }) => {
        await watches.dropRequest(db, pinId)
        return DONE
      },
      'cancel-watch': async ({ pinId }) => {
        await watches.cancelWatch(db, pinId)
        return DONE
      },
      'set-capture': async ({ on }) => {
        await setSetting(db, 'capture', on)
        await applyCapture(db)
        // Ok also means that it is still waiting for permission.
        return (await getSetting(db, 'captureState')) === 'failed' ? CAPTURE_FAILED : DONE
      },
      'set-blocked-sites': async ({ sites }) => {
        await setSetting(db, 'blockedSites', sites)
        await applyCapture(db)
        return DONE
      },
      'set-groq-key': async ({ key }) => {
        await db.settings.bulkDelete(['groqKey', 'groqBadKey', 'groqBackoff', 'groqNoConsent'])
        if (key) await setSetting(db, 'groqKey', key)
        inBackground(processPending(db))
        return DONE
      },
      'resume-groq': async () => {
        await noteGroqConsent(db)
        inBackground(processPending(db))
        return DONE
      },
      'pins-imported': async () => {
        inBackground(processPending(db))
        inBackground(cloud.sync(db))
        return DONE
      },
      'sync-now': async () => {
        const result = await cloud.sync(db)
        inBackground(processPending(db))
        return result
      },
      'send-code': ({ email }) => cloud.sendCode(db, email),
      'sign-in': ({ email, code }) => cloud.signIn(db, email, code),
      'create-vault': ({ passphrase }) => cloud.openVaultWith(db, passphrase, 'create'),
      'unlock-vault': ({ passphrase }) => cloud.openVaultWith(db, passphrase, 'unlock'),
      'sign-out': () => cloud.signOut(db),
      share: ({ pinId }) => cloud.share(db, pinId),
      unshare: ({ pinId }) => cloud.unshare(db, pinId),
      'list-shares': () => cloud.listShares(db),
      'remove-share': ({ shareId }) => cloud.removeShare(db, shareId),
      'delete-everything': ({ cloud: alsoCloud }) => deleteEverything(db, alsoCloud),
    },
    {
      visit: async ({ url }, tabId) => {
        const isAllowed = await recordVisit(db, url, Date.now())
        if (isAllowed) inBackground(highlightTab(db, tabId))
        return isAllowed
      },
      'page-report': async (report) => {
        const outcome = await considerPage(db, report, Date.now())
        if (outcome === 'pinned') inBackground(processPending(db))
        return outcome !== 'refused'
      },
    },
  )

  inBackground(ensureAlarms())
})

/** For work that nobody waits for. A stopped worker finds it again in the database. */
function inBackground(work: Promise<unknown>): void {
  work.catch((error) => console.error('Background work failed', error))
}

/** Firefox drops alarms on restart. Creating one that exists would start its period again. */
async function ensureAlarms(): Promise<void> {
  if (!(await browser.alarms.get(HOURLY_ALARM))) {
    await browser.alarms.create(HOURLY_ALARM, { delayInMinutes: 1, periodInMinutes: 60 })
  }
  if (!(await browser.alarms.get(SYNC_ALARM))) {
    await browser.alarms.create(SYNC_ALARM, { delayInMinutes: 30, periodInMinutes: 30 })
  }
}

/** An update removes registered scripts, and a restart may have cut anything short. */
async function resume(db: PinDb): Promise<void> {
  await applyCapture(db)
  await watches.armRequested(db)
  await processPending(db)
}

async function syncAndProcess(db: PinDb): Promise<void> {
  await cloud.syncUnlessWaiting(db)
  await processPending(db)
}
