import { hashUrl, improvePin, type PinDb } from '@pin/core/db'
import { passages } from '@pin/core/search'
import { StructureError, structureWithGroq } from '@pin/core/structure'
import { EMBEDDING_DIM, type Pin } from '@pin/core/types'
import { browser } from 'wxt/browser'
import { hasConsent } from '../../utils/consent'
import { type Backoff, getSetting, setSetting } from '../../utils/settings'
import { embed } from './embedder'
import { keepAlive } from './keep-alive'

/** Wakes a stopped worker to go on with pins that still need a model. */
export const PENDING_ALARM = 'pending'

const MINUTE = 60_000
const PASSAGES_AT_ONCE = 3
const GROQ_TIMEOUT_MS = 60_000

let running: Promise<void> | null = null
let again = false

/** Pins that need work are found in the database, so nothing is lost when the worker stops. */
export function processPending(db: PinDb): Promise<void> {
  again = true
  running ??= keepAlive(() => run(db))
  return running
}

/** Whether Groq may be asked. Without consent new pins wait, and the settings have to say so. */
export async function noteGroqConsent(db: PinDb): Promise<boolean> {
  const isAllowed = await hasConsent('groq')
  await db.transaction('rw', db.settings, async () => {
    const hasStopped = !isAllowed && Boolean(await getSetting(db, 'groqKey'))
    if (hasStopped) await setSetting(db, 'groqNoConsent', true)
    else await db.settings.delete('groqNoConsent')
  })
  return isAllowed
}

async function run(db: PinDb): Promise<void> {
  try {
    while (again) {
      again = false
      const useGroq = (await noteGroqConsent(db)) && Boolean(await getSetting(db, 'groqKey'))
      const ids = await db.pins
        .filter((pin) => pin.vectors === null || (useGroq && pin.structured === 'pending'))
        .primaryKeys()
      if (ids.length === 0) {
        await browser.alarms.clear(PENDING_ALARM)
        continue
      }
      await browser.alarms.create(PENDING_ALARM, { delayInMinutes: 1, periodInMinutes: 1 })
      for (const id of ids) {
        // The better title comes first, because the vectors are made from it.
        await askGroq(db, id)
        await embedPin(db, id)
      }
      await scheduleRetry(db)
    }
  } finally {
    running = null
  }
}

async function scheduleRetry(db: PinDb): Promise<void> {
  const waits = [await getSetting(db, 'groqBackoff'), await getSetting(db, 'embedBackoff')]
  const times = waits.flatMap((wait) => (wait && wait.until > Date.now() ? [wait.until] : []))
  if (times.length > 0) await browser.alarms.create(PENDING_ALARM, { when: Math.min(...times) })
  else await browser.alarms.clear(PENDING_ALARM)
}

async function backOff(
  db: PinDb,
  key: 'groqBackoff' | 'embedBackoff',
  afterMs?: number,
): Promise<void> {
  const failures = ((await getSetting(db, key))?.failures ?? 0) + 1
  const wait = afterMs ?? Math.min(2 ** (failures - 1), 60) * MINUTE
  await setSetting(db, key, { until: Date.now() + wait, failures })
}

function isWaiting(backoff: Backoff | undefined): boolean {
  return backoff !== undefined && backoff.until > Date.now()
}

function sameText(a: Pin, b: Pin): boolean {
  return passages(a).join('\n') === passages(b).join('\n')
}

async function askGroq(db: PinDb, id: string): Promise<void> {
  const apiKey = await getSetting(db, 'groqKey')
  if (!apiKey || (await getSetting(db, 'groqBadKey'))) return
  if (isWaiting(await getSetting(db, 'groqBackoff'))) return
  const pin = await db.pins.get(id)
  if (pin?.structured !== 'pending' || !(await hasConsent('groq'))) return

  let changes: Partial<Pick<Pin, 'title' | 'summary' | 'entities' | 'structured' | 'vectors'>>
  try {
    const page = {
      url: pin.url,
      title: pin.title,
      description: pin.summary,
      siteName: null,
      text: pin.text,
      wordCount: 0,
      selection: pin.selection,
      product: pin.product,
      eventAt: pin.eventAt,
    }
    const signal = AbortSignal.timeout(GROQ_TIMEOUT_MS)
    changes = { ...(await structureWithGroq(page, { apiKey, fetch, signal })), structured: 'model' }
  } catch (error) {
    console.warn('Groq gave no result', error)
    if (!(error instanceof StructureError) || error.code === 'unavailable') {
      return backOff(db, 'groqBackoff')
    }
    if (error.code === 'rate-limited') {
      return backOff(db, 'groqBackoff', (error.retryAfterSeconds ?? 60) * 1000)
    }
    if (error.code === 'bad-key') return setSetting(db, 'groqBadKey', true)
    changes = { structured: 'local' }
  }
  await db.settings.delete('groqBackoff')

  await db.transaction('rw', db.pins, db.outbox, async () => {
    const current = await db.pins.get(id)
    if (!current) return
    if (!sameText(current, pin) || current.summary !== pin.summary) {
      again = true // Pinned again meanwhile, so this answer is about the old text.
      return
    }
    if (!sameText({ ...current, ...changes }, current)) changes.vectors = null
    await improvePin(db, id, changes)
  })
}

/** Takes up to 13 seconds, so it keeps what it has after every few passages. */
async function embedPin(db: PinDb, id: string): Promise<void> {
  if (isWaiting(await getSetting(db, 'embedBackoff'))) return
  const pin = await db.pins.get(id)
  if (!pin || pin.vectors) return
  const texts = passages(pin)
  const textHash = await hashUrl(texts.join('\n'))
  const saved = await getSetting(db, 'embedding')
  let vectors = saved?.pinId === id && saved.textHash === textHash ? saved.vectors : new Int8Array()

  while (vectors.length < texts.length * EMBEDDING_DIM) {
    const start = vectors.length / EMBEDDING_DIM
    let next: Int8Array
    try {
      next = await embed(texts.slice(start, start + PASSAGES_AT_ONCE), 'passage')
    } catch (error) {
      console.warn('Pin could not be embedded', error)
      return backOff(db, 'embedBackoff')
    }
    vectors = Int8Array.from([...vectors, ...next])
    if (!(await keepVectors(db, pin, textHash, vectors, texts.length))) return
  }
  await db.settings.delete('embedBackoff')
}

/** False when the pin was deleted or changed, in which case the vectors describe something else. */
function keepVectors(
  db: PinDb,
  pin: Pin,
  textHash: string,
  vectors: Int8Array,
  count: number,
): Promise<boolean> {
  return db.transaction('rw', db.pins, db.outbox, db.settings, async () => {
    const current = await db.pins.get(pin.id)
    if (!current || !sameText(current, pin)) {
      await db.settings.delete('embedding')
      again = true
      return false
    }
    if (vectors.length < count * EMBEDDING_DIM) {
      await setSetting(db, 'embedding', { pinId: pin.id, textHash, vectors })
    } else {
      await improvePin(db, pin.id, { vectors })
      await db.settings.delete('embedding')
    }
    return true
  })
}
