// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Onboarding } from './onboarding.tsx'
import type { Result } from './use-action.ts'

afterEach(cleanup)

const automatic = () => screen.getByRole('button', { name: 'Save pages by itself' })
const byHand = () => screen.getByRole('button', { name: 'Only when I pin them' })

it('tells the choice that was carried out, not one that was ignored', async () => {
  const user = userEvent.setup()
  let finish = (_: Result) => {}
  const startCapture = () => new Promise<Result>((resolve) => (finish = resolve))
  const stopCapture = vi.fn(async () => ({ ok: true as const }))
  render(
    <Onboarding
      settingsUrl="/options.html"
      startCapture={startCapture}
      stopCapture={stopCapture}
    />,
  )
  await user.click(byHand())
  expect(screen.getByRole('status').textContent).toMatch(/^Pin saves only what you pin/)

  await user.click(automatic())
  // Nothing is decided until the browser has answered.
  expect(screen.getByRole('status').textContent).toBe('')
  expect(byHand().getAttribute('aria-disabled')).toBe('true')
  await user.click(byHand())
  expect(stopCapture).toHaveBeenCalledOnce()

  await act(async () => finish({ ok: true }))
  expect(screen.getByRole('status').textContent).toMatch(/^Automatic pinning is on/)
  expect(automatic().getAttribute('aria-pressed')).toBe('true')
})

it('says why automatic pinning is not on', async () => {
  const user = userEvent.setup()
  const reason = 'The browser did not start automatic pinning. Try again.'
  render(
    <Onboarding
      settingsUrl="/options.html"
      startCapture={async () => ({ ok: false, reason })}
      stopCapture={vi.fn()}
    />,
  )
  await user.click(automatic())
  expect(screen.getByRole('status').textContent).toBe(reason)
  expect(automatic().getAttribute('aria-pressed')).toBe('false')
})
