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

async function build(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.resetModules()
  cloud = await import('./cloud')
  ;({ deleteEverything } = await import('./delete-everything'))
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

  it('follows shortly after a change', async () => {
    cloud.syncAfterChanges(db)
    await savePin(db, testPin('a'))
    await vi.waitFor(async () => expect(await browser.alarms.get('sync-soon')).toBeTruthy())
  })
})

describe('shared pages', () => {
  beforeEach(() => build(CONFIGURED))

  it('gives the link, once signed in', async () => {
    expect(await cloud.share(db, 'a')).toEqual({ ok: true, url: 'https://pin.example/s/share-1' })
    signedIn.session = null
    expect(await cloud.share(db, 'a')).toEqual({ ok: false, reason: 'Sign in first.' })
  })

  it('takes down the page of a deleted pin', async () => {
    expect(await cloud.retireShare(db, 's1')).toBe(true)
    expect(deleteRow).toHaveBeenCalledTimes(1)
    expect(await getSetting(db, 'sharesToDelete')).toEqual([])
  })

  it.each([
    ['offline', () => deleteRow.mockRejectedValueOnce(new Error('offline'))],
    ['signed out', () => (signedIn.session = null)],
    ['another account', () => core.getShare.mockResolvedValueOnce({ title: 'still up' })],
  ])('remembers the page when it is still up: %s', async (_, prevent) => {
    prevent()
    expect(await cloud.retireShare(db, 's1')).toBe(false)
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

  it('empties the cloud, every table but one flag, and the site permissions', async () => {
    expect(await deleteEverything(db, true)).toEqual({ ok: true })
    expect(core.deleteCloudAccount).toHaveBeenCalled()
    expect(await db.settings.toArray()).toEqual([{ key: 'captureActive', value: false }])
    await db.settings.clear()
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
