import 'fake-indexeddb/auto'
import { deletePin, PinDb, savePin, updatePin } from '@pin/core/db'
import { passages } from '@pin/core/search'
import { EMBEDDING_DIM, type Pin } from '@pin/core/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { getSetting, readStatus, setSetting } from '../../utils/settings'
import { never, testPin } from './testing'

const embed = vi.hoisted(() => vi.fn<(texts: string[], kind: string) => Promise<Int8Array>>())
vi.mock('./embedder', () => ({ embed }))

const MINUTE = 60_000
const longText = Array.from({ length: 220 * 7 }, (_, i) => `word${i}`).join(' ')

let db: PinDb
let processPending: (db: PinDb) => Promise<void>

/** The same database with none of the memory, which is what a stopped worker comes back to. */
async function startWorker() {
  vi.resetModules()
  ;({ processPending } = await import('./pending'))
}

beforeEach(async () => {
  fakeBrowser.reset()
  db = new PinDb(crypto.randomUUID())
  // Each vector carries the length of its text, so it shows what it was made from.
  embed.mockReset().mockImplementation(async (texts) => vectorsFor(texts))
  await startWorker()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await db.delete()
})

function vectorsFor(texts: string[]): Int8Array {
  return Int8Array.from(texts.flatMap((text) => Array(EMBEDDING_DIM).fill(text.length % 100)))
}

function groqAnswers(...answers: (Response | (() => Promise<Response>))[]) {
  const stub = vi.fn(async (_url: string, _init: RequestInit) => {
    const answer = answers.shift()
    if (!answer) throw new Error('Unexpected request')
    return typeof answer === 'function' ? answer() : answer
  })
  vi.stubGlobal('fetch', stub)
  return stub
}

function groqSays(title: string): Response {
  const content = JSON.stringify({ title, summary: 'A lamp with an arc.', entities: [] })
  return Response.json({ choices: [{ message: { content } }] })
}

const get = (id: string) => db.pins.get(id) as Promise<Pin>
const alarm = () => browser.alarms.get('pending')

it('embeds every pin that has no vectors, then sleeps', async () => {
  await savePin(db, testPin('a'))
  await savePin(db, testPin('b', { text: longText }))
  await processPending(db)
  for (const pin of await db.pins.toArray()) expect(pin.vectors).toEqual(vectorsFor(passages(pin)))
  expect(embed.mock.calls.every(([texts]) => texts.length <= 3)).toBe(true)
  expect(await alarm()).toBeFalsy()
  expect(await getSetting(db, 'embedding')).toBeUndefined()
})

it('keeps the worker awake through many short batches and a slow Groq', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const awake = vi
    .spyOn(browser.runtime, 'getPlatformInfo')
    .mockImplementation(async () => ({}) as never)
  await setSetting(db, 'groqKey', 'gsk_x')
  await savePin(db, testPin('a', { text: longText, structured: 'pending' }))
  groqAnswers(async () => {
    vi.advanceTimersByTime(45_000)
    return groqSays('Lamp')
  })
  embed.mockImplementation(async (texts) => {
    vi.advanceTimersByTime(15_000)
    return vectorsFor(texts)
  })
  await processPending(db)
  const seconds = 45 + 15 * embed.mock.calls.length
  expect(awake).toHaveBeenCalledTimes(Math.floor(seconds / 20))
  expect(vi.getTimerCount()).toBe(0)
})

it('goes on after the worker was stopped, without starting over', async () => {
  await savePin(db, testPin('a', { text: longText }))
  embed.mockImplementationOnce(async (texts) => vectorsFor(texts)).mockReturnValueOnce(never)
  void processPending(db)
  await vi.waitFor(() => expect(embed).toHaveBeenCalledTimes(2))
  expect(await alarm()).toBeTruthy()

  await startWorker()
  embed.mockClear()
  await processPending(db)
  const pin = await get('a')
  expect(pin.vectors).toEqual(vectorsFor(passages(pin)))
  expect(embed.mock.calls.flatMap(([texts]) => texts)).toEqual(passages(pin).slice(3))
})

it('throws vectors away when the pin changed while they were made', async () => {
  await savePin(db, testPin('a'))
  embed.mockImplementationOnce(async (texts) => {
    await savePin(db, testPin('other-id', { url: 'https://shop.example/a', text: 'New words.' }))
    return vectorsFor(texts)
  })
  await processPending(db)
  const pin = await get('a')
  expect(pin.text).toBe('New words.')
  expect(embed).toHaveBeenCalledTimes(2)
  expect(pin.vectors).toEqual(vectorsFor(passages(pin)))
})

it('keeps nothing of a pin that was deleted while it was embedded', async () => {
  await savePin(db, testPin('a', { text: longText }))
  embed.mockImplementationOnce(async (texts) => {
    await deletePin(db, 'a')
    return vectorsFor(texts)
  })
  await processPending(db)
  expect(await db.pins.count()).toBe(0)
  expect(await getSetting(db, 'embedding')).toBeUndefined()
})

it('tries again later when the model cannot be loaded', async () => {
  vi.spyOn(console, 'warn').mockReturnValue()
  await savePin(db, testPin('a'))
  embed.mockRejectedValueOnce(new Error('offline'))
  await processPending(db)
  await processPending(db)
  expect(embed).toHaveBeenCalledTimes(1)
  expect((await alarm())?.scheduledTime).toBeGreaterThan(Date.now())
  await setSetting(db, 'embedBackoff', { until: Date.now() - 1, failures: 1 })
  await processPending(db)
  expect((await get('a')).vectors).not.toBeNull()
  expect(await getSetting(db, 'embedBackoff')).toBeUndefined()
})

it('takes the title from Groq and makes the vectors from that', async () => {
  await setSetting(db, 'groqKey', 'gsk_x')
  await savePin(db, testPin('a', { structured: 'pending' }))
  await savePin(db, testPin('b'))
  const request = groqAnswers(groqSays('Arc lamp with a marble foot'))
  await processPending(db)
  const pin = await get('a')
  expect(pin).toMatchObject({ title: 'Arc lamp with a marble foot', structured: 'model' })
  expect(pin.vectors).toEqual(vectorsFor(passages(pin)))
  expect(request).toHaveBeenCalledTimes(1)
})

it('drops vectors that were made from the old title', async () => {
  await setSetting(db, 'groqKey', 'gsk_x')
  const old = new Int8Array(EMBEDDING_DIM).fill(1)
  await savePin(db, testPin('a', { structured: 'pending', vectors: old }))
  groqAnswers(groqSays('Another title'))
  await processPending(db)
  const pin = await get('a')
  expect(pin.vectors).toEqual(vectorsFor(passages(pin)))
})

it('ignores an answer about text that has been replaced', async () => {
  await setSetting(db, 'groqKey', 'gsk_x')
  await savePin(db, testPin('a', { structured: 'pending' }))
  const request = groqAnswers(async () => {
    await updatePin(db, 'a', { text: 'New words.', vectors: null })
    return groqSays('Title of the old text')
  }, groqSays('Title of the new text'))
  await processPending(db)
  expect((await get('a')).title).toBe('Title of the new text')
  expect(request).toHaveBeenCalledTimes(2)
})

it('waits as long as Groq asks, and embeds meanwhile', async () => {
  vi.spyOn(console, 'warn').mockReturnValue()
  await setSetting(db, 'groqKey', 'gsk_x')
  await savePin(db, testPin('a', { structured: 'pending' }))
  const limited = new Response('', { status: 429, headers: { 'retry-after': '600' } })
  const request = groqAnswers(limited, groqSays('Better title'))
  await processPending(db)
  await processPending(db)
  expect(request).toHaveBeenCalledTimes(1)
  expect(await get('a')).toMatchObject({ title: 'Arc lamp', structured: 'pending' })
  expect((await get('a')).vectors).not.toBeNull()
  const wait = ((await alarm())?.scheduledTime ?? 0) - Date.now()
  expect(wait).toBeGreaterThan(9 * MINUTE)
  expect(wait).toBeLessThanOrEqual(10 * MINUTE)
})

it('stops asking with a bad key and keeps the local title after a useless answer', async () => {
  vi.spyOn(console, 'warn').mockReturnValue()
  await setSetting(db, 'groqKey', 'gsk_x')
  await savePin(db, testPin('a', { structured: 'pending' }))
  await savePin(db, testPin('b', { structured: 'pending' }))
  const refused = groqAnswers(new Response('', { status: 401 }))
  await processPending(db)
  expect(refused).toHaveBeenCalledTimes(1)
  expect(await getSetting(db, 'groqBadKey')).toBe(true)
  expect(await alarm()).toBeFalsy()

  await db.settings.delete('groqBadKey')
  await db.pins.delete('b')
  const nonsense = () => Promise.resolve(groqSays(''))
  groqAnswers(nonsense, nonsense)
  await processPending(db)
  expect(await get('a')).toMatchObject({ title: 'Arc lamp', structured: 'local' })
})

it('sends Groq nothing in Firefox until the user has agreed there', async () => {
  vi.stubEnv('BROWSER', 'firefox')
  const granted = vi.spyOn(browser.permissions, 'getAll').mockImplementation(async () => ({}))
  await setSetting(db, 'groqKey', 'gsk_x')
  await savePin(db, testPin('a', { structured: 'pending' }))
  const groq = groqAnswers(groqSays('Lamp'))
  await processPending(db)
  expect(groq).not.toHaveBeenCalled()
  expect((await readStatus(db)).groq).toBe('no-consent')

  const data_collection = ['authenticationInfo', 'browsingActivity', 'websiteContent']
  granted.mockImplementation(async () => ({ data_collection }) as never)
  await processPending(db)
  expect(groq).toHaveBeenCalledTimes(1)
  expect((await readStatus(db)).groq).toBe('ready')
})
