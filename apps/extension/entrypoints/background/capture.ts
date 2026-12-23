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
    if (!active) await setSetting(db, 'captureActive', false)
    const registered = await browser.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })
    if (registered.length > 0) {
      await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] })
    }
    if (!active) return
    const blocked = (await getSetting(db, 'blockedSites')) ?? []
    await browser.scripting.registerContentScripts([
      {
        id: SCRIPT_ID,
        js: ['capture.js'],
        matches: ALL_SITES,
        excludeMatches: blocked.map((site) => `*://*.${site}/*`),
        runAt: 'document_idle',
      },
    ])
    await setSetting(db, 'captureActive', true)
  }
  // One at a time, or a pause could be undone by an earlier call that finishes later.
  applying = applying.then(apply, apply)
  return applying
}

async function mayRead(db: PinDb, url: string): Promise<boolean> {
  if (!(await getSetting(db, 'capture')) || !(await getSetting(db, 'captureActive'))) return false
  return !isPrivatePage(url) && !isBlocked(url, (await getSetting(db, 'blockedSites')) ?? [])
}

export async function recordVisit(db: PinDb, url: string, now: number): Promise<boolean> {
  if (!(await mayRead(db, url))) return false
  const urlHash = await hashUrl(cleanUrl(url))
  await db.transaction('rw', db.visits, async () => {
    const times = (await db.visits.get(urlHash))?.times ?? []
    await db.visits.put({ urlHash, times: [...times.filter((time) => time > now - WEEK), now] })
  })
  return true
}

/** Scores a page the user has just left and pins it if it is worth it. */
export async function considerPage(
  db: PinDb,
  report: PageReport,
  now: number,
): Promise<'refused' | 'passed' | 'pinned'> {
  const { viewId, signals, page } = report
  if (!(await mayRead(db, page.url))) return 'refused'
  const urlHash = await hashUrl(cleanUrl(page.url))
  const times = (await db.visits.get(urlHash))?.times ?? []
  const visits7d = Math.max(1, times.filter((time) => time > now - WEEK).length)
  const scored = { ...signals, url: page.url, visits7d }
  if (!isCandidate(scored)) return 'passed'

  const { pin, score, features, reasons } = scoreCapture(scored)
  const draft = await newPin(db, page, {
    source: 'auto',
    selection: null,
    why: { score, reasons },
  })
  const outcome = await db.transaction(
    'rw',
    [db.pins, db.outbox, db.tombstones, db.dismissed],
    async () => {
      // A page that is pinned already, or that the user threw out, is not up for a decision.
      if (await db.pins.get({ url: draft.url })) return 'known'
      if (await db.dismissed.get(urlHash)) return 'known'
      return pin ? savePin(db, draft) : 'passed'
    },
  )
  if (outcome === 'known') return 'passed'
  await logVisit(db, { viewId, features, score }, outcome === 'passed' ? urlHash : outcome.id)
  return outcome === 'passed' ? 'passed' : 'pinned'
}
