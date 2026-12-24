import { beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { Handlers, SiteHandlers, UiMessages } from '../../utils/messages'
import { listen } from './router'

const ui = { 'delete-pin': vi.fn(async () => ({ ok: true })), embed: vi.fn(async () => [1]) }
const site = { visit: vi.fn(async () => true), 'page-report': vi.fn(async () => true) }

const own = { id: browser.runtime.id, url: browser.runtime.getURL('/popup.html') }
const page = {
  id: browser.runtime.id,
  url: 'https://example.com/a',
  frameId: 0,
  tab: { id: 1, incognito: false },
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockReturnValue()
  listen(ui as unknown as Handlers<UiMessages>, site as unknown as SiteHandlers)
})

function deliver(message: object, sender: object) {
  const answer = vi.fn()
  fakeBrowser.runtime.onMessage.trigger(message, sender as never, answer)
  return answer
}

it('answers its own pages', async () => {
  const answer = deliver({ type: 'delete-pin', pinId: 'a' }, own)
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith({ ok: true }))
})

it.each([
  ['another action', { type: 'delete-pin', pinId: 'a' }, page],
  ['embedding', { type: 'embed', texts: ['a'], kind: 'query' }, page],
  ['another site', { type: 'visit', url: 'https://other.example/' }, page],
  ['no address', { type: 'visit' }, page],
  ['a frame', { type: 'visit', url: page.url }, { ...page, frameId: 3 }],
  [
    'a private window',
    { type: 'visit', url: page.url },
    { ...page, tab: { id: 1, incognito: true } },
  ],
  ['another extension', { type: 'visit', url: page.url }, { ...page, id: 'other' }],
  ['another extension posing as a page', { type: 'delete-pin' }, { ...own, id: 'other' }],
  ['an inherited name', { type: 'toString' }, own],
])('refuses %s', (_, message, sender) => {
  expect(deliver(message, sender)).not.toHaveBeenCalled()
  for (const handler of [...Object.values(ui), ...Object.values(site)]) {
    expect(handler).not.toHaveBeenCalled()
  }
})

it('lets the capture script report the page it is on', async () => {
  const answer = deliver({ type: 'visit', url: page.url }, page)
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith(true))
  // The tab is what the browser says, whatever is in the message.
  expect(site.visit).toHaveBeenCalledWith(expect.anything(), 1)
})

it('answers failures, so that nobody waits for ever', async () => {
  const logged = vi.spyOn(console, 'error').mockReturnValue()
  ui['delete-pin'].mockRejectedValueOnce(new Error('disk'))
  site.visit.mockRejectedValueOnce(new Error('disk'))
  const first = deliver({ type: 'delete-pin', pinId: 'a' }, own)
  const second = deliver({ type: 'visit', url: page.url }, page)
  await vi.waitFor(() => expect(second).toHaveBeenCalledWith(false))
  expect(first).toHaveBeenCalledWith({ ok: false, reason: expect.any(String) })
  expect(logged).toHaveBeenCalledTimes(2)
})
