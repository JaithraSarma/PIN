import type { PinDb } from '@pin/core/db'
import type { WatchKind } from '@pin/core/types'

export interface LastPin {
  ok: boolean
  /** Why it failed, ready to show. Null when it worked. */
  reason: string | null
  tabId: number
  at: number
}

/** A watch the user confirmed that is not armed yet. */
export interface WatchRequest {
  id: string
  kind: WatchKind
  dropPercent: number | null
  requestedAt: number
  /** Null while it waits for permission or for the shop's page. */
  failure: string | null
}

export type SyncStatus =
  | { state: 'signed-out' | 'no-vault' | 'locked'; at: number }
  /** Tried again at `retryAt`. */
  | { state: 'failed'; at: number; failures: number; retryAt: number }
  /**
   * `unreadable` and `rejected` count pins that could not be read from or stored in the cloud. When
   * something was rejected and the account is not `full`, those pins are too large.
   */
  | { state: 'synced'; at: number; unreadable: number; rejected: number; full: boolean }

/** Work that failed for a passing reason and is tried again at `until`. */
export interface Backoff {
  until: number
  failures: number
}

/** Values in the `settings` table. Core keeps its own rows there under `sync` and `auth:`. */
export interface Settings {
  deviceId: string
  groqKey: string
  groqBadKey: boolean
  groqBackoff: Backoff
  embedBackoff: Backoff
  /** Vectors of the pin being embedded, so that a stopped worker can go on where it was. */
  embedding: { pinId: string; textHash: string; vectors: Int8Array }
  /** What the user chose. `captureState` is what came of it, and is only there while this is on. */
  capture: boolean
  captureState: 'on' | 'needs-permission' | 'failed'
  blockedSites: string[]
  /** Finds a `captureLog` row by pin id or, for a page that was not saved, by its hashed URL. */
  captureLinks: Record<string, { row: number; at: number }>
  lastPin: LastPin
  watchRequests: Record<string, WatchRequest>
  syncStatus: SyncStatus
  syncEmail: string
  /** Shared pages of deleted pins that could not be taken down yet. */
  sharesToDelete: string[]
}

export async function getSetting<K extends keyof Settings>(
  db: PinDb,
  key: K,
): Promise<Settings[K] | undefined> {
  return (await db.settings.get(key))?.value as Settings[K] | undefined
}

export async function setSetting<K extends keyof Settings>(
  db: PinDb,
  key: K,
  value: Settings[K],
): Promise<void> {
  await db.settings.put({ key, value })
}

export interface Status {
  /** The result of the last manual pin, from the popup or the context menu. */
  lastPin: LastPin | null
  /** `failed`: the browser did not accept the capture script. Turning it on again retries. */
  capture: 'off' | Settings['captureState']
  blockedSites: string[]
  groq: 'no-key' | 'ready' | 'bad-key' | 'waiting'
  sync: SyncStatus | { state: 'unavailable' }
  /** The address of the account, once signed in. */
  syncEmail: string | null
  /** By pin id. Only watches that are not armed yet; armed ones are on the pin. */
  watchRequests: Record<string, WatchRequest>
  /** Public pages of deleted pins that are still up. The next sync tries to remove them. */
  sharesToDelete: number
}

const canSync = Boolean(import.meta.env.WXT_SUPABASE_URL && import.meta.env.WXT_SUPABASE_ANON_KEY)

/** Everything a page shows besides pins. Use it inside `useLiveQuery`. */
export async function readStatus(db: PinDb): Promise<Status> {
  const rows = await db.settings.toArray()
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value])) as Partial<Settings>
  let groq: Status['groq'] = 'ready'
  if (!values.groqKey) groq = 'no-key'
  else if (values.groqBadKey) groq = 'bad-key'
  else if (values.groqBackoff && values.groqBackoff.until > Date.now()) groq = 'waiting'
  return {
    lastPin: values.lastPin ?? null,
    capture: values.capture ? (values.captureState ?? 'needs-permission') : 'off',
    blockedSites: values.blockedSites ?? [],
    groq,
    sync: canSync
      ? (values.syncStatus ?? { state: 'signed-out', at: 0 })
      : { state: 'unavailable' },
    syncEmail: values.syncEmail ?? null,
    watchRequests: values.watchRequests ?? {},
    sharesToDelete: values.sharesToDelete?.length ?? 0,
  }
}
