import 'fake-indexeddb/auto'
import { PinDb, savePin } from '@pin/core/db'
import { ShareLimitError } from '@pin/core/sync'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { getSetting, setSetting } from '../../utils/settings'
import { never, testPin } from './testing'

const core = vi.hoisted(() => ({
  syncOnce: vi.fn(),
  createShare: vi.fn(),
  deleteCloudAccount: vi.fn(),
  getShare: vi.fn(),
  listShares: vi.fn(),
  deleteShareById: vi.fn(),
}))
vi.mock('@pin/core/sync', async (load) => ({ ...(await load<object>()), ...core }))
const signedIn = vi.hoisted(() => ({ session: null as object | null }))
const deleteRow = vi.hoisted(() => vi.fn())
vi.mock('@supabase/supabase-js', async (load) => ({
  ...(await load<object>()),
  createClient: () => ({
    auth: { getSession: async () => ({ data: signedIn }) },
    from: () => ({ delete: () => ({ eq: () => ({ throwOnError: deleteRow }) }) }),
  }),
}))

let db: PinDb
let cloud: typeof import('./cloud')
let deleteEverything: typeof import('./delete-everything').deleteEverything
let removePin: typeof import('./remove-pin').removePin

async function build(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.resetModules()
  cloud = await import('./cloud')
  ;({ deleteEverything } = await import('./delete-everything'))
  ;({ removePin } = await import('./remove-pin'))
}
const CONFIGURED = {
  WXT_SUPABASE_URL: 'https://cloud.example',
  WXT_SUPABASE_ANON_KEY: 'anon',
  WXT_WEB_URL: 'https://pin.example',
}

beforeEach(() => {
  fakeBrowser.reset()
  db = new PinDb(crypto.randomUUID())
  signedIn.session = {}
  core.syncOnce.mockReset().mockResolvedValue({ state: 'synced', unreadable: 0, rejected: 0 })
  core.createShare.mockReset().mockResolvedValue('share-1')
  core.deleteCloudAccount.mockReset().mockResolvedValue(undefined)
  core.getShare.mockReset().mockResolvedValue(null)
  core.deleteShareById.mockReset().mockResolvedValue(undefined)
  deleteRow.mockReset().mockResolvedValue(undefined)
  vi.spyOn(console, 'warn').mockReturnValue()
  vi.spyOn(console, 'error').mockReturnValue()
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({} as never)
  vi.spyOn(browser.scripting, 'getRegisteredContentScripts').mockImplementation(async () => [])
  vi.spyOn(browser.permissions, 'getAll').mockImplementation(async () => ({
    origins: ['https://shop.example/*'],
  }))
  vi.spyOn(browser.permissions, 'remove').mockImplementation(async () => true)
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await db.delete()
})

it('says so when the build has no cloud', async () => {
  await build({ WXT_SUPABASE_URL: '', WXT_SUPABASE_ANON_KEY: '', WXT_WEB_URL: '' })
  const missing = { ok: false, reason: expect.stringContaining('not available in this build') }
  expect(await cloud.sync(db)).toEqual(missing)
  expect(await cloud.share(db, 'a')).toEqual(missing)
  expect(await cloud.sendCode(db, 'a@example.com')).toEqual(missing)
  expect(await deleteEverything(db, true)).toEqual({ ok: true })
})

describe('sync', () => {
  beforeEach(() => build(CONFIGURED))

  it('records the counts', async () => {
    core.syncOnce.mockResolvedValue({ state: 'synced', unreadable: 2, rejected: 1 })
    expect(await cloud.sync(db)).toEqual({ ok: true })
    expect(await getSetting(db, 'syncStatus')).toMatchObject({ unreadable: 2, rejected: 1 })
  })

  it('backs off after a failure, except when the user asks', async () => {
    core.syncOnce.mockRejectedValue(new Error('down'))
    expect(await cloud.sync(db)).toMatchObject({ ok: false })
    expect(await getSetting(db, 'syncStatus')).toMatchObject({ state: 'failed', failures: 1 })
    expect(await browser.alarms.get('sync-soon')).toBeTruthy()
    await cloud.syncUnlessWaiting(db)
    expect(core.syncOnce).toHaveBeenCalledTimes(1)
    await cloud.sync(db)
    expect(await getSetting(db, 'syncStatus')).toMatchObject({ state: 'failed', failures: 2 })
  })

  it('tries again on time when a change brings the alarm forward', async () => {
    core.syncOnce.mockRejectedValue(new Error('down'))
    await cloud.sync(db)
    const status = await getSetting(db, 'syncStatus')
    // What a change does. The alarm then rings while the server is still left alone.
    await browser.alarms.create('sync-soon', { when: 1 })
    await cloud.syncUnlessWaiting(db)
    expect(core.syncOnce).toHaveBeenCalledTimes(1)
    expect((await browser.alarms.get('sync-soon'))?.scheduledTime).toBe(
      status?.state === 'failed' && status.retryAt,
    )
  })

  it('says so when the cloud is full', async () => {
    const full = { state: 'synced', unreadable: 0, rejected: 3, full: true }
    core.syncOnce.mockResolvedValue(full)
    expect(await cloud.sync(db)).toEqual({ ok: true, notice: expect.stringContaining('full') })
    expect(await getSetting(db, 'syncStatus')).toMatchObject(full)
  })

  it('keeps the worker awake', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const awake = vi
      .spyOn(browser.runtime, 'getPlatformInfo')
      .mockImplementation(async () => ({}) as never)
    core.syncOnce.mockImplementation(async () => {
      vi.advanceTimersByTime(60_000)
      return { state: 'signed-out' }
    })
    await cloud.sync(db)
    expect(awake).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('follows shortly after a change', async () => {
    cloud.syncAfterChanges(db)
    await savePin(db, testPin('a'))
    await vi.waitFor(async () => expect(await browser.alarms.get('sync-soon')).toBeTruthy())
  })
})

it('sends the cloud nothing in Firefox until the user has agreed there', async () => {
  await build({ ...CONFIGURED, BROWSER: 'firefox' })
  const refused = { ok: false, reason: expect.stringContaining('permission') }
  expect(await cloud.sync(db)).toEqual(refused)
  expect(await cloud.share(db, 'a')).toEqual(refused)
  expect(core.syncOnce).not.toHaveBeenCalled()
  expect(core.createShare).not.toHaveBeenCalled()
})

describe('shared pages', () => {
  beforeEach(() => build(CONFIGURED))

  it('gives the link, once signed in', async () => {
    expect(await cloud.share(db, 'a')).toEqual({ ok: true, url: 'https://pin.example/s/share-1' })
    signedIn.session = null
    expect(await cloud.share(db, 'a')).toEqual({ ok: false, reason: 'Sign in first.' })
  })

  it('says so when there are too many', async () => {
    core.createShare.mockRejectedValue(new ShareLimitError())
    expect(await cloud.share(db, 'a')).toEqual({
      ok: false,
      reason: expect.stringContaining('100 shared pages'),
    })
  })

  it('lists them and removes one, also when its pin is gone', async () => {
    const page = { id: 's1', title: 'Lamp', url: 'https://shop.example/a' }
    const createdAt = '2027-01-10T00:00:00+00:00'
    core.listShares.mockResolvedValue([{ ...page, summary: 'A lamp.', createdAt }])
    expect(await cloud.listShares(db)).toEqual({
      ok: true,
      shares: [{ ...page, createdAt: Date.UTC(2027, 0, 10) }],
    })
    await setSetting(db, 'sharesToDelete', ['s1', 's2'])
    expect(await cloud.removeShare(db, 's1')).toEqual({ ok: true })
    expect(core.deleteShareById).toHaveBeenCalledWith(expect.anything(), db, 's1')
    expect(await getSetting(db, 'sharesToDelete')).toEqual(['s2'])
    signedIn.session = null
    expect(await cloud.listShares(db)).toEqual({ ok: false, reason: 'Sign in first.' })
    expect(await cloud.removeShare(db, 's1')).toEqual({ ok: false, reason: 'Sign in first.' })
  })

  it('takes down the page of a deleted pin', async () => {
    await savePin(db, testPin('a', { shareId: 's1' }))
    expect(await removePin(db, 'a')).toEqual({ ok: true })
    expect(deleteRow).toHaveBeenCalledTimes(1)
    expect(await getSetting(db, 'sharesToDelete')).toEqual([])
  })

  it('deletes the pin before it waits for the server', async () => {
    await savePin(db, testPin('a', { shareId: 's1' }))
    deleteRow.mockReturnValue(never)
    void removePin(db, 'a')
    await vi.waitFor(() => expect(deleteRow).toHaveBeenCalled())
    expect(await db.pins.count()).toBe(0)
    expect(await getSetting(db, 'sharesToDelete')).toEqual(['s1'])
  })

  it.each([
    ['offline', () => deleteRow.mockRejectedValueOnce(new Error('offline'))],
    ['signed out', () => (signedIn.session = null)],
    ['another account', () => core.getShare.mockResolvedValueOnce({ title: 'still up' })],
  ])('remembers the page when it is still up: %s', async (_, prevent) => {
    prevent()
    await savePin(db, testPin('a', { shareId: 's1' }))
    expect(await removePin(db, 'a')).toEqual({
      ok: true,
      notice: expect.stringContaining('still up'),
    })
    expect(await db.pins.count()).toBe(0)
    expect(await getSetting(db, 'sharesToDelete')).toEqual(['s1'])
    signedIn.session = {}
    await cloud.sync(db)
    expect(await getSetting(db, 'sharesToDelete')).toEqual([])
  })
})

describe('deleting everything', () => {
  beforeEach(async () => {
    await build(CONFIGURED)
    await savePin(db, testPin('a'))
    await setSetting(db, 'groqKey', 'gsk_x')
  })
  const rows = async () => (await Promise.all(db.tables.map((table) => table.count()))).join('')

  it('empties the cloud, every table, and the site permissions', async () => {
    expect(await deleteEverything(db, true)).toEqual({ ok: true })
    expect(core.deleteCloudAccount).toHaveBeenCalled()
    expect(await rows()).toMatch(/^0+$/)
    expect(browser.permissions.remove).toHaveBeenCalledWith({ origins: ['https://shop.example/*'] })
  })

  it('changes nothing when the cloud copy cannot be deleted', async () => {
    core.deleteCloudAccount.mockRejectedValue(new Error('offline'))
    expect(await deleteEverything(db, true)).toMatchObject({ ok: false })
    signedIn.session = null
    await db.settings.put({ key: 'sync', value: {} })
    expect(await deleteEverything(db, true)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('Sign in'),
    })
    expect(await db.pins.count()).toBe(1)
    expect(await deleteEverything(db, false)).toEqual({ ok: true })
    expect(await db.pins.count()).toBe(0)
  })
})
