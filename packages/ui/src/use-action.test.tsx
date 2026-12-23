// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { type Result, useAction } from './use-action.ts'

afterEach(cleanup)

it('does not answer for an action that it did not run', async () => {
  let finish = (_: Result) => {}
  const first = () => new Promise<Result>((resolve) => (finish = resolve))
  const second = vi.fn(async () => ({ ok: true as const }))
  const { result } = renderHook(() => useAction())

  let running: Promise<Result> | undefined
  act(() => {
    running = result.current.run(first, 'First.')
  })
  await act(async () => {
    expect((await result.current.run(second)).ok).toBe(false)
  })
  expect(second).not.toHaveBeenCalled()

  await act(async () => {
    finish({ ok: true })
    await running
  })
  expect(result.current).toMatchObject({ busy: false, message: 'First.' })
  await act(async () => {
    expect((await result.current.run(second)).ok).toBe(true)
  })
})
