import type { PinDb } from '@pin/core/db'
import {
  authStorage,
  createShare,
  createVault,
  deleteCloudAccount,
  deleteShare,
  deleteShareById,
  getShare,
  listShares as listOwnShares,
  MIN_PASSPHRASE_LENGTH,
  type OwnShare,
  ShareLimitError,
  syncOnce,
  unlockVault,
  VaultError,
  type VaultProblem,
} from '@pin/core/sync'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { browser } from 'wxt/browser'
import { hasConsent } from '../../utils/consent'
import type { Result, ShareResult, SharesResult } from '../../utils/messages'
import { getSetting, setSetting } from '../../utils/settings'
import { keepAlive } from './keep-alive'

export const SYNC_SOON_ALARM = 'sync-soon'

const {
  WXT_SUPABASE_URL: supabaseUrl,
  WXT_SUPABASE_ANON_KEY: anonKey,
  WXT_WEB_URL: webUrl,
} = import.meta.env as Record<string, string | undefined>
const TIMEOUT_MS = 30_000

const NO_SYNC = { ok: false, reason: 'Sync is not available in this build.' } as const
const NO_SHARING = { ok: false, reason: 'Sharing is not available in this build.' } as const
const SIGNED_OUT = { ok: false, reason: 'Sign in first.' } as const
const NO_CONSENT = {
  ok: false,
  reason: 'Sync needs your permission to send data. Sign in again to give it.',
} as const
const TOO_MANY_SHARES =
  'You have 100 shared pages, which is the most one account can have. Stop sharing one first.'
const FULL = 'Your cloud storage is full. Some pins are only on this device.'
const OFFLINE = 'The cloud could not be reached. Try again.'

const VAULT_PROBLEMS: Record<VaultProblem, string> = {
  'weak-passphrase': `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`,
  'wrong-passphrase': 'This is not the right passphrase.',
  exists: 'This account already has a passphrase. Enter that one.',
  missing: 'This account has no passphrase yet. Choose one.',
  'too-new': 'Update Pin on this device first.',
}

let client: SupabaseClient | null = null

/** The only client in the extension. Two would compete for the same session. */
function connect(db: PinDb): SupabaseClient | null {
  if (!supabaseUrl || !anonKey) return null
  client ??= createClient(supabaseUrl, anonKey, {
    auth: {
      storage: authStorage(db),
      // A worker sleeps through timers. The session is renewed when it is next used.
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) =>
        fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
    },
  })
  return client
}

async function attempt(action: () => Promise<unknown>): Promise<Result> {
  try {
    await action()
    return { ok: true }
  } catch (error) {
    if (error instanceof VaultError) return { ok: false, reason: VAULT_PROBLEMS[error.reason] }
    if (error instanceof ShareLimitError) return { ok: false, reason: TOO_MANY_SHARES }
    console.error('Cloud request failed', error)
    return { ok: false, reason: OFFLINE }
  }
}

let syncing: Promise<Result> | null = null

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
export function sync(db: PinDb): Promise<Result> {
  syncing ??= keepAlive(() => runSync(db)).finally(() => {
    syncing = null
  })
  return syncing
}

async function runSync(db: PinDb): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return NO_SYNC
  if (!(await hasConsent('cloud'))) return NO_CONSENT
  try {
    await deleteOrphanShares(supabase, db)
    const result = await syncOnce(supabase, db)
    await setSetting(db, 'syncStatus', { ...result, at: Date.now() })
    return result.state === 'synced' && result.full ? { ok: true, notice: FULL } : { ok: true }
  } catch (error) {
    console.warn('Sync failed', error)
    const previous = await getSetting(db, 'syncStatus')
    const failures = previous?.state === 'failed' ? previous.failures + 1 : 1
    const retryAt = Date.now() + Math.min(2 ** (failures - 1), 30) * 60_000
    await setSetting(db, 'syncStatus', { state: 'failed', at: Date.now(), failures, retryAt })
    await browser.alarms.create(SYNC_SOON_ALARM, { when: retryAt })
    return { ok: false, reason: OFFLINE }
  }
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
  const supabase = connect(db)
  if (!supabase) return NO_SYNC
  const { error } = await supabase.auth.signInWithOtp({ email })
  if (!error) return { ok: true }
  console.warn('Code was not sent', error)
  if (error.status === 429) return { ok: false, reason: 'Wait a minute before you ask again.' }
  return { ok: false, reason: 'The code could not be sent. Check the address and try again.' }
}

export async function signIn(db: PinDb, email: string, code: string): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return NO_SYNC
  const { error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: 'email' })
  if (error) {
    console.warn('Sign-in failed', error)
    return { ok: false, reason: 'This code is wrong or too old.' }
  }
  await setSetting(db, 'syncEmail', email)
  return sync(db)
}

export async function signOut(db: PinDb): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return NO_SYNC
  // Signs out here even when the server cannot be told.
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) console.warn('The server was not told about the sign-out', error)
  await db.settings.delete('syncEmail')
  await setSetting(db, 'syncStatus', { state: 'signed-out', at: Date.now() })
  return { ok: true }
}

export async function openVaultWith(
  db: PinDb,
  passphrase: string,
  how: 'create' | 'unlock',
): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return NO_SYNC
  const open = how === 'create' ? createVault : unlockVault
  const result = await attempt(() => open(supabase, db, passphrase))
  return result.ok ? sync(db) : result
}

async function isSignedIn(supabase: SupabaseClient): Promise<boolean> {
  return (await supabase.auth.getSession()).data.session !== null
}

export async function share(db: PinDb, pinId: string): Promise<ShareResult> {
  const supabase = connect(db)
  if (!supabase || !webUrl) return NO_SHARING
  if (!(await isSignedIn(supabase))) return SIGNED_OUT
  if (!(await hasConsent('cloud'))) return NO_CONSENT
  let shareId = ''
  const result = await attempt(async () => {
    shareId = await createShare(supabase, db, pinId)
  })
  return result.ok ? { ok: true, url: new URL(`/s/${shareId}`, webUrl).href } : result
}

export async function unshare(db: PinDb, pinId: string): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return NO_SHARING
  if (!(await isSignedIn(supabase))) return SIGNED_OUT
  return attempt(() => deleteShare(supabase, db, pinId))
}

/** Every public page of the account, also those whose pin is gone. */
export async function listShares(db: PinDb): Promise<SharesResult> {
  const supabase = connect(db)
  if (!supabase) return NO_SHARING
  if (!(await isSignedIn(supabase))) return SIGNED_OUT
  let shares: OwnShare[] = []
  const result = await attempt(async () => {
    shares = await listOwnShares(supabase)
  })
  if (!result.ok) return result
  return {
    ok: true,
    shares: shares.map(({ id, title, url, createdAt }) => ({
      id,
      title,
      url,
      createdAt: Date.parse(createdAt),
    })),
  }
}

export async function removeShare(db: PinDb, shareId: string): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return NO_SHARING
  if (!(await isSignedIn(supabase))) return SIGNED_OUT
  return attempt(async () => {
    await deleteShareById(supabase, db, shareId)
    await forgetOrphanShare(db, shareId)
  })
}

/** Remembers the public page of a pin that is about to be deleted until it is really gone. */
export async function noteOrphanShare(db: PinDb, shareId: string): Promise<void> {
  if (!connect(db)) return
  await db.transaction('rw', db.settings, async () => {
    const waiting = (await getSetting(db, 'sharesToDelete')) ?? []
    await setSetting(db, 'sharesToDelete', [...new Set([...waiting, shareId])])
  })
}

function forgetOrphanShare(db: PinDb, shareId: string): Promise<void> {
  return db.transaction('rw', db.settings, async () => {
    const waiting = (await getSetting(db, 'sharesToDelete')) ?? []
    const left = waiting.filter((id) => id !== shareId)
    if (left.length < waiting.length) await setSetting(db, 'sharesToDelete', left)
  })
}

/** Tries to take down the pages of deleted pins now. Returns whether this one is gone. */
export async function retireShares(db: PinDb, shareId: string): Promise<boolean> {
  const supabase = connect(db)
  if (!supabase) return true
  try {
    await deleteOrphanShares(supabase, db)
  } catch (error) {
    console.warn('Shared page could not be deleted yet', error)
  }
  return !(await getSetting(db, 'sharesToDelete'))?.includes(shareId)
}

async function deleteOrphanShares(supabase: SupabaseClient, db: PinDb): Promise<void> {
  const waiting = (await getSetting(db, 'sharesToDelete')) ?? []
  if (waiting.length === 0 || !(await isSignedIn(supabase))) return
  for (const id of waiting) {
    await supabase.from('shares').delete().eq('id', id).throwOnError()
    // Deleting a page of another account does nothing and reports no error.
    if (!(await getShare(supabase, id))) await forgetOrphanShare(db, id)
  }
}

/** Deletes the account. Fine when this device was never signed in to one. */
export async function deleteCloudCopy(db: PinDb): Promise<Result> {
  const supabase = connect(db)
  if (!supabase) return { ok: true }
  if (await isSignedIn(supabase)) return attempt(() => deleteCloudAccount(supabase, db))
  // Core keeps the vault this device syncs with here, also after signing out.
  if (!(await db.settings.get('sync'))) return { ok: true }
  return {
    ok: false,
    reason: 'Sign in to delete the cloud copy too, or delete only what is on this device.',
  }
}
