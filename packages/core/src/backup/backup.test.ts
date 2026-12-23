import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { deletePin, PinDb, savePin } from '../db.ts'
import { testPin, testWatch, uuid } from '../sync/testing.ts'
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
  const pin = testPin({ vectors, structured: 'model', selection: 'a\nb', shareId: uuid(7) })
  await savePin(from, pin)
  expect(await importBackup(to, await exportBackup(from))).toEqual({
    added: 1,
    known: 0,
    invalid: 0,
  })
  const { updatedAt: _, ...rest } = pin
  expect(await to.pins.toArray()).toEqual([{ ...rest, updatedAt: expect.any(Number) }])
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
