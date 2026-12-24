// @vitest-environment jsdom
import { EMBEDDING_DIM, type Pin } from '@pin/core/types'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Recall, type RecallProps } from './recall.tsx'
import { pin } from './testing.ts'
import type { Result } from './use-action.ts'

// Two directions in the space of meanings.
function vector(direction: 0 | 1): Int8Array {
  const values = new Int8Array(EMBEDDING_DIM)
  values[direction] = 127
  return values
}

const glass = pin({ id: 'glass', title: 'Glass', text: 'Panes are uneven.', vectors: vector(0) })
const bread = pin({ id: 'bread', title: 'Bread', text: 'Fold the dough.', vectors: vector(1) })
const tides = pin({ id: 'tides', title: 'Tides', text: 'The moon pulls.', source: 'auto' })

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show(overrides: Partial<RecallProps> = {}) {
  const props: RecallProps = {
    pins: [glass, bread, tides],
    embed: async () => null,
    settingsUrl: '/options.html',
    deviceId: 'here',
    checks: [],
    watchRequests: {},
    watchActions: { arm: vi.fn(), cancel: vi.fn() },
    sharing: null,
    groq: 'no-key',
    onOpen: vi.fn(),
    deletePin: vi.fn(async () => ({ ok: true as const })),
    removeSelection: vi.fn(async () => ({ ok: true as const })),
    empty: <p>No pins yet.</p>,
    ...overrides,
  }
  const view = render(<Recall {...props} />)
  return { props, rerender: (pins: Pin[]) => view.rerender(<Recall {...props} pins={pins} />) }
}

const field = () => screen.getByRole('searchbox')
const titles = () =>
  within(screen.getByRole('list', { name: 'Pins' }))
    .getAllByRole('link')
    .map((link) => link.textContent)

it('ignores the answer to an old query that arrives last', async () => {
  const user = userEvent.setup()
  const answers = new Map<string, (vector: Int8Array | null) => void>()
  const embed = (query: string) =>
    new Promise<Int8Array | null>((resolve) => answers.set(query, resolve))
  show({ embed })

  await user.type(field(), 'windows')
  await vi.waitFor(() => expect(answers.has('windows')).toBe(true))
  await user.clear(field())
  await user.type(field(), 'baking')
  await vi.waitFor(() => expect(answers.has('baking')).toBe(true))

  await act(async () => answers.get('baking')?.(vector(1)))
  expect(titles()).toEqual(['Bread'])
  await act(async () => answers.get('windows')?.(vector(0)))
  expect(titles()).toEqual(['Bread'])
})

it('shows results by word before the model answers, and asks once per pause', async () => {
  const user = userEvent.setup()
  const embed = vi.fn(() => new Promise<null>(() => {}))
  show({ embed })
  await user.type(field(), 'dough')
  await vi.waitFor(() => expect(titles()).toEqual(['Bread']))
  await vi.waitFor(() => expect(embed.mock.calls).toEqual([['dough']]))
})

it('keeps the whole list until the second letter', async () => {
  const user = userEvent.setup()
  const embed = vi.fn(async () => null)
  show({ embed })
  await user.type(field(), 'g')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(titles()).toHaveLength(3)
  expect(embed).not.toHaveBeenCalled()
})

it('says once, above them, that the results are only the nearest', async () => {
  const user = userEvent.setup()
  // A cosine of 0.58 to glass: not close, but not far.
  const slanted = vector(0)
  slanted[0] = 74
  slanted[2] = 103
  show({ embed: async () => slanted })
  await user.type(field(), 'zirconium')
  const line = await screen.findByText('Nothing matches closely. These are the nearest:')
  expect(line.closest('[aria-live="polite"]')).toBeTruthy()
  expect(titles()).toEqual(['Glass'])
  expect(screen.queryByText('Similar topic')).toBeNull()
  expect(screen.queryByText(/found$/)).toBeNull()
})

it('labels a close match that shares no word with the search', async () => {
  const user = userEvent.setup()
  show({ embed: async () => vector(0) })
  await user.type(field(), 'zirconium')
  expect(await screen.findByText('Similar topic')).toBeTruthy()
  expect(screen.queryByText(/^Nothing matches closely/)).toBeNull()
})

it('says when only words count', async () => {
  const user = userEvent.setup()
  show()
  await user.type(field(), 'dough')
  expect(await screen.findByText(/^Exact words only\. The search model did not load/)).toBeTruthy()
})

it('is usable with the arrow keys, and comes back to the same pin', async () => {
  const user = userEvent.setup()
  show()
  expect(document.activeElement).toBe(field())
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(document.activeElement?.textContent).toBe('Bread')

  await user.keyboard('{ArrowRight}')
  const heading = screen.getByRole('heading', { level: 1, name: 'Bread' })
  expect(document.activeElement).toBe(heading)

  await user.keyboard('{Escape}')
  expect(document.activeElement?.textContent).toBe('Bread')
  await user.keyboard('{ArrowUp}{ArrowUp}')
  expect(document.activeElement).toBe(field())
})

it('deletes a pin only after a second yes, and Escape means no', async () => {
  const user = userEvent.setup()
  const { props } = show()
  await user.click(screen.getByRole('button', { name: 'Details of Bread' }))

  await user.click(screen.getByRole('button', { name: 'Delete this pin' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep it' }))
  await user.keyboard('{Escape}')
  expect(screen.getByRole('heading', { level: 1, name: 'Bread' })).toBeTruthy()
  expect(props.deletePin).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'Delete this pin' }))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(props.deletePin).toHaveBeenCalledExactlyOnceWith('bread')
  expect(await screen.findByText('Deleted.')).toBeTruthy()
  expect(document.activeElement).toBe(field())
})

it('stays on the pin and gives the reason when it could not be deleted', async () => {
  const user = userEvent.setup()
  show({ deletePin: async () => ({ ok: false, reason: 'Pin did not respond. Try again.' }) })
  await user.click(screen.getByRole('button', { name: 'Details of Bread' }))
  await user.click(screen.getByRole('button', { name: 'Delete this pin' }))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Pin did not respond. Try again.')
})

it('throws away an automatic pin with one click', async () => {
  const user = userEvent.setup()
  const { props } = show({ pins: [glass, { ...tides, pinnedAt: Date.now() }] })
  await user.click(screen.getByRole('button', { name: 'Not worth keeping: Tides' }))
  expect(props.deletePin).toHaveBeenCalledExactlyOnceWith('tides')
})

it('says before that click that the public page of a pin goes too', () => {
  show({ pins: [glass, { ...tides, pinnedAt: Date.now(), shareId: 's1' }] })
  const button = screen.getByRole('button', { name: 'Not worth keeping: Tides' })
  const effect = document.getElementById(button.getAttribute('aria-describedby') ?? '')
  expect(effect?.textContent?.trim()).toBe('Deletes the pin and its public page.')
})

it('opens on one pin, and says so when that pin is gone', async () => {
  const user = userEvent.setup()
  const { rerender } = show({ firstPinId: 'glass' })
  expect(screen.getByRole('heading', { level: 1, name: 'Glass' })).toBeTruthy()
  rerender([bread])
  expect(screen.getByRole('heading', { name: 'This pin was deleted' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'All pins' }))
  expect(titles()).toEqual(['Bread'])
})

it('filters, and offers the way out when nothing is left', async () => {
  const user = userEvent.setup()
  show()
  await user.selectOptions(screen.getByLabelText('Watch'), 'price')
  await user.click(screen.getByRole('button', { name: 'Remove the filters' }))
  expect(titles()).toHaveLength(3)
})

describe('deleting a pin with a public page', () => {
  const shared = { ...bread, shareId: 's1' }
  /** The pin goes at once. The answer comes when the server has taken the page down. */
  async function deleteShared() {
    const user = userEvent.setup()
    let finish = (_: Result) => {}
    const deletePin = () => new Promise<Result>((resolve) => (finish = resolve))
    const { rerender } = show({ pins: [glass, shared, tides], deletePin })
    await user.click(screen.getByRole('button', { name: 'Details of Bread' }))
    await user.click(screen.getByRole('button', { name: 'Delete this pin' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    rerender([glass, tides])
    return { user, finish: (result: Result) => act(async () => finish(result)) }
  }

  it('returns to the list before the server has answered', async () => {
    const { finish } = await deleteShared()
    await vi.waitFor(() => expect(titles()).toEqual(['Glass', 'Tides']))
    expect(document.activeElement).toBe(field())
    expect(screen.getByText('Deleted. Its public page is being removed.')).toBeTruthy()
    await finish({ ok: true })
    expect(screen.getByText('Deleted.')).toBeTruthy()
  })

  it('does not close another pin when the answer comes', async () => {
    const { user, finish } = await deleteShared()
    await user.click(screen.getByRole('button', { name: 'Details of Glass' }))
    await finish({ ok: true })
    const heading = screen.getByRole('heading', { level: 1, name: 'Glass' })
    expect(document.activeElement).toBe(heading)
    await user.keyboard('{Escape}')
    expect(document.activeElement?.textContent).toBe('Glass')
  })
})

it('stops showing the found passage when a text was removed, as it may be the same', async () => {
  const user = userEvent.setup()
  const { props } = show({ pins: [glass, { ...bread, selection: 'Knead it twice.' }] })
  await user.type(field(), 'knead')
  await vi.waitFor(() => expect(titles()).toEqual(['Bread']))
  await user.click(screen.getByRole('button', { name: 'Details of Bread' }))
  expect(screen.getByRole('heading', { name: 'Passage' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Remove "Knead it twice."' }))
  expect(props.removeSelection).toHaveBeenCalledExactlyOnceWith('bread', 'Knead it twice.')
  expect(screen.queryByRole('heading', { name: 'Passage' })).toBeNull()
})

it('says everything that goes with a pin', async () => {
  const user = userEvent.setup()
  async function question(overrides: Partial<Pin>, isSynced: boolean) {
    show({ pins: [{ ...tides, ...overrides }], isSynced })
    await user.click(screen.getByRole('button', { name: 'Details of Tides' }))
    const reject = screen.getByText(/^Deletes the pin/).textContent
    await user.click(screen.getByRole('button', { name: 'Delete this pin' }))
    const asked = screen.getByRole('group', { name: 'Delete this pin' }).firstChild?.textContent
    cleanup()
    return [asked, reject]
  }
  expect(await question({}, false)).toEqual([
    'Delete this pin? This cannot be undone.',
    'Deletes the pin. Pin will not save this page by itself again.',
  ])
  expect(await question({ shareId: 's1' }, false)).toEqual([
    'Delete this pin and its public page? This cannot be undone.',
    'Deletes the pin and its public page. Pin will not save this page by itself again.',
  ])
  expect(await question({ shareId: 's1' }, true)).toEqual([
    'Delete this pin, its cloud copy and its public page? Your other synced devices delete it too. This cannot be undone.',
    'Deletes the pin, its cloud copy and its public page. Your other synced devices delete it too. Pin will not save this page by itself again.',
  ])
})
