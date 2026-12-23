import { useEffect, useRef, useState } from 'react'

const BUSY: Result = { ok: false, reason: 'Pin is still busy. Try again in a moment.' }

export type Result = { ok: true; notice?: string } | { ok: false; reason: string }

/**
 * Runs one action at a time and keeps what it answered. An action that comes meanwhile does not run,
 * so every control that starts one shows `busy`. It does so with aria-disabled, because a disabled
 * button drops the keyboard focus.
 */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /** The action starts before anything else, because some need the click itself. */
  function run(action: () => Promise<Result>, done: string | null = null): Promise<Result> {
    if (running.current) return Promise.resolve(BUSY)
    const answer = finish(action(), done)
    running.current = true
    return answer.finally(() => {
      running.current = false
    })
  }

  async function finish(answer: Promise<Result>, done: string | null): Promise<Result> {
    setBusy(true)
    setMessage(null)
    const result = await answer
    if (mounted.current) {
      setBusy(false)
      setMessage(result.ok ? (result.notice ?? done) : result.reason)
    }
    return result
  }
  return { busy, message, run }
}
