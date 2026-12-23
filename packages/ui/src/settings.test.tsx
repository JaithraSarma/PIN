// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataLinks } from './data-links.tsx'
import { ErrorBoundary } from './error-boundary.tsx'
import { Settings, type SettingsActions, type SettingsProps, YourData } from './settings.tsx'
import type { SyncState } from './sync-section.tsx'

afterEach(cleanup)

function Broken({ error }: { error: Error }): never {
  throw error
}

const done = () => vi.fn(async () => ({ ok: true as const }))

type Overrides = Partial<SettingsProps>

function show(overrides: Partial<SettingsProps> = {}, changed: Partial<SettingsActions> = {}) {
  const actions: SettingsActions = {
    exportPins: done(),
    importPins: done(),
    deleteEverything: done(),
    startCapture: done(),
    stopCapture: done(),
    setBlockedSites: done(),
    setGroqKey: done(),
    resumeGroq: done(),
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
  const settings = (later: Overrides = {}) => (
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
      {...later}
    />
  )
  const { rerender } = render(settings())
  change = (later) => rerender(settings(later))
  return actions
}
/** Gives the settings on screen other props, as the live queries do. */
let change: (later: Overrides) => void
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
  // A deleted pin keeps its row, so it counts towards the 10,000 but takes almost no space.
  expect(screen.getByText(/Deleting pins makes room in the 50 MB/)).toBeTruthy()
  expect(screen.getByText(/For the 10,000, only a new account does/)).toBeTruthy()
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
  expect(actions.removeShare).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Remove it' }))
  expect(actions.removeShare).toHaveBeenCalledExactlyOnceWith('1')
  const section = screen.getByRole('region', { name: 'Public pages' })
  expect(within(section).queryByText('Page 1')).toBeNull()
  expect(within(section).getByText('Page 2')).toBeTruthy()
  await vi.waitFor(() => expect(document.activeElement).toBe(section))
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

describe('instead of a blank page', () => {
  function crash(name: string, message: string) {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ErrorBoundary>
        <Broken error={Object.assign(new Error(message), { name })} />
      </ErrorBoundary>,
    )
    log.mockRestore()
    return screen.getByRole('heading', { level: 1 }).textContent
  }

  it('says when the database does not open', () => {
    expect(crash('OpenFailedError', 'Internal error opening backing store')).toBe(
      'Pin could not open your pins',
    )
    expect(screen.getByText(/opening backing store/)).toBeTruthy()
  })

  it('does not blame the database for a fault in Pin', () => {
    expect(crash('TypeError', 'x is undefined')).toBe('Pin could not show this page')
    expect(screen.queryByText(/disk/)).toBeNull()
    expect(screen.getByText('TypeError: x is undefined')).toBeTruthy()
  })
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

it('removes no page that it was not asked to, while another is being removed', async () => {
  const user = userEvent.setup()
  const page = (id: string) => ({ id, title: `Page ${id}`, url: null, createdAt: 0 })
  let finish = () => {}
  const removeShare = vi.fn(
    () => new Promise<{ ok: true }>((resolve) => (finish = () => resolve({ ok: true }))),
  )
  show(
    { sync: synced },
    { removeShare, listShares: async () => ({ ok: true, shares: [page('1'), page('2')] }) },
  )
  await user.click(await screen.findByRole('button', { name: 'Remove the public page of Page 1' }))
  await user.click(screen.getByRole('button', { name: 'Remove it' }))
  const second = screen.getByRole('button', { name: 'Remove the public page of Page 2' })
  expect(second.getAttribute('aria-disabled')).toBe('true')
  await user.click(second)
  expect(screen.queryByRole('button', { name: 'Remove it' })).toBeNull()

  await act(async () => finish())
  expect(removeShare).toHaveBeenCalledExactlyOnceWith('1')
  expect(screen.queryByText('Page 1')).toBeNull()
  expect(screen.getByText('Page 2')).toBeTruthy()
})

it('keeps the key in the field when it could not be saved', async () => {
  const user = userEvent.setup()
  show({}, { setGroqKey: async () => ({ ok: false, reason: 'Groq needs your permission.' }) })
  const field = screen.getByLabelText<HTMLInputElement>('Groq key')
  await user.type(field, 'gsk_1')
  await user.click(screen.getByRole('button', { name: 'Save the key' }))
  expect(await screen.findByText('Groq needs your permission.')).toBeTruthy()
  expect(field.value).toBe('gsk_1')
})

it('says that nothing goes to Groq while it refuses the key', () => {
  show({ groq: 'bad-key' })
  expect(screen.getByText('Off: Groq refused your key')).toBeTruthy()
})

it('says when consent for Groq was taken back, and asks for it again inside the click', async () => {
  let isInClick = false
  const resumeGroq = vi.fn(async () => {
    isInClick = window.event?.type === 'click'
    return { ok: true as const }
  })
  show({ groq: 'no-consent' }, { resumeGroq })
  expect(screen.queryByText('On: you saved a key')).toBeNull()
  expect(screen.getAllByText(/you took back the permission/i)).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Remove the key' })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Turn Groq on again' }))
  expect(resumeGroq).toHaveBeenCalledOnce()
  expect(isInClick).toBe(true)
})

describe('keeps the keyboard focus in the section when the pressed control goes', () => {
  const inSection = (name: string) =>
    vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name })))
  const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))

  it('automatic pinning', async () => {
    show()
    await press('Turn on')
    change({ capture: 'on' })
    await inSection('Automatic pinning')
    await press('Turn off')
    change({ capture: 'off' })
    await inSection('Automatic pinning')
  })

  it('the key', async () => {
    show()
    await userEvent.type(screen.getByLabelText('Groq key'), 'gsk_1{Enter}')
    change({ groq: 'ready' })
    await inSection('Better titles')
    await press('Remove the key')
    change({ groq: 'no-key' })
    await inSection('Better titles')
  })

  it('sync', async () => {
    show()
    await userEvent.type(screen.getByLabelText('Email address'), 'a@example.com{Enter}')
    await userEvent.type(await screen.findByLabelText(/^Code sent/), '123456{Enter}')
    change({ sync: { state: 'locked' } })
    await inSection('Sync')
    await userEvent.type(screen.getByLabelText('Passphrase'), 'correct horse battery{Enter}')
    change({ sync: synced })
    await inSection('Sync')
  })

  it('and does not take it from somewhere else', async () => {
    show()
    await press('Turn on')
    const other = screen.getByRole('button', { name: 'Export' })
    other.focus()
    change({ capture: 'on' })
    await new Promise((resolve) => setTimeout(resolve))
    expect(document.activeElement).toBe(other)
  })
})

it('keeps signing out and public pages within reach when consent was taken back', async () => {
  const user = userEvent.setup()
  const shares = [{ id: 's1', title: 'Lamp', url: null, createdAt: 0 }]
  const actions = show(
    { sync: { state: 'no-consent' }, syncEmail: 'a@example.com' },
    { listShares: vi.fn(async () => ({ ok: true as const, shares })) },
  )
  expect(screen.getByText(/You took back the permission/)).toBeTruthy()
  expect(screen.getByText('Off: you took back the permission')).toBeTruthy()
  expect(actions.listShares).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Show public pages' }))
  expect(actions.listShares).toHaveBeenCalledOnce()
  expect(await screen.findByRole('button', { name: /Remove the public page of/ })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Turn sync on again' }))
  expect(actions.syncNow).toHaveBeenCalledOnce()
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(actions.signOut).toHaveBeenCalledOnce()
})
