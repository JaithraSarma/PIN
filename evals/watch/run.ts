import 'fake-indexeddb/auto'
import { PinDb, savePin } from '@pin/core/db'
import { armWatch, runDueWatches } from '@pin/core/watch/background'
import { cases, type WatchCase } from './cases.ts'

const now = Date.now()

/** Arms the watch on the first page, then runs the check that is due on the second. */
async function watch({ id, kind, before, after, query = '' }: WatchCase): Promise<string> {
  const db = new PinDb(id)
  const pin = await savePin(db, {
    id,
    url: `https://shop.example/item${query}`,
    hostname: 'shop.example',
    title: id,
    summary: '',
    entities: [],
    text: '',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: now,
    structured: 'local',
    product: null,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: null,
  })
  const serve = (html: string) => async (url: string) => ({ url, html })
  const armed = await armWatch(pin, kind, { db, fetchPage: serve(before), deviceId: 'eval', now })
  if (!armed.ok) return 'cannot be watched'
  let pings = 0
  await runDueWatches({
    db,
    fetchPage: serve(after),
    notify: () => {
      pings++
    },
    now: () => now + 2 * 24 * 60 * 60 * 1000,
  })
  return pings ? 'ping' : 'quiet'
}

let falseAlarms = 0
let otherMistakes = 0
for (const each of cases) {
  const result = await watch(each)
  const isRight = result === each.expected
  if (!isRight && result === 'ping') falseAlarms++
  else if (!isRight) otherMistakes++
  console.log(`${isRight ? 'ok  ' : 'FAIL'} ${each.id}: ${result}`)
}

console.log(`\n${cases.length} pairs, ${falseAlarms} false alarms, ${otherMistakes} other mistakes`)
if (falseAlarms || otherMistakes) process.exitCode = 1
