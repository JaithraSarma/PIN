import 'fake-indexeddb/auto'
import { PinDb, savePin } from '@pin/core/db'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { getSetting, setSetting } from '../../utils/settings'
import { testPin } from './testing'

const core = vi.hoisted(() => ({
  syncOnce: vi.fn(),
  createShare: vi.fn(),
  deleteCloudAccount: vi.fn(),
  getShare: vi.fn(),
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

beforeEach(async () => {
  fakeBrowser.reset()
  db = new PinDb(crypto.randomUUID())
  signedIn.session = {}
  // The mocked client keeps its session elsewhere, but the real one keeps it here.
  await db.settings.put({ key: 'auth:session', value: '{}' })
  core.syncOnce.mockReset().mockResolvedValue({ state: 'synced', unreadable: 0, rejected: 0 })
  core.createShare.mockReset().mockResolvedValue('share-1')
  core.deleteCloudAccount.mockReset().mockResolvedValue(undefined)
  core.getShare.mockReset().mockResolvedValue(null)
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
  expect(await cloud.sendCode(db, 'a@example.com')).toEqual(refused)
  expect(await cloud.signIn(db, 'a@example.com', '123456')).toEqual(refused)
  expect(await cloud.openVaultWith(db, 'correct horse battery', 'create')).toEqual(refused)
  expect(core.syncOnce).not.toHaveBeenCalled()
  expect(core.createShare).not.toHaveBeenCalled()
})

it('deletes a pin together with its public page', async () => {
  await build(CONFIGURED)
  await savePin(db, testPin('a', { shareId: 's1' }))
  expect(await removePin(db, 'a')).toEqual({ ok: true })
  expect(await db.pins.count()).toBe(0)
  expect(deleteRow).toHaveBeenCalledTimes(1)
})

it('shows that sync has stopped for lack of consent', async () => {
  await build({ ...CONFIGURED, BROWSER: 'firefox' })
  await setSetting(db, 'syncStatus', {
    state: 'synced',
    at: 1,
    unreadable: 0,
    rejected: 0,
    full: false,
  })
  await cloud.sync(db)
  const { readStatus } = await import('../../utils/settings')
  expect((await readStatus(db)).sync).toMatchObject({ state: 'no-consent' })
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

  it('takes back the consent to send data, which only Firefox knows', async () => {
    expect(await deleteEverything(db, false)).toEqual({ ok: true })
    expect(browser.permissions.remove).toHaveBeenCalledTimes(1)
    await build({ ...CONFIGURED, BROWSER: 'firefox' })
    expect(await deleteEverything(db, false)).toEqual({ ok: true })
    expect(browser.permissions.remove).toHaveBeenCalledWith({
      data_collection: expect.arrayContaining(['authenticationInfo', 'websiteContent']),
    })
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
