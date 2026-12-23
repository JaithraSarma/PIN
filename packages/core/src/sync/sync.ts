import {
  isAuthRetryableFetchError,
  PostgrestError,
  type SupabaseClient,
} from '@supabase/supabase-js'
import { z } from 'zod'
import { type OutboxEntry, type PinDb, updatePin } from '../db.ts'
import { applyChanges, type Change } from './apply.ts'
import {
  decryptPin,
  encryptPin,
  openVault,
  type Row,
  rowSchema,
  sealNewVault,
  VaultError,
  vaultSchema,
} from './crypto.ts'

const PULL_SIZE = 100
const PUSH_SIZE = 25
const VERSIONS_SIZE = 1000
const ROW_COLUMNS = 'pin_id, updated_at, iv, ciphertext, rev'

export type SyncResult =
  | {
      state: 'synced'
      /** Rows in the cloud that this device cannot decrypt or understand. */
      unreadable: number
      /** Pins that are only on this device: the account is full, or if not, they are too large. */
      rejected: number
      full: boolean
    }
  /** `no-vault`: nothing in the cloud yet, or deleted. `locked`: ask for the passphrase. */
  | { state: 'signed-out' | 'no-vault' | 'locked' }

/** What this device knows about the vault it syncs with. Replaced as a whole for another vault. */
interface Connection {
  vaultId: string
  key: CryptoKey
  /** Every row up to here has been applied. */
  rev: number
  /** Ids to fetch again on each sync, since an update to Pin may make them readable. */
  unreadable: string[]
}

const CONNECTION = 'sync'
const pulledSchema = z.array(rowSchema.extend({ rev: z.number() }))
const versionsSchema = z.array(
  z.object({ pin_id: z.string(), updated_at: z.number(), rev: z.number() }),
)
const pushedSchema = z.object({ rejected: z.array(z.string()), full: z.boolean() })

async function getConnection(db: PinDb): Promise<Connection | undefined> {
  return (await db.settings.get(CONNECTION))?.value as Connection | undefined
}

async function fetchVault(supabase: SupabaseClient) {
  const { data } = await supabase
    .from('vaults')
    .select('v, salt, wrapped_key, wrap_iv')
    .maybeSingle()
    .throwOnError()
  return data && vaultSchema.parse(data)
}

/** Random and never rewritten, so it tells one vault from another. */
const vaultId = (vault: { wrapped_key: string }) => vault.wrapped_key

function connect(db: PinDb, id: string, key: CryptoKey): Promise<void> {
  return db.transaction('rw', db.settings, db.pins, db.tombstones, db.outbox, async () => {
    const known = await getConnection(db)
    if (known?.vaultId === id) {
      await db.settings.put({ key: CONNECTION, value: { ...known, key } })
      return
    }
    const connection: Connection = { vaultId: id, key, rev: 0, unreadable: [] }
    await db.settings.put({ key: CONNECTION, value: connection })
    // The outbox only holds what the previous vault was missing. This one may have nothing.
    const queue: OutboxEntry[] = []
    await db.pins.each(({ id: pinId, updatedAt }) => {
      queue.push({ pinId, updatedAt, deleted: false })
    })
    await db.tombstones.each(({ pinId, updatedAt }) => {
      queue.push({ pinId, updatedAt, deleted: true })
    })
    await db.outbox.bulkPut(queue)
  })
}

/** Throws a VaultError: `weak-passphrase`, or `exists` when this account needs `unlockVault`. */
export async function createVault(
  supabase: SupabaseClient,
  db: PinDb,
  passphrase: string,
): Promise<void> {
  const { vault, key } = await sealNewVault(passphrase)
  // Never an upsert: replacing the wrapped key would destroy every pin already in the cloud.
  const { error } = await supabase.from('vaults').insert(vault)
  if (error?.code === '23505') throw new VaultError('exists')
  if (error) throw new PostgrestError(error)
  await connect(db, vaultId(vault), key)
}

/** Throws a VaultError: `missing`, `wrong-passphrase` or `too-new`. */
export async function unlockVault(
  supabase: SupabaseClient,
  db: PinDb,
  passphrase: string,
): Promise<void> {
  const vault = await fetchVault(supabase)
  if (!vault) throw new VaultError('missing')
  await connect(db, vaultId(vault), await openVault(passphrase, vault))
}

async function decryptRow(key: CryptoKey, row: Row): Promise<Change | null> {
  try {
    return { id: row.pin_id, updatedAt: row.updated_at, pin: await decryptPin(key, row) }
  } catch {
    return null // Counted by the caller and reported by every sync until it can be read.
  }
}

/** Returns the ids that are unreadable now. */
async function receive(
  db: PinDb,
  { vaultId, key }: Connection,
  rows: Row[],
  rev: number,
): Promise<string[]> {
  // Before the transaction, which would not survive waiting for this.
  const results = await Promise.all(rows.map((row) => decryptRow(key, row)))
  const changes = results.filter((change) => change !== null)
  const failed = rows.filter((_, index) => !results[index]).map((row) => row.pin_id)

  // The cursor moves together with the rows, so an interrupted sync repeats or skips nothing.
  return db.transaction(
    'rw',
    [db.pins, db.outbox, db.checks, db.tombstones, db.dismissed, db.settings],
    async () => {
      const current = await getConnection(db)
      if (current?.vaultId !== vaultId) throw new Error('The vault changed during the sync')
      await applyChanges(db, changes)
      const seen = new Set(rows.map((row) => row.pin_id))
      const unreadable = [...current.unreadable.filter((id) => !seen.has(id)), ...failed]
      const value: Connection = { ...current, rev: Math.max(current.rev, rev), unreadable }
      await db.settings.put({ key: CONNECTION, value })
      return unreadable
    },
  )
}

async function pull(supabase: SupabaseClient, db: PinDb, connection: Connection): Promise<number> {
  let { rev, unreadable } = connection
  if (unreadable.length) {
    const { data } = await supabase
      .from('pins')
      .select(ROW_COLUMNS)
      .in('pin_id', unreadable.slice(0, PULL_SIZE))
      .throwOnError()
    // These rows are out of order, so they say nothing about how far the cursor may move.
    unreadable = await receive(db, connection, pulledSchema.parse(data), 0)
  }

  for (let more = true; more; ) {
    const { data } = await supabase
      .from('pins')
      .select(ROW_COLUMNS)
      .gt('rev', rev)
      .order('rev')
      .limit(PULL_SIZE)
      .throwOnError()
    const rows = pulledSchema.parse(data)
    const last = rows.at(-1)
    if (last) {
      // Otherwise a faulty server could keep this loop going forever.
      if (last.rev <= rev) throw new Error('The server did not move forward')
      rev = last.rev
      unreadable = await receive(db, connection, rows, rev)
    }
    more = rows.length === PULL_SIZE
  }
  return unreadable.length
}

async function encryptEntry(db: PinDb, key: CryptoKey, entry: OutboxEntry): Promise<Row | null> {
  if (entry.deleted) return encryptPin(key, entry.pinId, entry.updatedAt, null)
  const pin = await db.pins.get(entry.pinId)
  // Deleted a moment ago. The deletion is in the outbox by now and goes with the next sync.
  return pin ? encryptPin(key, pin.id, pin.updatedAt, pin) : null
}

async function push(supabase: SupabaseClient, db: PinDb, key: CryptoKey) {
  // Deletions first, so other devices free a URL before they receive the pin that replaced it.
  const entries = await db.outbox.toArray()
  entries.sort((a, b) => Number(b.deleted) - Number(a.deleted))

  const refused = { rejected: 0, full: false }
  for (let start = 0; start < entries.length; start += PUSH_SIZE) {
    const batch = entries.slice(start, start + PUSH_SIZE)
    const rows = (await Promise.all(batch.map((entry) => encryptEntry(db, key, entry)))).filter(
      (row) => row !== null,
    )
    const { data } = await supabase.rpc('push_pins', { rows }).throwOnError()
    const result = pushedSchema.parse(data)
    const rejected = new Set(result.rejected)
    refused.rejected += rejected.size
    refused.full ||= result.full

    await db.transaction('rw', db.outbox, async () => {
      for (const { pin_id, updated_at } of rows) {
        if (rejected.has(pin_id)) continue
        const entry = await db.outbox.get(pin_id)
        // Edited while the request was running: the newer version still has to go.
        if (entry?.updatedAt === updated_at) await db.outbox.delete(pin_id)
      }
    })
  }
  return refused
}

/** Safe to run at any time, to interrupt and to repeat. Throws on network and server errors. */
export async function syncOnce(supabase: SupabaseClient, db: PinDb): Promise<SyncResult> {
  const { data, error } = await supabase.auth.getSession()
  if (isAuthRetryableFetchError(error)) throw error
  if (!data.session) return { state: 'signed-out' }

  const vault = await fetchVault(supabase)
  if (!vault) return { state: 'no-vault' }
  const connection = await getConnection(db)
  if (connection?.vaultId !== vaultId(vault)) return { state: 'locked' }

  const unreadable = await pull(supabase, db, connection)
  return { state: 'synced', unreadable, ...(await push(supabase, db, connection.key)) }
}

/** What the cloud really has, by pin id, without trusting what earlier syncs were told. */
export async function fetchVersions(supabase: SupabaseClient): Promise<Map<string, number>> {
  const versions = new Map<string, number>()
  // Until a page is empty, because the server may allow fewer rows than were asked for.
  for (let rev = 0; ; ) {
    const { data } = await supabase
      .from('pins')
      .select('pin_id, updated_at, rev')
      .gt('rev', rev)
      .order('rev')
      .limit(VERSIONS_SIZE)
      .throwOnError()
    const rows = versionsSchema.parse(data)
    const last = rows.at(-1)
    if (!last) return versions
    if (last.rev <= rev) throw new Error('The server did not move forward')
    rev = last.rev
    for (const { pin_id, updated_at } of rows) versions.set(pin_id, updated_at)
  }
}

/** Deletes the account, the cloud copy and every shared page. Pins on this device stay. */
export async function deleteCloudAccount(supabase: SupabaseClient, db: PinDb): Promise<void> {
  await supabase.rpc('delete_me').throwOnError()
  const shared = await db.pins.filter((pin) => pin.shareId !== null).primaryKeys()
  for (const id of shared) await updatePin(db, id, { shareId: null })
  await db.settings.delete(CONNECTION)
  // Clears the session on this device even if the request fails, and there is no user left to tell.
  await supabase.auth.signOut({ scope: 'local' })
}
