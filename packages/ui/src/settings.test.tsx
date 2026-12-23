// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { DataLinks } from './data-links.tsx'
import { ErrorBoundary } from './error-boundary.tsx'
import { Settings, type SettingsActions, type SettingsProps, YourData } from './settings.tsx'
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

it('asks whether to remove the pins too, where signing out can do that', async () => {
  const user = userEvent.setup()
  const signOutAndRemove = done()
  const actions = show({ sync: synced }, { signOutAndRemove })
  expect(screen.queryByText(/Signing out keeps your pins/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(actions.signOut).not.toHaveBeenCalled()
  expect(screen.getByText(/^Remove the pins from this browser too\?/)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Stay signed in' }))
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  await user.click(screen.getByRole('button', { name: 'Sign out and remove pins' }))
  expect(signOutAndRemove).toHaveBeenCalledOnce()
  expect(actions.signOut).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  await user.click(screen.getByRole('button', { name: 'Sign out, keep pins' }))
  expect(actions.signOut).toHaveBeenCalledOnce()
})

it('does not speak of visits and site access in the web app', async () => {
  const user = userEvent.setup()
  const actions = { exportPins: done(), importPins: done(), deleteEverything: done() }
  render(<YourData pinCount={3} sync={synced} actions={actions} isWebApp />)
  await user.click(screen.getByRole('button', { name: 'Delete everything' }))
  expect(screen.queryByText(/scores of\s+your visits/)).toBeNull()
  expect(screen.queryByText(/access to sites/)).toBeNull()
  expect(screen.getByText(/deletes 3 pins and your settings\. It cannot be undone/)).toBeTruthy()
})

it('leaves it to the page whether settings open in a new tab', () => {
  render(<DataLinks settingsUrl="/settings" />)
  for (const link of screen.getAllByRole('link')) expect(link.getAttribute('target')).toBeNull()
})
