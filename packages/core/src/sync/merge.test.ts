import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Pin } from '../types.ts'
import { collapsePins, mergePin } from './merge.ts'
import { testPin, testWatch, uuid } from './testing.ts'

const armed = testWatch()
const fired = testWatch({ state: 'fired', firedAt: 5, change: 'EUR 2.00 to EUR 1.00' })

describe('mergePin', () => {
  it('takes a newer remote pin as it is', () => {
    const remote = testPin({ title: 'New', updatedAt: 11 })
    expect(mergePin(testPin(), remote)).toBe(remote)
  })

  it('keeps a newer local pin and raises it above both', () => {
    const merged = mergePin(testPin({ title: 'New', updatedAt: 20 }), testPin({ updatedAt: 11 }))
    expect(merged).toMatchObject({ title: 'New', updatedAt: 21 })
  })

  it('sees equal pins as equal, whatever the field order', () => {
    const vectors = new Int8Array(384).fill(3)
    const remote = testPin({ watch: armed, vectors })
    const local = Object.fromEntries(Object.entries(remote).reverse()) as unknown as Pin
    expect(mergePin({ ...local, vectors: vectors.slice() }, remote)).toBe(remote)
  })

  it('notices a difference in the vectors alone', () => {
    const [a, b] = [1, 2].map((n) => testPin({ vectors: new Int8Array(384).fill(n) })) as [Pin, Pin]
    expect(mergePin(a, b).vectors).toEqual(mergePin(b, a).vectors)
  })

  it('never re-arms a watch that fired on either side', () => {
    const edited = testPin({ title: 'New', watch: armed, updatedAt: 20 })
    const checked = testPin({ watch: fired, updatedAt: 15 })
    for (const merged of [mergePin(edited, checked), mergePin(checked, edited)]) {
      expect(merged).toMatchObject({ title: 'New', watch: fired, updatedAt: 21 })
    }
  })

  it('keeps the watch armed later, even from the older edit', () => {
    const rearmed = testWatch({ id: 'w2', armedAt: 9 })
    const a = testPin({ watch: fired, updatedAt: 20 })
    const b = testPin({ watch: rearmed, updatedAt: 15 })
    expect(mergePin(a, b).watch).toEqual(rearmed)
    expect(mergePin(b, a).watch).toEqual(rearmed)
  })

  it('lets the newer edit remove or add a watch', () => {
    const without = testPin({ updatedAt: 20 })
    const removed = mergePin(testPin({ watch: armed }), without)
    expect(removed).toBe(without)
    const added = testPin({ watch: armed, updatedAt: 20 })
    expect(mergePin(testPin(), added)).toBe(added)
  })
})

const watches = fc.option(
  fc
    .record({
      id: fc.constantFrom('w1', 'w2'),
      state: fc.constantFrom('armed' as const, 'fired' as const),
      armedAt: fc.integer({ min: 1, max: 3 }),
    })
    .map(testWatch),
)
const versions = fc
  .record({
    title: fc.constantFrom('a', 'b', 'c'),
    updatedAt: fc.integer({ min: 1, max: 4 }),
    watch: watches,
    shareId: fc.constantFrom(null, 's1', 's2'),
  })
  .map(testPin)
const content = ({ updatedAt: _, ...rest }: Pin) => rest

describe('merging in any order', () => {
  it('gives both devices the same content', async () => {
    await fc.assert(
      fc.property(versions, versions, (a, b) => {
        expect(content(mergePin(a, b))).toEqual(content(mergePin(b, a)))
      }),
    )
  })

  it('settles: merging the outcome again changes nothing', async () => {
    await fc.assert(
      fc.property(versions, versions, (a, b) => {
        const merged = mergePin(a, b)
        expect(mergePin(a, merged)).toBe(merged)
        expect(mergePin(b, merged)).toBe(merged)
      }),
    )
  })
})

describe('collapsePins', () => {
  it('ends with the same pin in whatever order three are merged', async () => {
    const made = fc.integer({ min: 1, max: 3 })
    await fc.assert(
      fc.property(fc.tuple(made, made, made), ([x, y, z]) => {
        const [a, b, c] = [x, y, z].map((pinnedAt, n) => testPin({ id: uuid(n), pinnedAt })) as [
          Pin,
          Pin,
          Pin,
        ]
        const left = collapsePins(collapsePins(a, b).keep, c).keep
        const right = collapsePins(a, collapsePins(b, c).keep).keep
        expect(left).toEqual(right)
        expect(left.pinnedAt).toBe(Math.max(x, y, z))
      }),
    )
  })

  it('keeps the pin made later, whichever side it is on and however often the other was edited', () => {
    const a = testPin({ id: uuid(1), title: 'A', updatedAt: 99 })
    const b = testPin({ id: uuid(2), title: 'B', pinnedAt: 2 })
    expect(collapsePins(a, b)).toEqual({ keep: b, drop: a })
    expect(collapsePins(b, a).keep).toBe(b)
  })

  it('keeps the smaller id of two pins made at the same time', () => {
    const a = testPin({ id: uuid(1), title: 'A' })
    const b = testPin({ id: uuid(2), title: 'B', updatedAt: 99 })
    expect(collapsePins(a, b)).toEqual({ keep: a, drop: b })
    expect(collapsePins(b, a).keep).toBe(a)
  })

  it('carries over the watch, share and selection, above both versions', () => {
    const a = testPin({ id: uuid(1), title: 'A' })
    const b = testPin({ id: uuid(2), watch: armed, shareId: 's', selection: 'q', updatedAt: 99 })
    expect(collapsePins(a, b).keep).toEqual({
      ...a,
      watch: armed,
      shareId: 's',
      selection: 'q',
      selectedTexts: ['q'],
      updatedAt: 100,
    })
  })

  it('keeps its own share and the watch armed later', () => {
    const later = testWatch({ id: 'w2', armedAt: 9 })
    const a = testPin({ id: uuid(1), watch: armed, shareId: 'mine', selection: 'mine' })
    const b = testPin({ id: uuid(2), watch: later, shareId: 'other', selection: 'other' })
    expect(collapsePins(a, b).keep).toMatchObject({
      watch: later,
      shareId: 'mine',
      selection: 'mine',
      selectedTexts: ['mine', 'other'],
    })
  })

  it('keeps every selection of both, and does so only once', () => {
    const a = testPin({ id: uuid(1), selection: 'a2', selectedTexts: ['a1', 'both'] })
    const b = testPin({ id: uuid(2), selection: 'both', selectedTexts: ['b1'] })
    const { keep } = collapsePins(a, b)
    expect(keep).toMatchObject({ selection: 'a2', selectedTexts: ['a2', 'a1', 'both', 'b1'] })
    expect(keep.updatedAt).toBe(11)
    expect(collapsePins(keep, b).keep).toBe(keep)
  })

  it('asks for new vectors when it took over a text, and both devices still agree', () => {
    const vectors = new Int8Array(384).fill(5)
    const a = testPin({ id: uuid(1), selection: 'a', vectors })
    const b = testPin({ id: uuid(2), selection: 'b', vectors })
    const { keep } = collapsePins(a, b)
    expect(keep.vectors).toBeNull()
    expect(collapsePins(b, a).keep).toEqual(keep)
    // One device makes the vectors first. The other takes them, and has nothing to add.
    const embedded = { ...keep, vectors: new Int8Array(384).fill(6), updatedAt: keep.updatedAt + 1 }
    expect(mergePin(keep, embedded)).toBe(embedded)
    expect(collapsePins(embedded, b).keep).toBe(embedded)
  })

  it('keeps the vectors when only the watch or the share is new', () => {
    const vectors = new Int8Array(384).fill(5)
    const a = testPin({ id: uuid(1), selection: 'a', vectors })
    const b = testPin({ id: uuid(2), selection: ' a ', shareId: 's' })
    expect(collapsePins(a, b).keep).toMatchObject({ shareId: 's', vectors, selection: 'a' })
  })

  it('takes the selections of the later of two edits of one pin', () => {
    const local = testPin({ selection: 'x', selectedTexts: ['y'] })
    const remote = testPin({ selection: 'x', updatedAt: 11 })
    expect(mergePin(local, remote)).toBe(remote)
  })
})

describe('two copies of an imported pin, neither edited', () => {
  const imported = testPin({ pinnedAt: 500, updatedAt: 1, restored: true })
  const improved = { ...imported, title: 'From a model', updatedAt: 2 }

  it('keeps the background work, wherever it was done', () => {
    expect(mergePin(improved, imported)).toMatchObject({ title: 'From a model' })
    expect(mergePin(imported, improved)).toBe(improved)
  })

  it('still gives way to a real copy', () => {
    const real = testPin({ pinnedAt: 500, updatedAt: 600, title: 'Edited' })
    expect(mergePin(improved, real)).toBe(real)
  })
})
