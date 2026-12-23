import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { Handlers, UiMessages } from '../../utils/messages'
import * as cloud from './cloud'
import background from './index'
import { noteGroqConsent } from './pending'

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }))
vi.mock('./router', () => ({ listen }))
vi.mock('./embedder', () => ({ embed: vi.fn() }))
vi.mock('./cloud', { spy: true })
vi.mock('./pending', { spy: true })

const register = vi.fn()

beforeEach(() => {
  fakeBrowser.reset()
  register.mockReset().mockResolvedValue(undefined)
  const event = { addListener: vi.fn() }
  vi.stubGlobal('chrome', undefined)
  Object.assign(browser, {
    contextMenus: { onClicked: event },
    permissions: { onAdded: event, onRemoved: event, contains: async () => true },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: register,
    },
  })
})

it('answers with a reason when the browser does not start automatic capture', async () => {
  background.main()
  const handlers = listen.mock.calls[0]?.[0] as Handlers<UiMessages>
  expect(await handlers['set-capture']({ on: true })).toEqual({ ok: true })

  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  register.mockRejectedValue(new Error('No'))
  expect(await handlers['set-capture']({ on: true })).toEqual({
    ok: false,
    reason: 'The browser did not start automatic pinning. Try again.',
  })
  log.mockRestore()
  expect(await handlers['set-capture']({ on: false })).toEqual({ ok: true })
})

it('notes that sync and Groq have stopped as soon as Firefox takes back the consent', async () => {
  const onRemoved = { addListener: vi.fn() }
  const getAll = vi.fn(async () => ({}))
  Object.assign(browser.permissions, { onRemoved, getAll })
  background.main()
  const removed = onRemoved.addListener.mock.calls[0]?.[0] as () => Promise<void>

  await removed()
  expect(cloud.sync).not.toHaveBeenCalled() // Chrome has no such consent, only access to sites.
  vi.stubEnv('BROWSER', 'firefox')
  await removed()
  expect(cloud.sync).toHaveBeenCalledTimes(1)
  expect(noteGroqConsent).toHaveBeenCalled()
  vi.unstubAllEnvs()
})
