// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './error-boundary.tsx'
import { Settings, type SettingsActions, type SettingsProps } from './settings.tsx'
import type { SyncState } from './sync-section.tsx'

afterEach(cleanup)

function Broken(): never {
  throw new Error('Internal error opening backing store')
}

const done = () => vi.fn(async () => ({ ok: true as const }))

function show(overrides: Partial<SettingsProps> = {}, changed: Partial<SettingsActions> = {}) {
  const actions: SettingsActions = {
    exportPins: done(),
    importPins: done(),
    deleteEverything: done(),
    startCapture: done(),
    stopCapture: done(),
    setBlockedSites: done(),
    setGroqKey: done(),
    listShares: vi.fn(async () => ({ ok: true as const, shares: [] })),
    removeShare: done(),
    sendCode: done(),
    signIn: done(),
    createVault: done(),
    unlockVault: done(),
    syncNow: done(),
    signOut: done(),
    ...changed,
  }
  render(
    <Settings
      pinCount={3}
      capture="off"
      blockedSites={[]}
      groq="no-key"
      sync={{ state: 'signed-out' }}
      syncEmail={null}
      sharesToDelete={0}
      watchedSites={[]}
      syncHost="cloud.example"
      actions={actions}
      {...overrides}
    />,
  )
  return actions
}
const synced: SyncState = { state: 'synced', at: 0, unreadable: 0, rejected: 0, full: false }

it('deletes everything only after a second yes, and lets you choose where', async () => {
  const user = userEvent.setup()
  const actions = show()
  await user.click(screen.getByRole('button', { name: 'Delete everything' }))
  expect(actions.deleteEverything).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Only on this device' }))
  expect(actions.deleteEverything).toHaveBeenCalledExactlyOnceWith('this-device')
})

it('tells a full account from pins that are too large', () => {
  show({ sync: { ...synced, rejected: 2, full: true } })
  expect(screen.getByText('Your cloud space is full.')).toBeTruthy()
  expect(screen.queryByText(/too large/)).toBeNull()
  cleanup()
  show({ sync: { ...synced, rejected: 2 } })
  expect(screen.queryByText('Your cloud space is full.')).toBeNull()
  expect(screen.getByText(/2 pins are too large to sync/)).toBeTruthy()
})

it('removes a public page from the list once it is gone', async () => {
  const user = userEvent.setup()
  const page = (id: string) => ({ id, title: `Page ${id}`, url: 'https://a.example', createdAt: 0 })
  const actions = show(
    { sync: synced },
    { listShares: vi.fn(async () => ({ ok: true as const, shares: [page('1'), page('2')] })) },
  )
  await user.click(await screen.findByRole('button', { name: 'Remove the public page of Page 1' }))
  expect(actions.removeShare).toHaveBeenCalledExactlyOnceWith('1')
  const section = screen.getByRole('region', { name: 'Public pages' })
  expect(within(section).queryByText('Page 1')).toBeNull()
  expect(within(section).getByText('Page 2')).toBeTruthy()
})

it('does not start sync with two different passphrases', async () => {
  const user = userEvent.setup()
  const actions = show({ sync: { state: 'no-vault' } })
  await user.type(screen.getByLabelText(/^Passphrase/), 'correct horse battery')
  await user.type(screen.getByLabelText('The same again'), 'correct horse batter')
  await user.click(screen.getByRole('button', { name: 'Start sync' }))
  expect(screen.getByText('The two are not the same. Type them again.')).toBeTruthy()
  expect(actions.createVault).not.toHaveBeenCalled()
})

it('shows a message instead of a blank page when the database does not open', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  render(
    <ErrorBoundary>
      <Broken />
    </ErrorBoundary>,
  )
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pin could not open your pins')
  expect(screen.getByText(/opening backing store/)).toBeTruthy()
  log.mockRestore()
})
