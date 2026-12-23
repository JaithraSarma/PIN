import 'fake-indexeddb/auto'
import type { PGlite } from '@electric-sql/pglite'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import * as fc from 'fast-check'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase, resetUsers } from '../../../../supabase/tests/database.ts'
import { type Call, FakeSupabase } from '../../../../supabase/tests/server.ts'
import { exportBackup, importBackup } from '../backup/index.ts'
import { deletePin, hashUrl, improvePin, PinDb, type Setting, savePin, updatePin } from '../db.ts'
import type { Pin } from '../types.ts'
import { applyChanges } from './apply.ts'
import {
  authStorage,
  createShare,
  createVault,
  deleteCloudAccount,
  deleteShare,
  deleteShareById,
  fetchVersions,
  getShare,
  listShares,
  ShareLimitError,
  syncOnce,
  unlockVault,
} from './index.ts'
import { testPin, testWatch, uuid } from './testing.ts'

const ANN = uuid(901)
const BEN = uuid(902)
const PASSPHRASE = 'correct horse battery'
const SYNCED = { state: 'synced', unreadable: 0, rejected: 0, full: false }

interface Device {
  db: PinDb
  server: FakeSupabase
  supabase: SupabaseClient
}

let database: PGlite
let devices: Device[]

const settle = <T>(promise: Promise<T>) => promise.catch(() => undefined)

function client(server: FakeSupabase, db: PinDb): SupabaseClient {
  return createClient('http://pin.test', 'publishable', {
    auth: { storage: authStorage(db), storageKey: 'session', autoRefreshToken: false },
    global: { fetch: server.fetch },
  })
}

async function signIn(db: PinDb, user: string, expiresIn = 3600): Promise<void> {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const expires_at = Math.floor(Date.now() / 1000) + expiresIn
  const session = {
    access_token: `${part({ alg: 'HS256' })}.${part({ sub: user, exp: expires_at })}.c2ln`,
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at,
    user: { id: user },
  }
  await authStorage(db).setItem('session', JSON.stringify(session))
}

async function device(user: string | null = ANN): Promise<Device> {
  const db = new PinDb(crypto.randomUUID())
  const server = new FakeSupabase(database, user)
  if (user) await signIn(db, user)
  const made = { db, server, supabase: client(server, db) }
  devices.push(made)
  return made
}

const sync = ({ supabase, db }: Device) => syncOnce(supabase, db)

// Deriving a key is slow on purpose, so most tests share a vault that was made once.
let vaultRow: Record<string, unknown>
let connection: Setting

async function storeVault(): Promise<void> {
  const { v, salt, wrapped_key, wrap_iv } = vaultRow
  await database.query(
    'insert into vaults (user_id, v, salt, wrapped_key, wrap_iv) values ($1, $2, $3, $4, $5)',
    [ANN, v, salt, wrapped_key, wrap_iv],
  )
}

async function connected(): Promise<Device> {
  const made = await device()
  await made.db.settings.put(connection)
  return made
}

/** Two devices of one user, connected to one vault. */
async function pair(): Promise<[Device, Device]> {
  await storeVault()
  return [await connected(), await connected()]
}

const rows = async () =>
  (await database.query<{ pin_id: string; rev: number }>('select * from pins order by rev')).rows

const only = async ({ db }: Device) => {
  const pins = await db.pins.toArray()
  expect(pins).toHaveLength(1)
  return pins[0] as Pin
}

beforeAll(async () => {
  devices = []
  database = await createDatabase()
  await resetUsers(database, [ANN])
  const first = await device()
  await createVault(first.supabase, first.db, PASSPHRASE)
  vaultRow = (await database.query('select * from vaults')).rows[0] as Record<string, unknown>
  connection = (await first.db.settings.get('sync')) as Setting
  await first.db.delete()
})

beforeEach(async () => {
  devices = []
  await resetUsers(database, [ANN, BEN])
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const { db } of devices) await db.delete()
})

describe('state', () => {
  it('reports that nobody is signed in, without a request', async () => {
    const guest = await device(null)
    expect(await sync(guest)).toEqual({ state: 'signed-out' })
    expect(guest.server.calls).toEqual([])
  })

  it('does not take being offline for being signed out', async () => {
    const a = await device()
    await signIn(a.db, ANN, -10)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    // Skips the client's retries, which stop once enough time has passed.
    a.server.before = () => {
      vi.setSystemTime(start + 60_000)
      return new Response('{}', { status: 503 })
    }
    await expect(sync(a)).rejects.toMatchObject({ name: 'AuthRetryableFetchError' })
    vi.useRealTimers()
  })

  it('stops without a vault and leaves the outbox alone', async () => {
    const a = await device()
    await savePin(a.db, testPin())
    expect(await sync(a)).toEqual({ state: 'no-vault' })
    expect(await a.db.outbox.count()).toBe(1)
    expect(a.server.calls).toHaveLength(1)
  })

  it('asks for the passphrase when the vault was made elsewhere', async () => {
    const [a, b] = [await device(), await device()]
    await createVault(a.supabase, a.db, PASSPHRASE)
    await savePin(b.db, testPin())
    expect(await sync(b)).toEqual({ state: 'locked' })
    expect(await rows()).toEqual([])

    await expect(unlockVault(b.supabase, b.db, 'wrong passphrase')).rejects.toMatchObject({
      reason: 'wrong-passphrase',
    })
    expect(await sync(b)).toEqual({ state: 'locked' })
    await unlockVault(b.supabase, b.db, PASSPHRASE)
    expect(await sync(b)).toEqual(SYNCED)
  })

  it('gives up on a server that keeps sending the same page', async () => {
    const [a] = await pair()
    await savePin(a.db, testPin())
    await sync(a)
    const [row] = await rows()
    let pages = 0
    a.server.before = ({ path }) => {
      if (path !== 'pins') return undefined
      if (++pages > 5) throw new Error('still pulling')
      return Response.json(Array(100).fill(row))
    }
    await expect(sync(a)).rejects.toThrow('did not move forward')
  })

  it('throws when the server fails', async () => {
    const [a] = await pair()
    a.server.before = () => Response.json({ message: 'down', code: 'X' }, { status: 500 })
    await expect(sync(a)).rejects.toThrow('down')
  })
})

describe('createVault', () => {
  it('never replaces an existing vault', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await sync(a)
    await expect(createVault(b.supabase, b.db, 'another passphrase')).rejects.toMatchObject({
      reason: 'exists',
    })
    expect(await sync(b)).toEqual(SYNCED)
    expect(await b.db.pins.count()).toBe(1)
  })

  it('can be finished with unlockVault when the answer was lost', async () => {
    const a = await device()
    a.server.after = () => {
      throw new TypeError('connection lost')
    }
    await expect(createVault(a.supabase, a.db, PASSPHRASE)).rejects.toThrow('connection lost')
    a.server.after = () => {}
    await expect(createVault(a.supabase, a.db, PASSPHRASE)).rejects.toMatchObject({
      reason: 'exists',
    })
    await unlockVault(a.supabase, a.db, PASSPHRASE)
    expect(await sync(a)).toEqual(SYNCED)
  })

  it('has nothing to unlock before that', async () => {
    const a = await device()
    await expect(unlockVault(a.supabase, a.db, PASSPHRASE)).rejects.toMatchObject({
      reason: 'missing',
    })
  })
})

describe('syncOnce', () => {
  it('carries pins, edits and deletions to the other device', async () => {
    const [a, b] = await pair()
    const saved = await savePin(a.db, testPin({ vectors: new Int8Array(384).fill(4) }))
    expect(await sync(a)).toEqual(SYNCED)
    expect(await a.db.outbox.count()).toBe(0)
    await sync(b)
    expect(await only(b)).toEqual(saved)
    expect(await b.db.outbox.count()).toBe(0)

    await updatePin(b.db, saved.id, { summary: 'From b' })
    await sync(b)
    await sync(a)
    expect((await only(a)).summary).toBe('From b')

    await deletePin(a.db, saved.id)
    await sync(a)
    await sync(b)
    expect(await b.db.pins.count()).toBe(0)
    expect(await b.db.tombstones.count()).toBe(1)
    expect(await b.db.outbox.count()).toBe(0)
  })

  it('stores nothing readable on the server', async () => {
    const [a] = await pair()
    await savePin(a.db, testPin({ title: 'Secret title' }))
    await sync(a)
    const stored = JSON.stringify([
      await rows(),
      (await database.query('select * from vaults')).rows,
    ])
    for (const word of ['Secret', 'example.com', PASSPHRASE]) expect(stored).not.toContain(word)
  })

  it('goes quiet once everything has been exchanged', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    for (const each of [a, b, a, b]) await sync(each)
    const before = await rows()
    for (const each of [a, b, a, b]) await sync(each)
    expect(await rows()).toEqual(before)
  })

  it('handles more pins than fit in one request', async () => {
    const [a, b] = await pair()
    for (let n = 1; n <= 120; n++) {
      await savePin(a.db, testPin({ id: uuid(n), url: `https://example.com/${n}` }))
    }
    await sync(a)
    expect(await a.db.outbox.count()).toBe(0)
    await sync(b)
    expect(await b.db.pins.count()).toBe(120)
    expect(b.server.calls.filter((call) => call.path === 'pins')).toHaveLength(2)
  })

  it('keeps pins the server refuses in the outbox and says so', async () => {
    const [a] = await pair()
    // Random, so it does not compress below the limit.
    const noise = Array.from({ length: 15_000 }, () => crypto.randomUUID()).join('')
    await savePin(a.db, testPin({ text: noise }))
    await savePin(a.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    expect(await sync(a)).toEqual({ ...SYNCED, rejected: 1 })
    expect(await a.db.outbox.toCollection().primaryKeys()).toEqual([uuid(1)])
    expect(await rows()).toHaveLength(1)
  })
})

it('says when the account is full, and sends the rest once there is room', async () => {
  const [a] = await pair()
  await database.exec(`
    insert into pins select '${ANN}', gen_random_uuid(), 1, n, 'iv', repeat('x', 262144)
      from generate_series(1, 200) n;
    update vaults set rev = 200;
  `)
  // As if this device had them already, so that it does not read 200 made-up rows.
  await a.db.settings.put({ ...connection, value: { ...(connection.value as object), rev: 200 } })
  await savePin(a.db, testPin())
  expect(await sync(a)).toEqual({ ...SYNCED, rejected: 1, full: true })
  expect(await a.db.outbox.count()).toBe(1)
  await database.exec('delete from pins where rev = 1')
  expect(await sync(a)).toEqual(SYNCED)
  expect(await a.db.outbox.count()).toBe(0)
})

describe('an interrupted sync', () => {
  const lost = () => {
    throw new TypeError('connection lost')
  }

  it('repeats a push whose answer was lost, without changing anything', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    a.server.after = ({ path }) => (path === 'rpc/push_pins' ? lost() : undefined)
    await expect(sync(a)).rejects.toThrow('connection lost')
    expect(await a.db.outbox.count()).toBe(1)
    expect(await rows()).toHaveLength(1)

    a.server.after = () => {}
    expect(await sync(a)).toEqual(SYNCED)
    expect(await a.db.outbox.count()).toBe(0)
    expect(await rows()).toMatchObject([{ rev: 1 }])
    await sync(b)
    expect(await b.db.pins.count()).toBe(1)
  })

  it('keeps an edit made while its older version was being pushed', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    a.server.after = async ({ path }) => {
      if (path === 'rpc/push_pins') await updatePin(a.db, uuid(1), { title: 'Edited' })
    }
    await sync(a)
    a.server.after = () => {}
    expect(await a.db.outbox.count()).toBe(1)
    await sync(a)
    await sync(b)
    expect((await only(b)).title).toBe('Edited')
  })

  it('sends the deletion of a pin deleted between the pull and the push', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    const get = a.db.pins.get.bind(a.db.pins)
    vi.spyOn(a.db.pins, 'get').mockImplementationOnce((async (id: string) => {
      await deletePin(a.db, id)
      return get(id)
    }) as never)
    await sync(a)
    expect(await rows()).toEqual([])
    await sync(a)
    await sync(b)
    expect(await b.db.tombstones.count()).toBe(1)
  })

  it('goes on from the last page it stored', async () => {
    const [a, b] = await pair()
    for (let n = 1; n <= 120; n++) {
      await savePin(a.db, testPin({ id: uuid(n), url: `https://example.com/${n}` }))
    }
    await sync(a)
    let pages = 0
    b.server.before = ({ path }) =>
      path === 'pins' && ++pages === 2
        ? Response.json({ message: 'down' }, { status: 500 })
        : undefined
    await expect(sync(b)).rejects.toThrow('down')
    expect(await b.db.pins.count()).toBe(100)
    b.server.before = () => undefined
    await sync(b)
    expect(await b.db.pins.count()).toBe(120)
  })

  it('stores neither the rows nor the cursor when a page fails halfway', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await savePin(a.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    await sync(a)
    vi.spyOn(b.db.settings, 'put').mockRejectedValueOnce(new Error('disk full'))
    await expect(sync(b)).rejects.toThrow('disk full')
    expect(await b.db.pins.count()).toBe(0)
    await sync(b)
    expect(await b.db.pins.count()).toBe(2)
  })

  it('does not skip pins another device pushed before its own', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await savePin(b.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    // b pushes after a has pulled, and a then pushes a higher rev.
    a.server.before = async ({ path }) => {
      if (path === 'rpc/push_pins') await sync(b)
      return undefined
    }
    await sync(a)
    a.server.before = () => undefined
    await sync(a)
    expect(await a.db.pins.count()).toBe(2)
  })

  it('is safe to run twice at once', async () => {
    const [a, b] = await pair()
    await savePin(b.db, testPin())
    await sync(b)
    await savePin(a.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    expect(await Promise.all([sync(a), sync(a)])).toEqual([SYNCED, SYNCED])
    await sync(b)
    expect(await a.db.pins.count()).toBe(2)
    expect(await b.db.pins.count()).toBe(2)
  })

  it('stops when the account is deleted under it', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await sync(a)
    b.server.after = async ({ path }) => {
      if (path === 'pins') await b.db.settings.delete('sync')
    }
    await expect(sync(b)).rejects.toThrow('vault changed')
    expect(await b.db.pins.count()).toBe(0)
  })
})

describe('rows that cannot be read', () => {
  it('are reported by every sync until they are readable', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await savePin(a.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    await sync(a)
    const [good] = await rows()
    await database.query(`update pins set ciphertext = 'AAAA' where pin_id = $1`, [uuid(1)])

    for (let n = 0; n < 2; n++) {
      expect(await sync(b)).toEqual({ ...SYNCED, unreadable: 1 })
      expect(await b.db.pins.count()).toBe(1)
    }

    const { ciphertext } = good as unknown as { ciphertext: string }
    await database.query('update pins set ciphertext = $1 where pin_id = $2', [ciphertext, uuid(1)])
    expect(await sync(b)).toEqual(SYNCED)
    expect(await b.db.pins.count()).toBe(2)
  })

  it('do not move the cursor past rows that were not pulled yet', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await sync(a)
    await database.query(`update pins set ciphertext = 'AAAA'`)
    await sync(b)
    await savePin(a.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    await sync(a)
    await updatePin(a.db, uuid(1), { title: 'Fixed' })
    await sync(a)
    // The pin that is fetched again now has the highest rev. The other one sits below it.
    b.server.before = ({ path }) =>
      path === 'pins' && b.server.calls.filter((call) => call.path === 'pins').length === 3
        ? Response.json({ message: 'down' }, { status: 500 })
        : undefined
    await expect(sync(b)).rejects.toThrow('down')
    b.server.before = () => undefined
    expect(await sync(b)).toEqual(SYNCED)
    expect(await b.db.pins.count()).toBe(2)
  })
})

describe('conflicts', () => {
  it('never re-arms a watch that fired on one device during an edit on another', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin({ watch: testWatch() }))
    await sync(a)
    await sync(b)
    await updatePin(a.db, uuid(1), { watch: testWatch({ state: 'fired', firedAt: 5 }) })
    await sync(a)
    await updatePin(b.db, uuid(1), { title: 'Edited later' })
    for (const each of [b, a]) await sync(each)
    for (const each of [a, b]) {
      expect(await only(each)).toMatchObject({ title: 'Edited later', watch: { state: 'fired' } })
    }
  })

  it('deletes again when another device edited a deleted pin', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await sync(a)
    await sync(b)
    await deletePin(a.db, uuid(1))
    // b pulls before a pushes the deletion, then pushes its edit over it.
    await updatePin(b.db, uuid(1), { title: 'Edited' })
    b.server.before = async ({ path }) => {
      if (path !== 'rpc/push_pins') return undefined
      await sync(a)
      // As if b's clock were ahead, so its edit counts as newer than the deletion.
      await database.query('update pins set updated_at = 1')
      return undefined
    }
    await sync(b)
    b.server.before = () => undefined
    for (const each of [a, b]) await sync(each)
    expect(await a.db.pins.count()).toBe(0)
    expect(await b.db.pins.count()).toBe(0)
  })

  it('merges one page pinned on two devices and moves its watch and check', async () => {
    const [a, b] = await pair()
    const watch = testWatch()
    const check = { pinId: uuid(2), watchId: 'w1', nextCheckAt: 5, failures: 0, unreachable: false }
    await savePin(a.db, testPin({ title: 'A' }))
    await savePin(b.db, testPin({ id: uuid(2), title: 'B', watch, shareId: 's', source: 'auto' }))
    await b.db.checks.put(check)
    for (const each of [a, b, a, b]) await sync(each)
    for (const each of [a, b]) {
      expect(await only(each)).toMatchObject({ id: uuid(1), title: 'A', watch, shareId: 's' })
      expect(await each.db.tombstones.toCollection().primaryKeys()).toEqual([uuid(2)])
      expect(await each.db.dismissed.count()).toBe(0)
      expect(await each.db.outbox.count()).toBe(0)
    }
    expect(await b.db.checks.toArray()).toEqual([{ ...check, pinId: uuid(1) }])
  })

  it('does not dismiss a page whose auto pin was merged into another pin', async () => {
    const [a, b] = await pair()
    const c = await connected()
    await savePin(b.db, testPin({ id: uuid(2), source: 'auto' }))
    await sync(b)
    await sync(c)
    await savePin(a.db, testPin())
    await sync(a)
    await sync(c)
    expect((await only(c)).id).toBe(uuid(1))
    expect(await c.db.dismissed.count()).toBe(0)
  })

  it('drops the check of a watch that lost the merge', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin({ watch: testWatch({ id: 'w2', armedAt: 9 }) }))
    await savePin(b.db, testPin({ id: uuid(2), watch: testWatch() }))
    await b.db.checks.put({
      pinId: uuid(2),
      watchId: 'w1',
      nextCheckAt: 5,
      failures: 0,
      unreachable: false,
    })
    for (const each of [a, b]) await sync(each)
    expect((await only(b)).watch?.id).toBe('w2')
    expect(await b.db.checks.count()).toBe(0)
  })

  it('keeps a page pinned again when the server brings back its deleted pin', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin({ id: uuid(1), title: 'Old' }))
    await sync(a)
    const [old] = (await database.query('select * from pins')).rows as Record<string, unknown>[]
    await deletePin(a.db, uuid(1))
    await savePin(a.db, testPin({ id: uuid(2), title: 'New', pinnedAt: 2 }))
    await sync(a)
    await database.query(
      'update pins set updated_at = $1, iv = $2, ciphertext = $3 where pin_id = $4',
      [old?.updated_at, old?.iv, old?.ciphertext, uuid(1)],
    )
    for (const each of [b, a, b]) await sync(each)
    for (const each of [a, b]) {
      expect(await only(each)).toMatchObject({ id: uuid(2), title: 'New' })
    }
  })

  it('does not merge a page pinned again into its deleted pin', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin({ id: uuid(1) }))
    await sync(a)
    await sync(b)
    await deletePin(a.db, uuid(1))
    await savePin(a.db, testPin({ id: uuid(2) }))
    for (const each of [a, b, a]) await sync(each)
    expect((await only(a)).id).toBe(uuid(2))
    expect((await only(b)).id).toBe(uuid(2))
  })

  it('applies a deletion before the pin that replaced it, whatever order they arrive in', async () => {
    const { db } = await device()
    await applyChanges(db, [{ id: uuid(1), updatedAt: 10, pin: testPin() }])
    const pin = testPin({ id: uuid(2) })
    await applyChanges(db, [
      { id: uuid(2), updatedAt: 10, pin },
      { id: uuid(1), updatedAt: 11, pin: null },
    ])
    expect(await db.pins.toArray()).toEqual([pin])
    expect(await db.outbox.count()).toBe(0)
  })

  it('dismisses the page when the deletion of an auto pin arrives', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin({ source: 'auto' }))
    await sync(a)
    await sync(b)
    await deletePin(a.db, uuid(1))
    await sync(a)
    await sync(b)
    expect(await b.db.dismissed.toArray()).toEqual([
      { urlHash: await hashUrl('https://example.com/1') },
    ])
  })
})

type Step = {
  on: 0 | 1 | 2
  do: 'save' | 'edit' | 'delete' | 'arm' | 'fire' | 'import' | 'sync'
  page: number
  at: number
}
const steps: fc.Arbitrary<Step[]> = fc.array(
  fc.record({
    on: fc.constantFrom(0 as const, 1 as const, 2 as const),
    do: fc.constantFrom('save', 'edit', 'delete', 'arm', 'fire', 'import', 'sync', 'sync'),
    page: fc.integer({ min: 1, max: 2 }),
    at: fc.integer({ min: 1, max: 3 }),
  }),
  { maxLength: 25 },
)

const losses = fc.array(fc.boolean(), { maxLength: 20 })

it('brings three devices to the same pins after any history, with requests lost on the way', async () => {
  await fc.assert(
    fc.asyncProperty(steps, losses, async (history, lost) => {
      await resetUsers(database, [ANN])
      await storeVault()
      const group = [await connected(), await connected(), await connected()]
      let requests = 0
      const flaky = ({ path }: Call) => {
        if (path === 'rpc/push_pins' && lost[requests++]) throw new TypeError('lost')
        return undefined
      }
      for (const { server } of group) {
        server.before = flaky
        server.after = flaky
      }

      const fired = new Set<string>()
      for (const step of history) {
        const each = group[step.on] as Device
        const url = `https://example.com/${step.page}`
        const pin = await each.db.pins.get({ url })
        if (step.do === 'sync') await settle(sync(each))
        else if (step.do === 'save')
          await savePin(
            each.db,
            testPin({ id: crypto.randomUUID(), url, pinnedAt: 1_000 + step.at }),
          )
        else if (step.do === 'import')
          await importBackup(each.db, await exportBackup((group[step.at - 1] as Device).db))
        else if (!pin) continue
        else if (step.do === 'edit')
          await updatePin(each.db, pin.id, { title: crypto.randomUUID() })
        else if (step.do === 'delete') await deletePin(each.db, pin.id)
        else if (step.do === 'arm')
          await updatePin(each.db, pin.id, {
            watch: testWatch({ id: crypto.randomUUID(), armedAt: Date.now() }),
          })
        else if (pin.watch) {
          fired.add(pin.watch.id)
          await updatePin(each.db, pin.id, { watch: { ...pin.watch, state: 'fired' } })
        }
      }

      for (const { server } of group) {
        server.before = () => undefined
        server.after = () => {}
      }
      for (let round = 0; round < 4; round++) for (const each of group) await sync(each)

      const [expected, ...others] = await Promise.all(
        group.map(({ db }) => db.pins.orderBy('id').toArray()),
      )
      for (const pins of others) expect(pins).toEqual(expected)
      for (const { db } of group) expect(await db.outbox.count()).toBe(0)
      for (const { watch } of expected ?? []) {
        if (watch && fired.has(watch.id)) expect(watch.state).toBe('fired')
      }
    }),
    { numRuns: 25 },
  )
}, 120_000)

describe('an import followed by signing in', () => {
  const vectors = new Int8Array(384).fill(2)

  it('changes nothing about a pin that the cloud has, also after background work on it', async () => {
    const [laptop, other] = await pair()
    const watch = testWatch({ id: 'old', state: 'fired', firedAt: 5, armedAt: Date.now() + 9e9 })
    await savePin(laptop.db, testPin({ title: 'Old', watch, vectors, pinnedAt: 500 }))
    const backup = await exportBackup(laptop.db)
    const saved = await updatePin(laptop.db, uuid(1), {
      title: 'New',
      watch: testWatch({ id: 'new' }),
      shareId: uuid(7),
    })
    await sync(laptop)

    await importBackup(other.db, backup)
    await improvePin(other.db, uuid(1), { title: 'Old, from a model', structured: 'model' })
    for (const each of [other, laptop, other]) await sync(each)
    expect(await only(laptop)).toEqual(saved)
    expect(await only(other)).toEqual(saved)
  })

  it('gives way to a device that syncs later than the import', async () => {
    const [laptop, other] = await pair()
    await savePin(laptop.db, testPin({ title: 'Old' }))
    const backup = await exportBackup(laptop.db)
    await updatePin(laptop.db, uuid(1), { title: 'New', watch: testWatch() })
    await importBackup(other.db, backup)
    for (const each of [other, laptop, other]) await sync(each)
    for (const each of [laptop, other]) {
      expect(await only(each)).toMatchObject({ title: 'New', watch: { state: 'armed' } })
    }
  })

  it('gives way to another pin of the same page, whichever was made later', async () => {
    const [laptop, other] = await pair()
    await savePin(laptop.db, testPin({ title: 'New', watch: testWatch(), pinnedAt: 400 }))
    await sync(laptop)
    const source = await device(null)
    const fired = testWatch({ id: 'w2', state: 'fired', armedAt: 99 })
    await savePin(
      source.db,
      testPin({ id: uuid(2), title: 'Old', pinnedAt: 500, watch: fired, selection: 'q' }),
    )
    await importBackup(other.db, await exportBackup(source.db))
    for (const each of [other, laptop, other]) await sync(each)
    for (const each of [laptop, other]) {
      expect(await only(each)).toMatchObject({
        id: uuid(1),
        title: 'New',
        watch: { id: 'w1', state: 'armed' },
        selection: 'q',
      })
    }
  })

  it('brings pins to the cloud that exist nowhere else, once', async () => {
    const [laptop, other] = await pair()
    const source = await device(null)
    await savePin(source.db, testPin({ title: 'Only in the file', pinnedAt: 500 }))
    const backup = await exportBackup(source.db)
    await importBackup(other.db, backup)
    // What signing out checks before it empties a browser.
    expect((await only(other)).updatedAt).toBeGreaterThan(0)
    await sync(other)
    expect([...(await fetchVersions(other.supabase)).keys()]).toEqual([uuid(1)])
    await sync(laptop)
    expect((await only(laptop)).title).toBe('Only in the file')

    // A second import of another copy is no newer than the first.
    const third = await connected()
    await importBackup(third.db, backup.replace('Only in the file', 'Zzz'))
    await sync(third)
    expect((await only(third)).title).toBe('Only in the file')
    // A real edit still counts.
    await updatePin(third.db, uuid(1), { title: 'Edited' })
    for (const each of [third, laptop]) await sync(each)
    expect((await only(laptop)).title).toBe('Edited')
  })

  it('does not bring back a pin that was deleted elsewhere', async () => {
    const [laptop, other] = await pair()
    await savePin(laptop.db, testPin())
    const backup = await exportBackup(laptop.db)
    await deletePin(laptop.db, uuid(1))
    await sync(laptop)
    expect(await importBackup(other.db, backup)).toMatchObject({ added: 1 })
    for (const each of [other, laptop]) await sync(each)
    for (const { db } of [laptop, other]) {
      expect(await db.pins.count()).toBe(0)
      expect(await db.outbox.count()).toBe(0)
    }
  })
})

it('lets no background work remove a watch that was just armed on another device', async () => {
  const [a, b] = await pair()
  await savePin(a.db, testPin())
  await sync(a)
  await sync(b)
  await updatePin(a.db, uuid(1), { watch: testWatch() })
  await sync(a)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  await improvePin(b.db, uuid(1), { title: 'From a model', structured: 'model' })
  for (const each of [b, a]) await sync(each)
  for (const each of [a, b]) expect((await only(each)).watch).toMatchObject({ state: 'armed' })
})

describe('a field from a newer version', () => {
  it('survives an edit on a device that does not know it', async () => {
    const [newer, older] = await pair()
    await savePin(newer.db, { ...testPin(), note: { by: 'me' } } as Pin)
    await sync(newer)
    await sync(older)
    await improvePin(older.db, uuid(1), { vectors: new Int8Array(384) })
    await updatePin(older.db, uuid(1), { summary: 'Edited' })
    await savePin(older.db, testPin({ id: uuid(2), title: 'Pinned again' }))
    await sync(older)
    await sync(newer)
    expect(await only(newer)).toMatchObject({ title: 'Pinned again', note: { by: 'me' } })
  })
})

describe('deleteCloudAccount', () => {
  it('removes the cloud copy, keeps the pins and can start over', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await savePin(a.db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    await deletePin(a.db, uuid(2))
    await createShare(a.supabase, a.db, uuid(1))
    await sync(a)
    await deleteCloudAccount(a.supabase, a.db)

    expect(await rows()).toEqual([])
    expect((await database.query('select * from shares')).rows).toEqual([])
    expect((await only(a)).shareId).toBeNull()
    expect(await sync(a)).toEqual({ state: 'signed-out' })
    expect(await sync(b)).toEqual({ state: 'no-vault' })

    // A new vault under a new account gets everything, not only later edits.
    await a.db.outbox.clear()
    const again = new FakeSupabase(database, BEN)
    await signIn(a.db, BEN)
    const supabase = client(again, a.db)
    await createVault(supabase, a.db, PASSPHRASE)
    expect(await syncOnce(supabase, a.db)).toEqual(SYNCED)
    expect((await rows()).map((row) => row.pin_id).sort()).toEqual([uuid(1), uuid(2)])
  })

  it('changes nothing on this device when the server cannot be reached', async () => {
    const [a] = await pair()
    a.server.before = () => {
      throw new TypeError('offline')
    }
    await expect(deleteCloudAccount(a.supabase, a.db)).rejects.toThrow('offline')
    a.server.before = () => undefined
    expect(await sync(a)).toEqual(SYNCED)
  })
})

it('keeps its place when the same vault is unlocked again', async () => {
  const [a] = await pair()
  await savePin(a.db, testPin())
  await sync(a)
  await unlockVault(a.supabase, a.db, PASSPHRASE)
  expect(await a.db.outbox.count()).toBe(0)
})

describe('shares', () => {
  it('publish the title, summary and cleaned URL, readable without signing in', async () => {
    const [a, guest] = [await device(), await device(null)]
    await savePin(
      a.db,
      testPin({
        url: 'https://example.com/1?token=abc',
        title: `${'x'.repeat(499)}😀`,
        text: 'Hidden',
      }),
    )
    const id = await createShare(a.supabase, a.db, uuid(1))
    expect((await only(a)).shareId).toBe(id)
    expect(await getShare(guest.supabase, id)).toEqual({
      title: `${'x'.repeat(499)}\ufffd`,
      summary: '',
      url: 'https://example.com/1',
      createdAt: expect.any(String),
    })
    expect(await createShare(a.supabase, a.db, uuid(1))).toBe(id)

    await deleteShare(a.supabase, a.db, uuid(1))
    expect((await only(a)).shareId).toBeNull()
    expect(await getShare(guest.supabase, id)).toBeNull()
    await deleteShare(a.supabase, a.db, uuid(1))
  })

  it('can be found and deleted after an edit elsewhere made the pin forget them', async () => {
    const [a, b] = await pair()
    await savePin(a.db, testPin())
    await sync(a)
    await sync(b)
    const id = await createShare(a.supabase, a.db, uuid(1))
    await sync(a)
    await updatePin(b.db, uuid(1), { title: 'Edited later' })
    await sync(b)
    await sync(a)
    expect((await only(a)).shareId).toBeNull()

    expect(await listShares(b.supabase)).toEqual([
      {
        id,
        title: 'Title',
        summary: '',
        url: 'https://example.com/1',
        createdAt: expect.any(String),
      },
    ])
    await deleteShareById(b.supabase, b.db, id)
    expect(await listShares(b.supabase)).toEqual([])
    expect(await getShare(a.supabase, id)).toBeNull()
  })

  it('are cleared from the pin when deleted by id', async () => {
    const a = await device()
    await savePin(a.db, testPin())
    await deleteShareById(a.supabase, a.db, await createShare(a.supabase, a.db, uuid(1)))
    expect((await only(a)).shareId).toBeNull()
  })

  it('are not reported as deleted from another account', async () => {
    const [ann, ben] = [await device(), await device(BEN)]
    await savePin(ann.db, testPin())
    const id = await createShare(ann.supabase, ann.db, uuid(1))
    // The same device, now signed in as Ben.
    await expect(deleteShare(ben.supabase, ann.db, uuid(1))).rejects.toThrow('another account')
    expect((await only(ann)).shareId).toBe(id)
  })

  it('can be asked for again at the limit', async () => {
    const a = await device()
    await savePin(a.db, testPin())
    const id = await createShare(a.supabase, a.db, uuid(1))
    await database.query(
      `insert into shares (user_id, title, summary, url)
        select $1, '', '', 'https://a.com' from generate_series(1, 99)`,
      [ANN],
    )
    expect(await createShare(a.supabase, a.db, uuid(1))).toBe(id)
    await database.query('delete from shares where id = $1', [id])
    await database.query(
      `insert into shares (user_id, title, summary, url) values ($1, '', '', 'https://a.com')`,
      [ANN],
    )
    await expect(createShare(a.supabase, a.db, uuid(1))).rejects.toBeInstanceOf(ShareLimitError)
  })

  it('stop at the limit with an error of their own', async () => {
    const a = await device()
    await savePin(a.db, testPin())
    await database.query(
      `insert into shares (user_id, title, summary, url)
        select $1, '', '', 'https://a.com' from generate_series(1, 100)`,
      [ANN],
    )
    await expect(createShare(a.supabase, a.db, uuid(1))).rejects.toBeInstanceOf(ShareLimitError)
    expect((await only(a)).shareId).toBeNull()
  })

  it('stay deletable when the answer to creating one was lost', async () => {
    const a = await device()
    await savePin(a.db, testPin())
    a.server.after = () => {
      throw new TypeError('connection lost')
    }
    await expect(createShare(a.supabase, a.db, uuid(1))).rejects.toThrow('connection lost')
    a.server.after = () => {}
    const { shareId } = await only(a)
    expect(await getShare(a.supabase, shareId as string)).not.toBeNull()
    await deleteShare(a.supabase, a.db, uuid(1))
    expect(await getShare(a.supabase, shareId as string)).toBeNull()
  })

  it('leave no trace on the pin when the server refuses', async () => {
    const guest = await device(null)
    await savePin(guest.db, testPin())
    await expect(createShare(guest.supabase, guest.db, uuid(1))).rejects.toMatchObject({
      code: '42501',
    })
    expect((await only(guest)).shareId).toBeNull()
  })

  it('need a pin that exists and an id that could', async () => {
    const a = await device()
    await expect(createShare(a.supabase, a.db, uuid(1))).rejects.toThrow('no longer exists')
    expect(await getShare(a.supabase, 'nonsense')).toBeNull()
    expect(a.server.calls).toEqual([])
  })
})

it('lists the version of every pin that the cloud has, page by page', async () => {
  const [ann] = await pair()
  await savePin(ann.db, testPin())
  await sync(ann)
  // More than one page of rows, without encrypting each.
  await database.query(
    `insert into pins (user_id, pin_id, updated_at, rev, iv, ciphertext)
     select $1, gen_random_uuid(), n, 1000 + n, 'iv', 'text' from generate_series(1, 2100) n`,
    [ANN],
  )
  ann.server.calls.length = 0
  const versions = await fetchVersions(ann.supabase)
  expect(versions.size).toBe(2101)
  expect(versions.get(testPin().id)).toBe((await only(ann)).updatedAt)
  expect(ann.server.calls.length).toBeGreaterThan(2)
  expect((await fetchVersions((await device(BEN)).supabase)).size).toBe(0)
})

it('stops listing versions when the server keeps sending the same page', async () => {
  const a = await device()
  let pages = 0
  a.server.before = () => {
    if (++pages > 5) throw new Error('still listing')
    return Response.json([{ pin_id: uuid(1), updated_at: 1, rev: 1 }])
  }
  await expect(fetchVersions(a.supabase)).rejects.toThrow('did not move forward')
})
