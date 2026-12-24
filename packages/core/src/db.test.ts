import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deletePin,
  hashUrl,
  PinDb,
  removeSelection,
  SelectionsTooLongError,
  savePin,
  updatePin,
} from './db.ts'
import { MAX_TEXT_CHARS, type Pin, type Watch } from './types.ts'

function pin(overrides: Partial<Pin> = {}): Pin {
  return {
    id: 'a',
    url: 'https://example.com/a',
    hostname: 'example.com',
    title: 'A',
    summary: '',
    entities: [],
    text: 'text',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: 1_000,
    updatedAt: 0,
    structured: 'pending',
    product: null,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: null,
    ...overrides,
  }
}

const watch: Watch = {
  id: 'w',
  kind: 'price',
  deviceId: 'd',
  armedAt: 1,
  baseline: null,
  dropPercent: 5,
  eventAt: null,
  state: 'armed',
  firedAt: null,
  change: null,
}

let db: PinDb

beforeEach(() => {
  db = new PinDb(crypto.randomUUID())
  vi.spyOn(Date, 'now').mockReturnValue(5_000)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.delete()
})

describe('savePin', () => {
  it('stores the pin and queues it', async () => {
    const saved = await savePin(db, pin({ vectors: new Int8Array([1, -127]) }))
    expect(saved.updatedAt).toBe(5_000)
    expect(await db.pins.get('a')).toEqual(saved)
    expect(await db.outbox.toArray()).toEqual([{ pinId: 'a', updatedAt: 5_000, deleted: false }])
  })

  it('moves updatedAt forward even when the clock does not', async () => {
    await savePin(db, pin())
    expect((await savePin(db, pin())).updatedAt).toBe(5_001)
    vi.mocked(Date.now).mockReturnValue(10)
    expect((await savePin(db, pin())).updatedAt).toBe(5_002)
    expect((await db.outbox.get('a'))?.updatedAt).toBe(5_002)
  })

  it('updates the existing pin when the URL is already pinned', async () => {
    await savePin(db, pin({ watch, shareId: 's', selection: 'quote', source: 'selection' }))
    const again = await savePin(db, pin({ id: 'b', title: 'New title', pinnedAt: 9_000 }))
    expect(again).toMatchObject({
      id: 'a',
      title: 'New title',
      pinnedAt: 1_000,
      watch,
      shareId: 's',
      selection: 'quote',
    })
    expect(await db.pins.count()).toBe(1)
    expect(await db.outbox.toCollection().primaryKeys()).toEqual(['a'])
  })

  it('adds a second selection to the first, and stores the same text once', async () => {
    await savePin(db, pin({ selection: 'first', vectors: new Int8Array([1]) }))
    await savePin(db, pin({ id: 'b', selection: 'second' }))
    const saved = await savePin(db, pin({ id: 'c', selection: 'third' }))
    expect(saved).toMatchObject({ id: 'a', selection: 'third', vectors: null })
    expect(saved.selectedTexts).toEqual(['third', 'second', 'first'])
    await savePin(db, pin({ id: 'd', selection: ' first\n' }))
    expect(await savePin(db, pin({ id: 'e' }))).toMatchObject({
      selection: ' first\n',
      selectedTexts: [' first\n', 'third', 'second'],
    })
  })

  it('refuses selections that are too long together, and changes nothing', async () => {
    const long = 'x'.repeat(MAX_TEXT_CHARS)
    const before = await savePin(db, pin({ selection: long }))
    const more = pin({ id: 'b', title: 'New', selection: 'y' })
    await expect(savePin(db, more)).rejects.toThrow(SelectionsTooLongError)
    expect(await db.pins.toArray()).toEqual([before])
    const other = pin({ id: 'c', url: 'https://example.com/c', selection: `${long}y` })
    await expect(savePin(db, other)).rejects.toThrow(SelectionsTooLongError)
  })

  it('still saves a page whose selections are too long already, as after a merge', async () => {
    const selectedTexts = ['x'.repeat(MAX_TEXT_CHARS)]
    await db.pins.add(pin({ selection: 'y', selectedTexts }))
    expect(await savePin(db, pin({ id: 'b', title: 'New', selection: 'y' }))).toMatchObject({
      title: 'New',
      selectedTexts: ['y', ...selectedTexts],
    })
  })

  // Sync keeps the later of two pins of one page, and every device has to agree on which that is.
  it('never changes when a pin was pinned', async () => {
    await savePin(db, pin())
    expect((await savePin(db, pin({ pinnedAt: 9_000 }))).pinnedAt).toBe(1_000)
  })

  it('keeps one pin when the same URL is saved twice at once', async () => {
    await Promise.all([savePin(db, pin({ id: 'a' })), savePin(db, pin({ id: 'b' }))])
    expect(await db.pins.count()).toBe(1)
    expect(await db.outbox.count()).toBe(1)
  })

  it('refuses a deleted id and writes nothing', async () => {
    await savePin(db, pin())
    await deletePin(db, 'a')
    await expect(savePin(db, pin())).rejects.toThrow('was deleted')
    expect(await db.pins.count()).toBe(0)
    expect((await db.outbox.get('a'))?.deleted).toBe(true)
  })

  it('allows the URL of a deleted pin under a new id', async () => {
    await savePin(db, pin())
    await deletePin(db, 'a')
    expect((await savePin(db, pin({ id: 'b' }))).id).toBe('b')
  })
})

describe('updatePin', () => {
  it('changes only the given fields and queues the pin', async () => {
    await savePin(db, pin())
    await db.outbox.clear()
    const updated = await updatePin(db, 'a', { summary: 'Short' })
    expect(updated).toEqual(pin({ summary: 'Short', updatedAt: 5_001 }))
    expect(await db.outbox.get('a')).toEqual({ pinId: 'a', updatedAt: 5_001, deleted: false })
  })

  it('returns null when the pin was deleted meanwhile', async () => {
    expect(await updatePin(db, 'missing', { summary: 'x' })).toBeNull()
    expect(await db.outbox.count()).toBe(0)
  })
})

describe('removeSelection', () => {
  it('removes that text alone, and asks for new vectors', async () => {
    const vectors = new Int8Array([1])
    await savePin(db, pin({ selection: 'c', selectedTexts: ['b\nb', 'a'], vectors }))
    expect(await removeSelection(db, 'a', 'b b')).toMatchObject({
      selection: 'c',
      selectedTexts: ['c', 'a'],
      vectors: null,
      updatedAt: 5_001,
    })
    expect(await removeSelection(db, 'a', 'c')).toMatchObject({
      selection: 'a',
      selectedTexts: ['a'],
    })
    const last = await removeSelection(db, 'a', 'a')
    expect(last?.selection).toBeNull()
    expect(last?.selectedTexts).toBeUndefined()
    expect(await db.outbox.get('a')).toMatchObject({ updatedAt: 5_003, deleted: false })
  })

  it('leaves the pin alone when the text is gone already', async () => {
    const vectors = new Int8Array([1])
    const saved = await savePin(db, pin({ selection: 'c', vectors }))
    expect(await removeSelection(db, 'a', 'x')).toEqual(saved)
    expect(await removeSelection(db, 'missing', 'x')).toBeNull()
  })
})

describe('deletePin', () => {
  it('leaves a tombstone, queues the deletion and drops the check', async () => {
    await savePin(db, pin())
    await db.checks.put({
      pinId: 'a',
      watchId: 'w',
      nextCheckAt: 1,
      failures: 0,
      unreachable: false,
    })
    await deletePin(db, 'a')
    expect(await db.pins.count()).toBe(0)
    expect(await db.checks.count()).toBe(0)
    expect(await db.tombstones.toArray()).toEqual([{ pinId: 'a', updatedAt: 5_001 }])
    expect(await db.outbox.toArray()).toEqual([{ pinId: 'a', updatedAt: 5_001, deleted: true }])
    expect(await db.dismissed.count()).toBe(0)
  })

  it('dismisses the URL of an auto pin', async () => {
    await savePin(db, pin({ source: 'auto' }))
    await deletePin(db, 'a')
    expect(await db.dismissed.toArray()).toEqual([
      { urlHash: await hashUrl('https://example.com/a') },
    ])
  })

  it('ignores an unknown id', async () => {
    await deletePin(db, 'missing')
    expect(await db.tombstones.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })
})

it('hashes a URL with SHA-256', async () => {
  expect(await hashUrl('abc')).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})
