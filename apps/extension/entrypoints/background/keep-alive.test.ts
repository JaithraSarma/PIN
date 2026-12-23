import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { keepAlive } from './keep-alive'

const ping = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  browser.runtime.getPlatformInfo = ping
})

afterEach(() => {
  vi.useRealTimers()
  ping.mockReset()
})

it('pings while the work runs and stops with it', async () => {
  let finish = () => {}
  const work = keepAlive(() => new Promise<void>((resolve) => (finish = resolve)))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ping).toHaveBeenCalledTimes(3)
  finish()
  await work
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ping).toHaveBeenCalledTimes(3)
})

it('lets the browser stop work that hangs', async () => {
  void keepAlive(() => new Promise(() => {}))
  await vi.advanceTimersByTimeAsync(6 * 60_000)
  const calls = ping.mock.calls.length
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(ping).toHaveBeenCalledTimes(calls)
})
