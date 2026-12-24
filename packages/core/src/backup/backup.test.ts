import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deletePin, PinDb, savePin } from '../db.ts'
import { decryptPin, encryptPin, sealNewVault } from '../sync/crypto.ts'
import { testPin, testWatch, uuid } from '../sync/testing.ts'
import released from '../sync/version-1.json'
import type { Pin } from '../types.ts'
import { exportBackup, importBackup } from './backup.ts'

let from: PinDb
let to: PinDb

beforeEach(() => {
  from = new PinDb(crypto.randomUUID())
  to = new PinDb(crypto.randomUUID())
})

afterEach(async () => {
  await from.delete()
  await to.delete()
})

it('brings pins back as they were, and queues them for sync', async () => {
  const vectors = new Int8Array(384).fill(-3)
  const pin = testPin({
    vectors,
    structured: 'model',
    selection: 'a\nb',
    selectedTexts: ['a\nb', 'c'],
    shareId: uuid(7),
  })
  await savePin(from, pin)
  expect(await importBackup(to, await exportBackup(from))).toEqual({
    added: 1,
    known: 0,
    invalid: 0,
  })
  // The public page may be gone. If it is not, the settings list it.
  expect(await to.pins.toArray()).toEqual([{ ...pin, shareId: null, restored: true, updatedAt: 1 }])
  expect(await to.outbox.count()).toBe(1)
})

it('clears an armed watch and keeps the record of a fired one', async () => {
  await savePin(from, testPin({ watch: testWatch() }))
  const fired = testWatch({ state: 'fired', firedAt: 5, change: 'Back in stock' })
  await savePin(from, testPin({ id: uuid(2), url: 'https://example.com/2', watch: fired }))
  await importBackup(to, await exportBackup(from))
  expect((await to.pins.get(uuid(1)))?.watch).toBeNull()
  expect((await to.pins.get(uuid(2)))?.watch).toEqual(fired)
  expect(await to.checks.count()).toBe(0)
})

it('leaves a page that is pinned already alone', async () => {
  await savePin(from, testPin({ title: 'Old' }))
  await savePin(to, testPin({ id: uuid(2), title: 'New', watch: testWatch() }))
  expect(await importBackup(to, await exportBackup(from))).toMatchObject({ added: 0, known: 1 })
  expect(await to.pins.toArray()).toMatchObject([
    { id: uuid(2), title: 'New', watch: { id: 'w1' } },
  ])
})

it('restores a deleted pin under a new id', async () => {
  await savePin(from, testPin())
  const backup = await exportBackup(from)
  await deletePin(from, uuid(1))
  expect(await importBackup(from, backup)).toMatchObject({ added: 1 })
  expect((await from.pins.toArray())[0]?.id).not.toBe(uuid(1))
})

it('skips entries that are not valid pins and refuses other files', async () => {
  await savePin(from, testPin())
  const backup = JSON.parse(await exportBackup(from))
  backup.pins.push({ ...backup.pins[0], id: uuid(3), url: 'javascript:alert(1)' }, 'nonsense')
  expect(await importBackup(to, JSON.stringify(backup))).toEqual({ added: 1, known: 0, invalid: 2 })
  expect(await importBackup(to, 'nonsense')).toBeNull()
  expect(await importBackup(to, '{"pins":[]}')).toBeNull()
})

it('exports scored visits without anything that says when they were, and no settings', async () => {
  await from.captureLog.put({ id: 1798000000000000, features: [0, 1], score: 0.7, label: 'save' })
  await from.settings.put({ key: 'groqKey', value: 'gsk_secret' })
  const backup = await exportBackup(from)
  expect(JSON.parse(backup).captureLog).toEqual([
    { id: 'visit-1', features: [0, 1], score: 0.7, label: 'save' },
  ])
  expect(backup).not.toMatch(/gsk_secret|1798000000/)
})

it('takes a pin from the future for one from now, so that later edits count', async () => {
  await savePin(from, testPin({ pinnedAt: Date.now() + 9e9 }))
  await importBackup(to, await exportBackup(from))
  expect((await to.pins.get(uuid(1)))?.pinnedAt).toBeLessThanOrEqual(Date.now())
})

describe('fields that this version does not know', () => {
  async function importWith(extra: object) {
    await savePin(from, testPin())
    const backup = JSON.parse(await exportBackup(from))
    Object.assign(backup.pins[0], extra)
    return importBackup(to, JSON.stringify(backup))
  }

  it('come through an import and the next export', async () => {
    await importWith({ note: 'later', entities: [{ type: 'topic', name: 'Glass', rank: 2 }] })
    const [pin] = JSON.parse(await exportBackup(to)).pins
    expect(pin).toMatchObject({ note: 'later', entities: [{ name: 'Glass', rank: 2 }] })
  })

  it('cannot pose as anything outside the content of a pin', async () => {
    const backup = `{"updatedAt": 9e15, "deleted": true, "__proto__": {"polluted": 1}}`
    await savePin(from, testPin())
    const exported = await exportBackup(from)
    const forged = exported.replace('"pins":[{', `"pins":[{${backup.slice(1, -1)},`)
    expect(await importBackup(to, forged)).toMatchObject({ added: 1 })
    const pin = (await to.pins.get(uuid(1))) as Pin
    expect(pin.updatedAt).toBe(1)
    expect(pin).not.toHaveProperty('deleted')
    expect(pin).not.toHaveProperty('polluted')
    const { key } = await sealNewVault('correct horse battery')
    expect(await decryptPin(key, await encryptPin(key, pin.id, 1, pin))).toEqual(pin)
  })

  it('do not count a long selection as too large', async () => {
    const selection = 'x'.repeat(300_000)
    expect(await importWith({ selection, selectedTexts: [selection] })).toMatchObject({ added: 1 })
  })

  it('take as many selections as merged pins can have, but not without end', async () => {
    const selectedTexts = ['x'.repeat(20_000), 'y'.repeat(20_000)]
    expect(await importWith({ selectedTexts })).toMatchObject({ added: 1 })
    const tooMany = { url: 'https://example.com/2', selectedTexts: ['x'.repeat(300_000)] }
    expect(await importWith(tooMany)).toMatchObject({ added: 0, invalid: 1 })
  })

  it('cannot make a pin larger than any real one', async () => {
    expect(await importWith({ note: 'x'.repeat(300_000) })).toEqual({
      added: 0,
      known: 0,
      invalid: 1,
    })
  })
})

// A change that breaks this makes the exports that people have kept useless.
it('still reads an export made by the first release', async () => {
  expect(await importBackup(to, JSON.stringify(released.backup))).toMatchObject({ added: 1 })
  expect(await to.pins.toArray()).toMatchObject([{ title: 'Arc lamp', product: { sku: 'L1' } }])
})
