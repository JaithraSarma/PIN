// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { PinDb } from '@pin/core/db'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setSetting } from '../../utils/settings'

const { listShares } = vi.hoisted(() => ({ listShares: vi.fn() }))
vi.mock('../../utils/client', () => ({ listShares }))

let db: PinDb

beforeEach(() => {
  db = new PinDb(crypto.randomUUID())
})
afterEach(async () => {
  cleanup()
  vi.unstubAllEnvs()
  await db.delete()
})

it('links to the public page, not to the page that was pinned', async () => {
  vi.stubEnv('WXT_SUPABASE_URL', 'https://cloud.example')
  vi.stubEnv('WXT_SUPABASE_ANON_KEY', 'anon')
  vi.stubEnv('WXT_WEB_URL', 'https://pin.example')
  vi.resetModules()
  const { App } = await import('./app')
  const counts = { unreadable: 0, rejected: 0, full: false }
  await setSetting(db, 'syncStatus', { state: 'synced', at: 1, ...counts })
  const share = { id: 's1', title: 'Lamp', url: 'https://shop.example/a', createdAt: 0 }
  listShares.mockResolvedValue({ ok: true, shares: [share] })
  render(<App db={db} />)
  const link = await screen.findByRole('link', { name: 'Lamp' })
  expect(link.getAttribute('href')).toBe('https://pin.example/s/s1')
})
