import { type Cloud, createCloud } from '@pin/core/cloud'
import { deletePin, type PinDb } from '@pin/core/db'
import { browser } from 'wxt/browser'
import { hasConsent } from '../../utils/consent'
import type { Result, ShareResult, SharesResult } from '../../utils/messages'
import { getSetting } from '../../utils/settings'
import { keepAlive } from './keep-alive'

export const SYNC_SOON_ALARM = 'sync-soon'

const {
  WXT_SUPABASE_URL: supabaseUrl,
  WXT_SUPABASE_ANON_KEY: anonKey,
  WXT_WEB_URL: webUrl,
} = import.meta.env as Record<string, string | undefined>

const NO_SYNC = { ok: false, reason: 'Sync is not available in this build.' } as const
const NO_SHARING = { ok: false, reason: 'Sharing is not available in this build.' } as const

let cloud: Cloud | null = null

/** The only client in the extension. Two would compete for the same session. */
function connect(db: PinDb): Cloud | null {
  if (!supabaseUrl || !anonKey) return null
  cloud ??= createCloud(db, {
    supabaseUrl,
    anonKey,
    webUrl: webUrl ?? '',
    hasConsent: () => hasConsent('cloud'),
    onSyncFailed: (retryAt) => browser.alarms.create(SYNC_SOON_ALARM, { when: retryAt }),
  })
  return cloud
}

/** For alarms. Leaves the server alone for a while after a failure. */
export async function syncUnlessWaiting(db: PinDb): Promise<void> {
  const status = await getSetting(db, 'syncStatus')
  if (status?.state === 'failed' && status.retryAt > Date.now()) {
    // A change since then has moved the one alarm that was set for the retry.
    await browser.alarms.create(SYNC_SOON_ALARM, { when: status.retryAt })
    return
  }
  await sync(db)
}

/** Never throws: the outcome is in the settings, where every page can see it. */
export async function sync(db: PinDb): Promise<Result> {
  const cloud = connect(db)
  return cloud ? keepAlive(cloud.sync) : NO_SYNC
}

/** Every change ends up in the outbox. Half a minute lets a burst of them go together. */
export function syncAfterChanges(db: PinDb): void {
  if (!supabaseUrl || !anonKey) return
  const schedule = () => {
    browser.alarms.create(SYNC_SOON_ALARM, { delayInMinutes: 0.5 })
  }
  db.outbox.hook('creating', schedule)
  db.outbox.hook('updating', schedule)
}

export async function sendCode(db: PinDb, email: string): Promise<Result> {
  return connect(db)?.sendCode(email) ?? NO_SYNC
}

export async function signIn(db: PinDb, email: string, code: string): Promise<Result> {
  const cloud = connect(db)
  return cloud ? keepAlive(() => cloud.signIn(email, code)) : NO_SYNC
}

export async function signOut(db: PinDb): Promise<Result> {
  return connect(db)?.signOut() ?? NO_SYNC
}

export async function openVaultWith(
  db: PinDb,
  passphrase: string,
  how: 'create' | 'unlock',
): Promise<Result> {
  const cloud = connect(db)
  if (!cloud) return NO_SYNC
  const open = how === 'create' ? cloud.createVault : cloud.unlockVault
  return keepAlive(() => open(passphrase))
}

export async function share(db: PinDb, pinId: string): Promise<ShareResult> {
  const cloud = webUrl ? connect(db) : null
  return cloud?.share(pinId) ?? NO_SHARING
}

export async function unshare(db: PinDb, pinId: string): Promise<Result> {
  return connect(db)?.unshare(pinId) ?? NO_SHARING
}

export async function listShares(db: PinDb): Promise<SharesResult> {
  return connect(db)?.listShares() ?? NO_SHARING
}

export async function removeShare(db: PinDb, shareId: string): Promise<Result> {
  return connect(db)?.removeShare(shareId) ?? NO_SHARING
}

/** With its public page, if it has one. */
export async function deletePinAndPage(db: PinDb, pinId: string): Promise<Result> {
  const cloud = connect(db)
  if (cloud) return cloud.deletePin(pinId)
  await deletePin(db, pinId)
  return { ok: true }
}

export async function deleteCloudCopy(db: PinDb): Promise<Result> {
  return connect(db)?.deleteCloudCopy() ?? { ok: true }
}
