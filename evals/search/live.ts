/**
 * Runs the real model in the real Chrome extension. It needs the network, so CI does not run it.
 * Checks that nothing executable is fetched, that the model is pinned, that a restarted browser
 * works offline, that the same script runs in a page (as in Firefox), and that ranking makes sense.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { passages, related, search } from '@pin/core/search'
import { EMBEDDING_DIM, type Pin } from '@pin/core/types'
import { type BrowserContext, chromium, type Worker } from '@playwright/test'
import buildExtension from '../../e2e/build-extension.ts'
import { pages, queries } from './corpus.ts'

type Kind = 'query' | 'passage'
type Send = (message: object) => Promise<number[] | null>
declare const chrome: { runtime: { sendMessage: Send } }

const REVISION = 'ea104dacec62c0de699686887e3f920caeb4f3e3'
const extension = fileURLToPath(
  new URL('../../apps/extension/.output/chrome-mv3-e2e', import.meta.url),
)

function check(ok: boolean, what: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) process.exitCode = 1
}

async function launch(profile: string, args: string[] = []) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, ...args],
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const page = await context.newPage()
  await page.goto(new URL('/popup.html', worker.url()).href)
  return { context, worker, page }
}

/** A message is answered by the other side: a page asks the worker, the worker asks a page. */
async function embed(
  from: Worker | Awaited<ReturnType<typeof launch>>['page'],
  texts: string[],
  kind: Kind,
) {
  const message = { type: 'embed', texts, kind }
  const run = (m: object) => chrome.runtime.sendMessage(m)
  const vectors = await ('goto' in from ? from.evaluate(run, message) : from.evaluate(run, message))
  if (vectors?.length !== texts.length * EMBEDDING_DIM) throw new Error('No vectors came back')
  return Int8Array.from(vectors)
}

async function timed<T>(what: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now()
  const result = await work()
  console.log(`     ${what}: ${Math.round(performance.now() - start)} ms`)
  return result
}

function cosine(a: Int8Array, b: Int8Array): number {
  return a.reduce((sum, x, i) => sum + x * (b[i] ?? 0), 0) / (127 * 127)
}

const range = (values: number[]) =>
  `${Math.min(...values).toFixed(2)} to ${Math.max(...values).toFixed(2)}`

buildExtension()
const profile = await mkdtemp(join(tmpdir(), 'pin-live-'))
let context: BrowserContext | undefined
try {
  const online = await launch(profile)
  context = online.context
  const requests: string[] = []
  context.on('request', (request) => requests.push(request.url()))

  const first = await timed('first query, with the 34 MB download', () =>
    embed(online.page, [queries[0]?.query ?? ''], 'query'),
  )
  const remote = requests.map((url) => new URL(url)).filter((url) => url.protocol === 'https:')
  check(
    remote.length > 0 &&
      remote.every((url) => /(^|\.)(huggingface\.co|hf\.co)$/.test(url.hostname)),
    `only Hugging Face is contacted: ${[...new Set(remote.map((url) => url.hostname))].join(', ')}`,
  )
  check(
    remote.every((url) => url.hostname !== 'huggingface.co' || url.pathname.includes(REVISION)),
    'every file comes from the pinned revision',
  )
  check(
    remote.every((url) => !/\.(m?js|wasm)$/.test(url.pathname)),
    'no script or WebAssembly is fetched',
  )

  const pins: Pin[] = []
  await timed(`${pages.length} short passages`, async () => {
    for (const [i, { title, text }] of pages.entries()) {
      const url = `https://example.com/${i}`
      const pin: Pin = {
        id: String(i),
        url,
        hostname: 'example.com',
        title,
        text,
        summary: '',
        entities: [],
        selection: null,
        source: 'page',
        why: null,
        pinnedAt: i,
        updatedAt: i,
        structured: 'local',
        product: null,
        eventAt: null,
        suggestedWatch: null,
        watch: null,
        shareId: null,
        vectors: null,
      }
      pin.vectors = await embed(online.page, passages(pin), 'passage')
      pins.push(pin)
    }
  })
  const longText = Array.from(
    { length: 220 },
    (_, i) => pages[i % 12]?.text.split(' ')[i % 25],
  ).join(' ')
  await timed('one full pin of 15 passages', () =>
    embed(
      online.page,
      Array.from({ length: 15 }, () => longText),
      'passage',
    ),
  )

  let firstPlaces = 0
  const right: number[] = []
  const offTopic: number[] = []
  for (const { query, answer } of queries) {
    const vector = await embed(online.page, [query], 'query')
    const topic = pages.find((page) => page.title === answer)?.topic
    for (const [i, pin] of pins.entries()) {
      const similarity = cosine(vector, pin.vectors ?? vector)
      if (pin.title === answer) right.push(similarity)
      else if (pages[i]?.topic !== topic) offTopic.push(similarity)
    }
    const results = search(query, pins, vector)
    const shown = results.map((r) => `${r.pin.title} ${r.score.toFixed(2)}`).join(' | ')
    const place = results.findIndex((r) => r.pin.title === answer)
    if (place === 0) firstPlaces++
    const ok = answer === null ? results.length === 0 : place >= 0 && place < 3
    check(ok, `"${query}" gives ${shown || 'nothing'}`)
  }
  const answerable = queries.filter((q) => q.answer !== null).length
  console.log(`     right page first for ${firstPlaces} of ${answerable} queries`)
  console.log(`     query similarity: right page ${range(right)}, other topics ${range(offTopic)}`)

  const same: number[] = []
  const different: number[] = []
  for (const [i, a] of pins.entries()) {
    for (const [j, b] of pins.entries()) {
      if (j <= i || !a.vectors || !b.vectors) continue
      const group = pages[i]?.topic === pages[j]?.topic ? same : different
      group.push(cosine(a.vectors, b.vectors))
    }
    console.log(
      `     related to ${a.title}: ${related(a, pins)
        .map((p) => p.title)
        .join(' | ')}`,
    )
  }
  console.log(`     page similarity: same topic ${range(same)}, other topics ${range(different)}`)
  await context.close()

  const offline = await launch(profile, ['--host-resolver-rules=MAP * ~NOTFOUND'])
  context = offline.context
  const again = await timed('first query after a restart, offline', () =>
    embed(offline.page, [queries[0]?.query ?? ''], 'query'),
  )
  check(cosine(first, again) > 0.99, 'the model works offline after a restart')
  await timed('next query', () => embed(offline.page, ['another query'], 'query'))

  await offline.page.addScriptTag({ url: '/background.js' })
  const inPage = await embed(offline.worker, [queries[0]?.query ?? ''], 'query')
  check(cosine(first, inPage) > 0.99, 'background.js also embeds when it runs in a page')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
