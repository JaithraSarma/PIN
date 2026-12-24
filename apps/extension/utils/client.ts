import type { PinDb } from '@pin/core/db'
import type { Pin, WatchKind } from '@pin/core/types'
import { browser } from 'wxt/browser'
import { askConsent } from './consent'
import type { Result, ShareResult, SharesResult, UiMessages } from './messages'
import { ALL_SITES, parseSite, sitePattern } from './sites'

/**
 * Everything Pin's own pages can do. Actions run in the background and answer with a reason when
 * they fail. Pages read pins and `readStatus` straight from Dexie.
 */

// Loaded when needed, so that the popup does not start with a schema library.
const loadBackup = () => import('@pin/core/backup')

function send<K extends keyof UiMessages>(
  type: K,
  request: UiMessages[K]['request'],
): Promise<UiMessages[K]['reply']> {
  return browser.runtime.sendMessage({ ...request, type })
}

async function act<K extends keyof UiMessages>(
  type: K,
  request: UiMessages[K]['request'],
): Promise<UiMessages[K]['reply'] | { ok: false; reason: string }> {
  try {
    return await send(type, request)
  } catch (error) {
    console.error(`Message ${type} got no answer`, error)
    return { ok: false, reason: 'Pin did not respond. Try again.' }
  }
}

/** Pins the text that is selected on the page or, when there is none, the page. */
export async function pinActiveTab(): Promise<Result> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined) return { ok: false, reason: 'There is no page to pin.' }
  return act('pin-tab', { tabId: tab.id })
}

/** Opening the popup is a click, which lets Pin into the page behind it. */
export async function highlightActiveTab(): Promise<void> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id !== undefined) await act('highlight-tab', { tabId: tab.id })
}

/**
 * For `search`. The first call downloads the model and can take long, so show keyword results
 * meanwhile. Null when there is no model, and then keywords are all there is.
 */
export async function embedQuery(query: string): Promise<Int8Array | null> {
  try {
    const vector = await send('embed', { texts: [query], kind: 'query' })
    return vector && Int8Array.from(vector)
  } catch (error) {
    console.error('Query got no vector', error)
    return null
  }
}

/** Call it when the user follows a pin's link. It helps to tune automatic capture. */
export function noteOpened(pinId: string): Promise<Result> {
  return act('pin-opened', { pinId })
}

/** The notice says so when the pin's public page could not be taken down yet. */
export function deletePin(pinId: string): Promise<Result> {
  return act('delete-pin', { pinId })
}

/** Removes one of the texts that the user selected on the page. */
export function removeSelection(pinId: string, text: string): Promise<Result> {
  return act('remove-selection', { pinId, text })
}

/**
 * Also arms a watch again after it fired. Call it directly in a click handler, with nothing awaited
 * before it: browsers show a permission prompt only then. The prompt may close the popup, so the
 * background finishes by itself, and `Status.watchRequests` shows how it went.
 */
export async function armWatch(
  pin: Pin,
  kind: WatchKind,
  dropPercent: number | null = null,
): Promise<Result> {
  const allowed =
    kind === 'event' || browser.permissions.request({ origins: [sitePattern(pin.url)] })
  const requested = act('request-watch', { pinId: pin.id, kind, dropPercent })
  if (await allowed) {
    const result = await requested
    return result.ok ? act('finish-watch', { pinId: pin.id }) : result
  }
  await requested
  await act('drop-watch-request', { pinId: pin.id })
  return { ok: false, reason: `Pin can only watch this page with access to ${pin.hostname}.` }
}

export function cancelWatch(pinId: string): Promise<Result> {
  return act('cancel-watch', { pinId })
}

/** Like `armWatch`, call it directly in a click handler. */
export async function startCapture(): Promise<Result> {
  const allowed = browser.permissions.request({ origins: ALL_SITES })
  const started = act('set-capture', { on: true })
  if (await allowed) {
    const result = await started
    // The first message may have arrived before the permission did.
    return result.ok ? act('set-capture', { on: true }) : result
  }
  await started
  await stopCapture()
  return { ok: false, reason: 'Automatic capture needs access to the sites you visit.' }
}

export function stopCapture(): Promise<Result> {
  return act('set-capture', { on: false })
}

/** Accepts addresses and bare names. Subdomains are included. */
export async function setBlockedSites(input: string[]): Promise<Result> {
  const sites: string[] = []
  for (const text of input) {
    const site = parseSite(text)
    if (!site) return { ok: false, reason: `"${text}" is not a website.` }
    if (!sites.includes(site)) sites.push(site)
  }
  return act('set-blocked-sites', { sites })
}

const NO_GROQ = { ok: false, reason: 'Groq needs your permission to receive page text.' } as const

/** Null removes the key. Like `armWatch`, call it directly in a click handler: Firefox may ask. */
export async function setGroqKey(key: string | null): Promise<Result> {
  if (key?.trim() && !(await askConsent('groq'))) return NO_GROQ
  return act('set-groq-key', { key: key?.trim() || null })
}

/** Uses the saved key again after consent was taken back. Call it directly in a click handler. */
export async function resumeGroq(): Promise<Result> {
  if (!(await askConsent('groq'))) return NO_GROQ
  return act('resume-groq', {})
}

const NO_CONSENT = { ok: false, reason: 'Sync needs your permission to send data.' } as const

/** Also starts sync again after consent was taken back. Call it directly in a click handler. */
export async function syncNow(): Promise<Result> {
  if (!(await askConsent('cloud'))) return NO_CONSENT
  return act('sync-now', {})
}

/** Sign-in step one: emails a code. Like `armWatch`, call it directly in a click handler. */
export async function sendCode(email: string): Promise<Result> {
  if (!(await askConsent('cloud'))) return NO_CONSENT
  return act('send-code', { email: email.trim() })
}

/** Step two. `Status.sync` then says `no-vault` (createVault), `locked` (unlockVault) or `synced`. */
export function signIn(email: string, code: string): Promise<Result> {
  return act('sign-in', { email: email.trim(), code })
}

export function createVault(passphrase: string): Promise<Result> {
  return act('create-vault', { passphrase })
}

export function unlockVault(passphrase: string): Promise<Result> {
  return act('unlock-vault', { passphrase })
}

export function signOut(): Promise<Result> {
  return act('sign-out', {})
}

/** Makes title, summary and URL public and gives the link. */
export function sharePin(pinId: string): Promise<ShareResult> {
  return act('share', { pinId })
}

export function unsharePin(pinId: string): Promise<Result> {
  return act('unshare', { pinId })
}

/** Every public page of the account, newest first, also those whose pin is gone. */
export function listShares(): Promise<SharesResult> {
  return act('list-shares', {})
}

/** Takes down a public page by its own id. */
export function removeShare(id: string): Promise<Result> {
  return act('remove-share', { shareId: id })
}

/** Downloads every pin as JSON. */
export async function exportPins(db: PinDb): Promise<Result> {
  return (await loadBackup()).downloadBackup(db)
}

/** Adds the pins of an export. Pages that are pinned already stay as they are. */
export async function importPins(db: PinDb, file: File): Promise<Result> {
  const result = await (await loadBackup()).importFile(db, file)
  if (result.ok) await act('pins-imported', {})
  return result
}

/** `everywhere` includes the cloud copy and shared pages, and changes nothing if that part fails. */
export function deleteEverything(where: 'everywhere' | 'this-device'): Promise<Result> {
  return act('delete-everything', { cloud: where === 'everywhere' })
}
