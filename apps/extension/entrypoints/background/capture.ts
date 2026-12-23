import { isCandidate, scoreCapture } from '@pin/core/capture'
import { hashUrl, type PinDb, savePin } from '@pin/core/db'
import { cleanUrl, isPrivatePage } from '@pin/core/privacy'
import { browser } from 'wxt/browser'
import type { PageReport } from '../../utils/messages'
import { getSetting, setSetting } from '../../utils/settings'
import { ALL_SITES, isBlocked } from '../../utils/sites'
import { logVisit, WEEK } from './capture-log'
import { newPin } from './new-pin'

const SCRIPT_ID = 'capture'

let applying: Promise<void> = Promise.resolve()

/** Registers the capture script when the user wants it and the browser allows it, else removes it. */
export function applyCapture(db: PinDb): Promise<void> {
  const apply = async () => {
    const wanted = (await getSetting(db, 'capture')) === true
    const active = wanted && (await browser.permissions.contains({ origins: ALL_SITES }))
    // First, so that reports from open tabs are refused even if the worker stops here.
    if (!wanted) await db.settings.delete('captureState')
    else if (!active) await setSetting(db, 'captureState', 'needs-permission')
    const registered = await browser.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })
    if (registered.length > 0) {
      await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] })
    }
    if (!active) return
    const blocked = (await getSetting(db, 'blockedSites')) ?? []
    try {
      await browser.scripting.registerContentScripts([
        {
          id: SCRIPT_ID,
          js: ['capture.js'],
          matches: ALL_SITES,
          excludeMatches: blocked.map((site) => `*://*.${site}/*`),
          runAt: 'document_idle',
        },
      ])
      await setSetting(db, 'captureState', 'on')
    } catch (error) {
      console.error('The capture script could not be registered', error)
      await setSetting(db, 'captureState', 'failed')
    }
  }
  // One at a time, or a pause could be undone by an earlier call that finishes later.
  applying = applying.then(apply, apply)
  return applying
}

/**
 * Asked in the transaction that stores something about the page. A pause, a blocked site or "Delete
 * everything" then comes before all of it or after all of it, never in between.
 */
async function mayRead(db: PinDb, url: string): Promise<boolean> {
  if (!(await getSetting(db, 'capture'))) return false
  if ((await getSetting(db, 'captureState')) !== 'on') return false
  return !isPrivatePage(url) && !isBlocked(url, (await getSetting(db, 'blockedSites')) ?? [])
}

export async function recordVisit(db: PinDb, url: string, now: number): Promise<boolean> {
  const urlHash = await hashUrl(cleanUrl(url))
  return db.transaction('rw', db.visits, db.settings, async () => {
    if (!(await mayRead(db, url))) return false
    const times = (await db.visits.get(urlHash))?.times ?? []
    await db.visits.put({ urlHash, times: [...times.filter((time) => time > now - WEEK), now] })
    return true
  })
}

/** Scores a page the user has just left and pins it if it is worth it. */
export async function considerPage(
  db: PinDb,
  report: PageReport,
  now: number,
): Promise<'refused' | 'passed' | 'pinned'> {
  const { viewId, signals, page } = report
  const url = cleanUrl(page.url)
  const urlHash = await hashUrl(url)
  const tables = [
    db.pins,
    db.outbox,
    db.tombstones,
    db.dismissed,
    db.visits,
    db.captureLog,
    db.settings,
  ]
  return db.transaction('rw', tables, async () => {
    if (!(await mayRead(db, page.url))) return 'refused'
    // A page that is pinned already, or that the user threw out, is not up for a decision.
    if (await db.pins.get({ url })) return 'passed'
    if (await db.dismissed.get(urlHash)) return 'passed'

    const times = (await db.visits.get(urlHash))?.times ?? []
    const visits7d = Math.max(1, times.filter((time) => time > now - WEEK).length)
    const scored = { ...signals, url: page.url, visits7d }
    if (!isCandidate(scored)) return 'passed'
    const { pin, score, features, reasons } = scoreCapture(scored)
    const visit = { viewId, features, score }
    if (!pin) {
      await logVisit(db, visit, urlHash)
      return 'passed'
    }
    const why = { score, reasons }
    const saved = await savePin(
      db,
      await newPin(db, page, { source: 'auto', selection: null, why }),
    )
    await logVisit(db, visit, saved.id)
    return 'pinned'
  })
}
