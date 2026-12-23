import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { deletePin as deleteLocalPin, emptyDatabase, type PinDb } from '../db.ts'
import {
  createShare,
  createVault,
  deleteCloudAccount,
  deleteShare,
  deleteShareById,
  fetchVersions,
  getShare,
  listShares as listOwnShares,
  type OwnShare,
  type Share,
  ShareLimitError,
  syncOnce,
  unlockVault,
  VaultError,
  type VaultProblem,
} from '../sync/index.ts'
import { MIN_PASSPHRASE_LENGTH } from '../types.ts'
import { createAccess } from './access.ts'

/** Reasons and notices are finished sentences for the user. */
export type Result = { ok: true; notice?: string } | { ok: false; reason: string }
/** A public page of the account. */
export type PublicPage = Pick<OwnShare, 'id' | 'title' | 'url'> & { createdAt: number }
export type SharesResult = { ok: true; shares: PublicPage[] } | { ok: false; reason: string }
export type ShareResult = { ok: true; url: string } | { ok: false; reason: string }

export type SyncStatus =
  | { state: 'signed-out' | 'no-vault' | 'locked'; at: number }
  /** Consent was taken back. The session is still there, and nothing is sent. */
  | { state: 'no-consent'; at: number }
  /** Tried again at `retryAt`. */
  | { state: 'failed'; at: number; failures: number; retryAt: number }
  /**
   * `unreadable` and `rejected` count pins that could not be read from or stored in the cloud. When
   * something was rejected and the account is not `full`, those pins are too large.
   */
  | { state: 'synced'; at: number; unreadable: number; rejected: number; full: boolean }

/** Rows of the `settings` table. The sync folder keeps its own there under `sync` and `auth:`. */
export interface CloudSettings {
  syncStatus: SyncStatus
  syncEmail: string
  /** Shared pages of deleted pins that could not be taken down yet. */
  sharesToDelete: string[]
}

export interface CloudOptions {
  supabaseUrl: string
  /** The public one. Row level security decides what it can do. */
  anonKey: string
  /** Where public pages are. */
  webUrl: string
  /** Asked before anything is sent for sign-in, sync or a new public page. */
  hasConsent?: () => Promise<boolean>
  /** Called when a sync failed, with the time to try again. */
  onSyncFailed?: (retryAt: number) => Promise<void>
}

export type Cloud = ReturnType<typeof createCloud>

const READ_TIMEOUT_MS = 10_000

const SIGNED_OUT = { ok: false, reason: 'Sign in first.' } as const
const NO_CONSENT = {
  ok: false,
  reason: 'Sync needs your permission to send data. You can give it in the settings.',
} as const
const TOO_MANY_SHARES =
  'You have 100 shared pages, which is the most one account can have. Stop sharing one first.'
const FULL = 'Your cloud storage is full. Some pins are only on this device.'
const OFFLINE = 'The cloud could not be reached. Try again.'
const STILL_SHARED =
  'The pin is deleted. Its public page is still up and will be removed at the next sync.'

const VAULT_PROBLEMS: Record<VaultProblem, string> = {
  'weak-passphrase': `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`,
  'wrong-passphrase': 'This is not the right passphrase.',
  exists: 'This account already has a passphrase. Enter that one.',
  missing: 'This account has no passphrase yet. Choose one.',
  'too-new': 'Update Pin on this device first.',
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

/** For the server of the web app. Holds no session, and can read only what is public. */
export function readPublicPage(
  { supabaseUrl, anonKey }: Pick<CloudOptions, 'supabaseUrl' | 'anonKey'>,
  id: string,
): Promise<Share | null> {
  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) =>
        fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
    },
  })
  return getShare(supabase, id)
}

/**
 * What both apps do with the cloud, with answers that are ready to show. Make one for each
 * database: two would compete for the same session.
 */
export function createCloud(db: PinDb, options: CloudOptions) {
  const { webUrl, onSyncFailed } = options
  const { withConsent, forTakedown } = createAccess(db, options)

  async function get<K extends keyof CloudSettings>(key: K): Promise<CloudSettings[K] | undefined> {
    return (await db.settings.get(key))?.value as CloudSettings[K] | undefined
  }
  async function set<K extends keyof CloudSettings>(key: K, value: CloudSettings[K]) {
    await db.settings.put({ key, value })
  }
  async function isSignedIn(supabase: SupabaseClient): Promise<boolean> {
    return (await supabase.auth.getSession()).data.session !== null
  }

  /** False once the session has ended here, or everything was deleted. */
  async function hasSession(): Promise<boolean> {
    return (await db.settings.where('key').startsWith('auth:').count()) > 0
  }

  /** `isComplete`: nothing was refused, and everything in the cloud can be read. */
  interface Outcome {
    answer: Result
    isComplete: boolean
  }
  let syncing: Promise<Outcome> | null = null

  function startSync(): Promise<Outcome> {
    syncing = runSync().finally(() => {
      syncing = null
    })
    return syncing
  }

  /** Never throws: the outcome is in the settings, where every page can see it. */
  async function sync(): Promise<Result> {
    return (await (syncing ?? startSync())).answer
  }

  async function runSync(): Promise<Outcome> {
    const supabase = await withConsent()
    if (!supabase) {
      const before = await get('syncStatus')
      if (before && before.state !== 'signed-out') {
        await set('syncStatus', { state: 'no-consent', at: Date.now() })
      }
      return { answer: NO_CONSENT, isComplete: false }
    }
    try {
      await deleteOrphanShares(supabase)
      const result = await syncOnce(supabase, db)
      await noteOutcome(() => ({ ...result, at: Date.now() }))
      if (result.state !== 'synced') return { answer: { ok: true }, isComplete: false }
      return {
        answer: result.full ? { ok: true, notice: FULL } : { ok: true },
        isComplete: result.unreadable === 0 && result.rejected === 0,
      }
    } catch (error) {
      console.warn('Sync failed', error)
      const status = await noteOutcome((previous) => {
        const failures = previous?.state === 'failed' ? previous.failures + 1 : 1
        const retryAt = Date.now() + Math.min(2 ** (failures - 1), 30) * 60_000
        return { state: 'failed', at: Date.now(), failures, retryAt }
      })
      if (status?.state === 'failed') await onSyncFailed?.(status.retryAt)
      return { answer: { ok: false, reason: OFFLINE }, isComplete: false }
    }
  }

  /** Someone may sign out or delete everything during a sync. Then its outcome is no news. */
  function noteOutcome(next: (previous?: SyncStatus) => SyncStatus): Promise<SyncStatus | null> {
    return db.transaction('rw', db.settings, async () => {
      const previous = await get('syncStatus')
      const isOver = !(await hasSession())
      if (isOver && !previous) return null
      const status: SyncStatus = isOver ? { state: 'signed-out', at: Date.now() } : next(previous)
      await set('syncStatus', status)
      return status
    })
  }

  async function sendCode(email: string): Promise<Result> {
    const supabase = await withConsent()
    if (!supabase) return NO_CONSENT
    const { error } = await supabase.auth.signInWithOtp({ email })
    if (!error) return { ok: true }
    console.warn('Code was not sent', error)
    if (error.status === 429) return { ok: false, reason: 'Wait a minute before you ask again.' }
    return { ok: false, reason: 'The code could not be sent. Check the address and try again.' }
  }

  async function signIn(email: string, code: string): Promise<Result> {
    const supabase = await withConsent()
    if (!supabase) return NO_CONSENT
    const { error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: 'email' })
    if (error) {
      console.warn('Sign-in failed', error)
      return { ok: false, reason: 'This code is wrong or too old.' }
    }
    await set('syncEmail', email)
    return sync()
  }

  async function signOut(): Promise<Result> {
    // Signs out here even when the server cannot be told.
    const { error } = await forTakedown().auth.signOut({ scope: 'local' })
    if (error) console.warn('The server was not told about the sign-out', error)
    await db.settings.delete('syncEmail')
    await set('syncStatus', { state: 'signed-out', at: Date.now() })
    return { ok: true }
  }

  /** Signs out and empties this browser, once the cloud was seen to have everything. */
  async function signOutAndRemove(): Promise<Result> {
    // One that is already running may have looked before another device deleted the account.
    while (syncing) await syncing
    const { isComplete } = await startSync()
    const inCloud = isComplete ? await readCloud() : null
    const reason = await db.transaction('rw', db.tables, async () => {
      const doubt = await findDoubt(inCloud)
      if (doubt) return doubt
      // The session is still needed to sign out. Doing that first would leave no place to say why
      // the pins are still here.
      const session = await db.settings.where('key').startsWith('auth:').toArray()
      await emptyDatabase(db)
      await db.settings.bulkPut(session)
      return null
    })
    if (reason) return { ok: false, reason: `Nothing was removed. ${reason}` }
    await signOut()
    await db.settings.clear()
    return { ok: true }
  }

  async function readCloud(): Promise<Map<string, number> | null> {
    const supabase = await withConsent()
    if (!supabase) return null
    try {
      return await fetchVersions(supabase)
    } catch (error) {
      console.warn('The cloud copy could not be checked', error)
      return null
    }
  }

  /** Why emptying this browser could lose something. Null when it cannot. */
  async function findDoubt(inCloud: Map<string, number> | null): Promise<string | null> {
    if (inCloud) {
      const pins = await db.pins.toArray()
      const missing = pins.filter(({ id, updatedAt }) => (inCloud.get(id) ?? 0) < updatedAt)
      // Syncs believed that these had arrived, so they would never be sent again.
      await db.outbox.bulkPut(
        missing.map(({ id, updatedAt }) => ({ pinId: id, updatedAt, deleted: false })),
      )
    }
    const waiting = await db.outbox.toArray()
    const pins = waiting.filter(({ deleted }) => !deleted).length
    if (pins > 0) {
      return `${pins === 1 ? '1 pin is' : `${pins} pins are`} only in this browser. Sync first, export them, or sign out and keep them.`
    }
    if (waiting.length > 0) return 'Pins you deleted here are still in the cloud. Sync first.'
    if (inCloud) return null
    return 'Pin could not make sure that the cloud has all your pins. Sync first, export them, or sign out and keep them.'
  }

  async function openVaultWith(passphrase: string, how: 'create' | 'unlock'): Promise<Result> {
    const supabase = await withConsent()
    if (!supabase) return NO_CONSENT
    const open = how === 'create' ? createVault : unlockVault
    const result = await attempt(() => open(supabase, db, passphrase))
    return result.ok ? sync() : result
  }

  async function share(pinId: string): Promise<ShareResult> {
    const supabase = await withConsent()
    if (!supabase) return NO_CONSENT
    if (!(await isSignedIn(supabase))) return SIGNED_OUT
    let shareId = ''
    const result = await attempt(async () => {
      shareId = await createShare(supabase, db, pinId)
    })
    return result.ok ? { ok: true, url: new URL(`/s/${shareId}`, webUrl).href } : result
  }

  async function unshare(pinId: string): Promise<Result> {
    const supabase = forTakedown()
    if (!(await isSignedIn(supabase))) return SIGNED_OUT
    return attempt(() => deleteShare(supabase, db, pinId))
  }

  /** Every public page of the account, also those whose pin is gone. */
  async function listShares(): Promise<SharesResult> {
    const supabase = forTakedown()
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

  async function removeShare(shareId: string): Promise<Result> {
    const supabase = forTakedown()
    if (!(await isSignedIn(supabase))) return SIGNED_OUT
    return attempt(async () => {
      await deleteShareById(supabase, db, shareId)
      await forgetOrphanShare(shareId)
    })
  }

  /**
   * Deletes a pin and its public page. Finished on this device before the server is asked, so a
   * stopped worker or a closed page cannot leave the pin.
   */
  async function deletePin(pinId: string): Promise<Result> {
    const shareId = (await db.pins.get(pinId))?.shareId
    // The only way to find the public page, and it goes with the pin.
    if (shareId) await noteOrphanShare(shareId)
    await deleteLocalPin(db, pinId)
    if (!shareId || (await retireShare(shareId))) return { ok: true }
    return { ok: true, notice: STILL_SHARED }
  }

  /** Remembers the public page of a pin that is about to be deleted until it is really gone. */
  async function noteOrphanShare(shareId: string): Promise<void> {
    await db.transaction('rw', db.settings, async () => {
      const waiting = (await get('sharesToDelete')) ?? []
      await set('sharesToDelete', [...new Set([...waiting, shareId])])
    })
  }

  function forgetOrphanShare(shareId: string): Promise<void> {
    return db.transaction('rw', db.settings, async () => {
      const waiting = (await get('sharesToDelete')) ?? []
      const left = waiting.filter((id) => id !== shareId)
      if (left.length < waiting.length) await set('sharesToDelete', left)
    })
  }

  /** Tries to take down the pages of deleted pins now. Returns whether this one is gone. */
  async function retireShare(shareId: string): Promise<boolean> {
    try {
      await deleteOrphanShares(forTakedown())
    } catch (error) {
      console.warn('Shared page could not be deleted yet', error)
    }
    return !(await get('sharesToDelete'))?.includes(shareId)
  }

  async function deleteOrphanShares(supabase: SupabaseClient): Promise<void> {
    const waiting = (await get('sharesToDelete')) ?? []
    if (waiting.length === 0 || !(await isSignedIn(supabase))) return
    for (const id of waiting) {
      await supabase.from('shares').delete().eq('id', id).throwOnError()
      // Deleting a page of another account does nothing and reports no error.
      if (!(await getShare(supabase, id))) await forgetOrphanShare(id)
    }
  }

  /** Deletes the account. Fine when this device was never signed in to one. */
  async function deleteCloudCopy(): Promise<Result> {
    const supabase = forTakedown()
    if (await isSignedIn(supabase)) return attempt(() => deleteCloudAccount(supabase, db))
    // The sync folder keeps the vault this device syncs with here, also after signing out.
    if (!(await db.settings.get('sync'))) return { ok: true }
    return {
      ok: false,
      reason: 'Sign in to delete the cloud copy too, or delete only what is on this device.',
    }
  }

  return {
    sync,
    sendCode,
    signIn,
    signOut,
    signOutAndRemove,
    createVault: (passphrase: string) => openVaultWith(passphrase, 'create'),
    unlockVault: (passphrase: string) => openVaultWith(passphrase, 'unlock'),
    share,
    unshare,
    listShares,
    removeShare,
    deletePin,
    deleteCloudCopy,
  }
}
