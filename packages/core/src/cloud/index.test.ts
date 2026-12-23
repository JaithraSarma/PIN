import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deletePin, emptyDatabase, PinDb, savePin } from '../db.ts'
import { ShareLimitError } from '../sync/index.ts'
import { testPin, uuid } from '../sync/testing.ts'
import { type Cloud, type CloudOptions, createCloud, readPublicPage } from './index.ts'

const core = vi.hoisted(() => ({
  syncOnce: vi.fn(),
  createShare: vi.fn(),
  deleteCloudAccount: vi.fn(),
  getShare: vi.fn(),
  listShares: vi.fn(),
  deleteShareById: vi.fn(),
  createVault: vi.fn(),
  unlockVault: vi.fn(),
  fetchVersions: vi.fn(),
}))
vi.mock('../sync/index.ts', async (load) => ({ ...(await load<object>()), ...core }))
const signedIn = vi.hoisted(() => ({ session: null as object | null }))
const deleteRow = vi.hoisted(() => vi.fn())
const auth = vi.hoisted(() => ({ signInWithOtp: vi.fn(), verifyOtp: vi.fn() }))
vi.mock('@supabase/supabase-js', async (load) => ({
  ...(await load<object>()),
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: signedIn }),
      signOut: async () => ({ error: null }),
      ...auth,
    },
    from: () => ({ delete: () => ({ eq: () => ({ throwOnError: deleteRow }) }) }),
  }),
}))

const OPTIONS: CloudOptions = {
  supabaseUrl: 'https://cloud.example',
  anonKey: 'anon',
  webUrl: 'https://pin.example',
}
let db: PinDb
let cloud: Cloud

const setting = async (key: string) => (await db.settings.get(key))?.value

beforeEach(async () => {
  db = new PinDb(crypto.randomUUID())
  cloud = createCloud(db, OPTIONS)
  signedIn.session = {}
  // The mocked client keeps its session elsewhere, but the real one keeps it here.
  await db.settings.put({ key: 'auth:session', value: '{}' })
  core.syncOnce.mockReset().mockResolvedValue({ state: 'synced', unreadable: 0, rejected: 0 })
  core.createShare.mockReset().mockResolvedValue('share-1')
  core.deleteCloudAccount.mockReset().mockResolvedValue(undefined)
  // By default the cloud has what this browser has.
  core.fetchVersions.mockReset().mockImplementation(async () => {
    const pins = await db.pins.toArray()
    return new Map(pins.map((pin) => [pin.id, pin.updatedAt]))
  })
  core.getShare.mockReset().mockResolvedValue(null)
  core.deleteShareById.mockReset().mockResolvedValue(undefined)
  for (const send of [core.createVault, core.unlockVault, ...Object.values(auth)]) send.mockClear()
  deleteRow.mockReset().mockResolvedValue(undefined)
  vi.spyOn(console, 'warn').mockReturnValue()
  vi.spyOn(console, 'error').mockReturnValue()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.delete()
})

describe('sync', () => {
  it('records the counts', async () => {
    core.syncOnce.mockResolvedValue({ state: 'synced', unreadable: 2, rejected: 1 })
    expect(await cloud.sync()).toEqual({ ok: true })
    expect(await setting('syncStatus')).toMatchObject({ unreadable: 2, rejected: 1 })
  })

  it('says so when the cloud is full', async () => {
    const full = { state: 'synced', unreadable: 0, rejected: 3, full: true }
    core.syncOnce.mockResolvedValue(full)
    expect(await cloud.sync()).toEqual({ ok: true, notice: expect.stringContaining('full') })
    expect(await setting('syncStatus')).toMatchObject(full)
  })

  it('waits longer after each failure', async () => {
    const onSyncFailed = vi.fn(async () => {})
    cloud = createCloud(db, { ...OPTIONS, onSyncFailed })
    core.syncOnce.mockRejectedValue(new Error('down'))
    expect(await cloud.sync()).toMatchObject({ ok: false })
    await cloud.sync()
    const status = (await setting('syncStatus')) as { at: number; retryAt: number }
    expect(status).toMatchObject({ state: 'failed', failures: 2 })
    expect(Math.round((status.retryAt - status.at) / 60_000)).toBe(2)
    expect(onSyncFailed).toHaveBeenLastCalledWith(status.retryAt)
  })

  it('sends nothing without consent', async () => {
    cloud = createCloud(db, { ...OPTIONS, hasConsent: async () => false })
    const refused = { ok: false, reason: expect.stringContaining('permission') }
    expect(await cloud.sync()).toEqual(refused)
    expect(await cloud.share('a')).toEqual(refused)
    expect(await cloud.sendCode('a@example.com')).toEqual(refused)
    expect(await cloud.signIn('a@example.com', '123456')).toEqual(refused)
    expect(await cloud.createVault('correct horse battery')).toEqual(refused)
    expect(await cloud.unlockVault('correct horse battery')).toEqual(refused)
    for (const send of [...Object.values(core), ...Object.values(auth)]) {
      expect(send).not.toHaveBeenCalled()
    }
    expect(await setting('syncStatus')).toBeUndefined()
  })

  it('no longer says that it is synced once consent is gone, until it is back', async () => {
    const hasConsent = vi.fn(async () => true)
    cloud = createCloud(db, { ...OPTIONS, hasConsent })
    await cloud.sync()
    hasConsent.mockResolvedValue(false)
    await cloud.sync()
    expect(await setting('syncStatus')).toMatchObject({ state: 'no-consent' })
    hasConsent.mockResolvedValue(true)
    await cloud.sync()
    expect(await setting('syncStatus')).toMatchObject({ state: 'synced' })
  })
})

it.each([
  ['fails', () => Promise.reject(new Error('the connection is gone'))],
  ['works', () => Promise.resolve({ state: 'synced', unreadable: 0, rejected: 0, full: false })],
])('leaves nothing behind when everything is deleted during a sync that %s', async (_, end) => {
  let finish = () => {}
  core.syncOnce.mockImplementation(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return end()
  })
  const onSyncFailed = vi.fn(async () => {})
  cloud = createCloud(db, { ...OPTIONS, onSyncFailed })
  const running = cloud.sync()
  await vi.waitFor(() => expect(core.syncOnce).toHaveBeenCalled())
  await emptyDatabase(db)
  finish()
  await running
  expect(await db.settings.count()).toBe(0)
  expect(onSyncFailed).not.toHaveBeenCalled()
})

it('notices when the session has ended', async () => {
  await cloud.sync()
  core.syncOnce.mockImplementation(async () => {
    await db.settings.delete('auth:session')
    return { state: 'signed-out' }
  })
  await cloud.sync()
  expect(await setting('syncStatus')).toMatchObject({ state: 'signed-out' })
})

describe('public pages', () => {
  it('gives the link, once signed in', async () => {
    expect(await cloud.share('a')).toEqual({ ok: true, url: 'https://pin.example/s/share-1' })
    signedIn.session = null
    expect(await cloud.share('a')).toEqual({ ok: false, reason: 'Sign in first.' })
  })

  it('says so when there are too many', async () => {
    core.createShare.mockRejectedValue(new ShareLimitError())
    expect(await cloud.share('a')).toEqual({
      ok: false,
      reason: expect.stringContaining('100 shared pages'),
    })
  })

  it('lists them and removes one, also when its pin is gone', async () => {
    const page = { id: 's1', title: 'Lamp', url: 'https://shop.example/a' }
    const createdAt = '2027-01-10T00:00:00+00:00'
    core.listShares.mockResolvedValue([{ ...page, summary: 'A lamp.', createdAt }])
    expect(await cloud.listShares()).toEqual({
      ok: true,
      shares: [{ ...page, createdAt: Date.UTC(2027, 0, 10) }],
    })
    await db.settings.put({ key: 'sharesToDelete', value: ['s1', 's2'] })
    expect(await cloud.removeShare('s1')).toEqual({ ok: true })
    expect(core.deleteShareById).toHaveBeenCalledWith(expect.anything(), db, 's1')
    expect(await setting('sharesToDelete')).toEqual(['s2'])
    signedIn.session = null
    expect(await cloud.listShares()).toEqual({ ok: false, reason: 'Sign in first.' })
    expect(await cloud.removeShare('s1')).toEqual({ ok: false, reason: 'Sign in first.' })
  })
})

describe('deleting a pin with a public page', () => {
  const id = testPin().id
  beforeEach(() => savePin(db, testPin({ shareId: 's1' })))

  it('takes down the page', async () => {
    expect(await cloud.deletePin(id)).toEqual({ ok: true })
    expect(deleteRow).toHaveBeenCalledTimes(1)
    expect(await setting('sharesToDelete')).toEqual([])
  })

  it('deletes the pin before it waits for the server', async () => {
    deleteRow.mockReturnValue(new Promise(() => {}))
    void cloud.deletePin(id)
    await vi.waitFor(() => expect(deleteRow).toHaveBeenCalled())
    expect(await db.pins.count()).toBe(0)
    expect(await setting('sharesToDelete')).toEqual(['s1'])
  })

  it.each([
    ['offline', () => deleteRow.mockRejectedValueOnce(new Error('offline'))],
    ['signed out', () => (signedIn.session = null)],
    ['another account', () => core.getShare.mockResolvedValueOnce({ title: 'still up' })],
  ])('remembers the page when it is still up: %s', async (_, prevent) => {
    prevent()
    expect(await cloud.deletePin(id)).toEqual({
      ok: true,
      notice: expect.stringContaining('still up'),
    })
    expect(await db.pins.count()).toBe(0)
    expect(await setting('sharesToDelete')).toEqual(['s1'])
    signedIn.session = {}
    await cloud.sync()
    expect(await setting('sharesToDelete')).toEqual([])
  })
})

it('deletes the cloud copy, and asks to sign in when there may be one', async () => {
  expect(await cloud.deleteCloudCopy()).toEqual({ ok: true })
  expect(core.deleteCloudAccount).toHaveBeenCalled()
  core.deleteCloudAccount.mockRejectedValue(new Error('offline'))
  expect(await cloud.deleteCloudCopy()).toMatchObject({ ok: false })
  signedIn.session = null
  expect(await cloud.deleteCloudCopy()).toEqual({ ok: true })
  await db.settings.put({ key: 'sync', value: {} })
  expect(await cloud.deleteCloudCopy()).toMatchObject({
    ok: false,
    reason: expect.stringContaining('Sign in'),
  })
})

describe('signing out and removing the pins', () => {
  const rows = async () => (await Promise.all(db.tables.map((table) => table.count()))).join('')
  const connect = () => db.settings.put({ key: 'sync', value: {} })

  it('empties the browser once the cloud has everything', async () => {
    await connect()
    await savePin(db, testPin())
    core.syncOnce.mockImplementation(async () => {
      await db.outbox.clear()
      return { state: 'synced', unreadable: 0, rejected: 0, full: false }
    })
    expect(await cloud.signOutAndRemove()).toEqual({ ok: true })
    expect(await rows()).toMatch(/^0+$/)
  })

  const synced = { state: 'synced', unreadable: 0, rejected: 0, full: false }

  it.each([
    ['too large or no room', async () => ({ ...synced, rejected: 2 })],
    ['offline', async () => Promise.reject(new Error('offline'))],
  ])('says how many pins are nowhere else: %s', async (_, syncOnce) => {
    await connect()
    core.syncOnce.mockImplementation(syncOnce)
    await savePin(db, testPin())
    await savePin(db, testPin({ id: uuid(2), url: 'https://example.com/2' }))
    expect(await cloud.signOutAndRemove()).toEqual({
      ok: false,
      reason: expect.stringContaining('2 pins are only in this browser'),
    })
    expect(await db.pins.count()).toBe(2)
    expect(await setting('syncStatus')).not.toMatchObject({ state: 'signed-out' })
  })

  // The outbox is empty in all of these, because everything was in the cloud once. Another device
  // may have deleted the account since then.
  it.each([
    ['offline', async () => Promise.reject(new Error('offline'))],
    ['the session has expired', async () => ({ state: 'signed-out' })],
    ['the cloud copy is gone', async () => ({ state: 'no-vault' })],
    ['there is another vault', async () => ({ state: 'locked' })],
    ['a pin in the cloud is damaged', async () => ({ ...synced, unreadable: 1 })],
  ])('removes nothing unless the cloud was just seen to have it: %s', async (_, syncOnce) => {
    await connect()
    await savePin(db, testPin())
    core.syncOnce.mockImplementation(async () => {
      await db.outbox.clear()
      return synced
    })
    expect(await cloud.sync()).toEqual({ ok: true })
    core.syncOnce.mockImplementation(syncOnce)
    expect(await cloud.signOutAndRemove()).toEqual({
      ok: false,
      reason: expect.stringContaining('Nothing was removed'),
    })
    expect(await db.pins.count()).toBe(1)
  })

  it.each([
    ['lost, or an old backup was restored', () => new Map()],
    ['kept in an older version', (at: number) => new Map([[testPin().id, at - 1]])],
  ])('looks for each pin in the cloud, and sends one again that was %s', async (_, inCloud) => {
    await connect()
    const { updatedAt } = await savePin(db, testPin())
    await db.outbox.clear()
    core.syncOnce.mockResolvedValue(synced)
    core.fetchVersions.mockResolvedValue(inCloud(updatedAt))
    expect(await cloud.signOutAndRemove()).toEqual({
      ok: false,
      reason: expect.stringContaining('1 pin is only in this browser'),
    })
    expect(await db.pins.count()).toBe(1)
    expect(await db.outbox.toArray()).toEqual([{ pinId: testPin().id, updatedAt, deleted: false }])
  })

  it('stays signed in when a pin arrives at the last moment, so the reason can be read', async () => {
    await connect()
    core.syncOnce.mockResolvedValue(synced)
    core.fetchVersions.mockImplementation(async () => {
      await savePin(db, testPin())
      return new Map()
    })
    expect(await cloud.signOutAndRemove()).toMatchObject({ ok: false })
    expect(await db.pins.count()).toBe(1)
    expect(await setting('auth:session')).toBeDefined()
    expect(await setting('syncStatus')).toMatchObject({ state: 'synced' })
  })

  it('removes nothing when the cloud cannot be asked', async () => {
    await connect()
    await savePin(db, testPin())
    await db.outbox.clear()
    core.syncOnce.mockResolvedValue(synced)
    core.fetchVersions.mockRejectedValue(new Error('offline'))
    expect(await cloud.signOutAndRemove()).toMatchObject({ ok: false })
    expect(await db.pins.count()).toBe(1)
  })

  it('does not trust a sync that was already running', async () => {
    await connect()
    await savePin(db, testPin())
    await db.outbox.clear()
    core.syncOnce.mockResolvedValueOnce(synced).mockRejectedValue(new Error('offline'))
    const running = cloud.sync()
    expect(await cloud.signOutAndRemove()).toMatchObject({ ok: false })
    await running
    expect(await db.pins.count()).toBe(1)
  })

  it('does not forget a deletion that the cloud has not heard of', async () => {
    await connect()
    await savePin(db, testPin())
    await deletePin(db, testPin().id)
    expect(await cloud.signOutAndRemove()).toMatchObject({
      ok: false,
      reason: expect.stringContaining('deleted here'),
    })
  })
})

it('reads a public page for a visitor, and does not hide a failure', async () => {
  const share = {
    title: 'Lamp',
    summary: '',
    url: 'https://shop.example/',
    createdAt: '2026-12-23',
  }
  core.getShare.mockResolvedValueOnce(share)
  expect(await readPublicPage(OPTIONS, uuid(1))).toEqual(share)
  expect(core.getShare).toHaveBeenCalledWith(expect.anything(), uuid(1))
  core.getShare.mockRejectedValueOnce(new Error('offline'))
  await expect(readPublicPage(OPTIONS, uuid(1))).rejects.toThrow('offline')
})
