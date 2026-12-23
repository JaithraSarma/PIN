// @vitest-environment jsdom
import type { Pin } from '@pin/core/types'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { pin, watch } from './testing.ts'
import { type WatchActions, type WatchFacts, WatchSection } from './watch-section.tsx'

const product = { name: 'Lamp', priceMinor: 12000, currency: 'EUR', inStock: true, sku: null }
const lamp = pin({ id: 'lamp', hostname: 'shop.example', product, suggestedWatch: 'price' })
const DAY = 24 * 60 * 60 * 1000

afterEach(cleanup)

function show(
  shown: Pin,
  facts: Partial<WatchFacts> = {},
  arm: WatchActions['arm'] = vi.fn(),
  cancel: WatchActions['cancel'] = vi.fn(async () => ({ ok: true as const })),
) {
  const actions = { arm, cancel }
  render(
    <WatchSection
      pin={shown}
      facts={{ deviceId: 'here', check: null, request: null, ...facts }}
      actions={actions}
    />,
  )
  return actions
}
const text = () =>
  screen.getByRole('region', { name: 'Watch' }).textContent?.replace(/\u00a0/g, ' ')
const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent)

it('starts a watch with the chosen drop, inside the click', async () => {
  const user = userEvent.setup()
  let isInClick = false
  const arm = vi.fn(async () => {
    isInClick = window.event?.type === 'click'
    return { ok: true as const }
  })
  show(lamp, {}, arm)
  await user.selectOptions(screen.getByRole('combobox'), '20')
  await user.click(screen.getByRole('button', { name: 'Watch the price' }))
  expect(arm).toHaveBeenCalledExactlyOnceWith(lamp, 'price', 20)
  // Browsers show the permission prompt only then.
  expect(isInClick).toBe(true)
})

it('shows why a permission was refused', async () => {
  const user = userEvent.setup()
  const reason = 'Pin can only watch this page with access to shop.example.'
  show(lamp, {}, async () => ({ ok: false, reason }))
  await user.click(screen.getByRole('button', { name: 'Watch the price' }))
  expect((await screen.findByRole('status')).textContent).toBe(reason)
})

it('shows why a watch did not start', () => {
  const failure = 'Pin could not find one clear price on the signed-out page.'
  show(lamp, { request: { kind: 'price', dropPercent: 10, failure } })
  expect(text()).toContain(`Not watching. ${failure}`)
  expect(buttons()).toEqual(['Try again', 'Do not watch'])
})

it('waits for access to the site', () => {
  show(lamp, { request: { kind: 'price', dropPercent: 10, failure: null } })
  expect(text()).toContain('Waiting for access to shop.example')
})

it('says what an armed watch waits for', async () => {
  const user = userEvent.setup()
  const actions = show({ ...lamp, watch: watch() })
  expect(text()).toContain('if it drops 10% or more from EUR 120.00')
  await user.click(screen.getByRole('button', { name: 'Stop watching' }))
  expect(actions.cancel).toHaveBeenCalledExactlyOnceWith('lamp')
})

it('shows what changed, and watches again only when asked', () => {
  const change = 'EUR 120.00 to EUR 72.00'
  show({ ...lamp, watch: watch({ state: 'fired', firedAt: Date.now(), change }) })
  expect(text()).toContain(change)
  expect(buttons()).toEqual(['Watch again', 'Remove this notice'])
})

it('says when the page cannot be read any more', () => {
  const check = { pinId: 'lamp', watchId: 'watch', nextCheckAt: 0, failures: 14, unreachable: true }
  show({ ...lamp, watch: watch() }, { check })
  expect(text()).toContain('has not been able to read this page')
  expect(buttons()).toEqual(['Start again', 'Stop watching'])
})

it('says when another device does the watching', () => {
  show({ ...lamp, watch: watch({ deviceId: 'other' }) })
  expect(text()).toContain('on another device')
  expect(buttons()).toEqual(['Watch on this device instead', 'Stop watching'])
})

it('offers no watch for an event that is over or where watches cannot run', () => {
  show(pin({ id: 'show', eventAt: Date.now() - DAY, suggestedWatch: 'event' }))
  expect(buttons()).toEqual([])
  cleanup()
  show(lamp, { deviceId: null })
  expect(buttons()).toEqual([])
})

it('says that it checks the page only when it does', async () => {
  const user = userEvent.setup()
  const never = () => new Promise<never>(() => {})
  show(lamp, {}, never)
  await user.click(screen.getByRole('button', { name: 'Watch the price' }))
  expect(text()).toContain('Pin is checking the page.')
  cleanup()

  const concert = pin({ id: 'show', eventAt: Date.now() + 9 * DAY, suggestedWatch: 'event' })
  show(concert, {}, never)
  await user.click(screen.getByRole('button', { name: 'Remind me the day before' }))
  expect(text()).toContain('One moment.')
  expect(text()).not.toContain('checking')
  cleanup()

  show({ ...lamp, watch: watch() }, {}, vi.fn(), never)
  await user.click(screen.getByRole('button', { name: 'Stop watching' }))
  expect(text()).toContain('One moment.')
  expect(text()).not.toContain('checking')
})
