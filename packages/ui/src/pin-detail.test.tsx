// @vitest-environment jsdom
import type { Pin } from '@pin/core/types'
import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PinDetail, type PinDetailProps } from './pin-detail.tsx'
import { pin } from './testing.ts'

const glass = pin({
  id: 'glass',
  text: 'Panes are uneven.',
  selection: 'atoms never form a lattice',
  earlierSelections: ['an amorphous solid', 'old windows'],
})

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show(overrides: Partial<PinDetailProps> = {}) {
  const props: PinDetailProps = {
    pin: glass,
    pins: [glass],
    found: null,
    watch: { deviceId: 'here', check: null, request: null },
    watchActions: { arm: vi.fn(), cancel: vi.fn() },
    sharing: null,
    titleProblem: null,
    settingsUrl: '/options.html',
    onBack: vi.fn(),
    onOpen: vi.fn(),
    onShow: vi.fn(),
    onSearch: vi.fn(),
    onDelete: vi.fn(),
    onRemoveSelection: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  }
  const view = render(<PinDetail {...props} />)
  return { props, rerender: (next: Pin) => view.rerender(<PinDetail {...props} pin={next} />) }
}

const passages = () => within(screen.getByRole('list', { name: 'You selected' }))

it('lists every text that the user selected, each with a link to its place', async () => {
  const user = userEvent.setup()
  const { props } = show()
  expect(passages().getAllByRole('listitem')).toHaveLength(3)
  const links = passages().getAllByRole('link', { name: /^Show on page/ })
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    `${glass.url}#:~:text=atoms%20never%20form%20a%20lattice`,
    `${glass.url}#:~:text=an%20amorphous%20solid`,
    `${glass.url}#:~:text=old%20windows`,
  ])
  await user.click(links[0] as HTMLElement)
  expect(props.onOpen).toHaveBeenCalledWith('glass')
})

it('lists them beside the passage that a search found', () => {
  show({ found: { query: 'panes', passage: 'Panes are uneven.' } })
  expect(screen.getByRole('heading', { name: 'Passage' })).toBeTruthy()
  expect(passages().getAllByRole('listitem')).toHaveLength(3)
})

it('removes one text without a question, and keeps the keyboard close', async () => {
  const user = userEvent.setup()
  const { props, rerender } = show()
  await user.click(screen.getByRole('button', { name: 'Remove "an amorphous solid"' }))
  expect(props.onRemoveSelection).toHaveBeenCalledExactlyOnceWith(glass, 'an amorphous solid')

  rerender({ ...glass, earlierSelections: ['old windows'] })
  expect(document.activeElement).toBe(screen.getByRole('list', { name: 'You selected' }))
  await user.click(screen.getByRole('button', { name: 'Remove "old windows"' }))
  rerender({ ...glass, selection: null, earlierSelections: undefined })
  expect(screen.queryByRole('list', { name: 'You selected' })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  expect(screen.getByRole('heading', { name: 'Begins with' })).toBeTruthy()
})

it('says why a text could not be removed', async () => {
  const user = userEvent.setup()
  show({ onRemoveSelection: async () => ({ ok: false, reason: 'Pin did not respond.' }) })
  await user.click(screen.getByRole('button', { name: 'Remove "old windows"' }))
  expect(await screen.findByText('Pin did not respond.')).toBeTruthy()
})

it('shows a long text in full when asked', async () => {
  const user = userEvent.setup()
  const long = `${'glass '.repeat(1500)}end`
  show({ pin: { ...glass, selection: long, earlierSelections: undefined } })
  expect(passages().queryByText(/end$/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show more' }))
  expect(passages().getByText(/end$/)).toBeTruthy()
})
