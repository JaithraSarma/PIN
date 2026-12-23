import type { Result } from '../cloud/index.ts'
import type { PinDb } from '../db.ts'
import { exportBackup, type ImportCount, importBackup } from './backup.ts'

/** Downloads every pin as JSON. */
export async function downloadBackup(db: PinDb): Promise<Result> {
  try {
    const file = new Blob([await exportBackup(db)], { type: 'application/json' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `pin-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    // The browser has to start reading it first.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return { ok: true }
  } catch (error) {
    console.error('Export failed', error)
    return { ok: false, reason: 'The export did not work. Try again.' }
  }
}

/** Adds the pins of an export. Pages that are pinned already stay as they are. */
export async function importFile(db: PinDb, file: File): Promise<Result> {
  let count: ImportCount | null
  try {
    count = await importBackup(db, await file.text())
  } catch (error) {
    console.error('Import failed', error)
    return { ok: false, reason: 'The pins could not be saved. Your disk may be full.' }
  }
  if (!count) return { ok: false, reason: 'This file is not an export from Pin.' }
  const parts = [`${count.added} added`]
  if (count.known) parts.push(`${count.known} already here`)
  if (count.invalid) parts.push(`${count.invalid} could not be read`)
  return { ok: true, notice: `${parts.join(', ')}.` }
}
