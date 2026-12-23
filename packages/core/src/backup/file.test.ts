import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PinDb, savePin } from '../db.ts'
import { testPin } from '../sync/testing.ts'
import { exportBackup, importFile } from './index.ts'

let db: PinDb
beforeEach(() => {
  db = new PinDb(crypto.randomUUID())
})
afterEach(() => db.delete())

it('says what became of the pins in a file', async () => {
  await savePin(db, testPin())
  const backup = JSON.parse(await exportBackup(db))
  backup.pins.push({ id: 'broken' })
  const file = new File([JSON.stringify(backup)], 'pin.json')
  expect(await importFile(db, file)).toEqual({
    ok: true,
    notice: '0 added, 1 already here, 1 could not be read.',
  })
})

it('refuses other files and says when nothing could be saved', async () => {
  expect(await importFile(db, new File(['{}'], 'other.json'))).toMatchObject({
    reason: 'This file is not an export from Pin.',
  })
  vi.spyOn(console, 'error').mockReturnValueOnce()
  const unreadable = { text: () => Promise.reject(new Error('gone')) } as unknown as File
  expect(await importFile(db, unreadable)).toMatchObject({ ok: false })
})
