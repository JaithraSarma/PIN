import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PinDb, savePin } from '../db.ts'
import { testPin } from '../sync/testing.ts'
import { type Cloud, createCloud } from './index.ts'

/** With the real client, which renews an expired session by itself as soon as it exists. */
const request = vi.fn<typeof fetch>()
let db: PinDb

beforeEach(async () => {
  db = new PinDb(crypto.randomUUID())
  request.mockReset().mockImplementation(async () => Response.json({}, { status: 400 }))
  vi.stubGlobal('fetch', request)
  vi.spyOn(console, 'warn').mockReturnValue()
  vi.spyOn(console, 'error').mockReturnValue()
  const session = {
    access_token: 'a.b.c',
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 1,
    user: { id: 'user' },
  }
  await db.settings.put({ key: 'auth:sb-cloud-auth-token', value: JSON.stringify(session) })
  await savePin(db, testPin())
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await db.delete()
})

const createWithoutConsent = () =>
  createCloud(db, {
    supabaseUrl: 'https://cloud.example',
    anonKey: 'anon',
    webUrl: 'https://pin.example',
    hasConsent: async () => false,
  })

it('contacts nobody without consent, not even to renew the session', async () => {
  const cloud = createWithoutConsent()
  const refused = { ok: false, reason: expect.stringContaining('permission') }
  expect(await cloud.sync()).toEqual(refused)
  expect(await cloud.share(testPin().id)).toEqual(refused)
  expect(await cloud.sendCode('a@example.com')).toEqual(refused)
  expect(await cloud.signIn('a@example.com', '123456')).toEqual(refused)
  expect(await cloud.createVault('correct horse battery')).toEqual(refused)
  expect(await cloud.unlockVault('correct horse battery')).toEqual(refused)
  expect(await cloud.signOutAndRemove()).toMatchObject({ ok: false })
  expect(await cloud.deletePin(testPin().id)).toEqual({ ok: true })
  // A client that was made by mistake would renew the session a moment later.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(request).not.toHaveBeenCalled()
})

it.each([
  ['take down a public page', (cloud: Cloud) => cloud.removeShare('s1')],
  ['list them when the user asks', (cloud: Cloud) => cloud.listShares()],
])('can still %s', async (_, act) => {
  await act(createWithoutConsent())
  expect(request).toHaveBeenCalled()
})
