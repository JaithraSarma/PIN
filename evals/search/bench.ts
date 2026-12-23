/** Times the linear scan on synthetic pins: 5 passages and about 6,000 characters each. */
import { related, search, toInt8 } from '@pin/core/search'
import { EMBEDDING_DIM, type Pin } from '@pin/core/types'

const PASSAGES = 5
const RUNS = 15

function randomVectors(count: number): Int8Array {
  const all = new Int8Array(count * EMBEDDING_DIM)
  for (let i = 0; i < count; i++) {
    const raw = Array.from({ length: EMBEDDING_DIM }, () => Math.random() - 0.5)
    const length = Math.hypot(...raw)
    all.set(toInt8(raw.map((x) => x / length)), i * EMBEDDING_DIM)
  }
  return all
}

const vocabulary = Array.from({ length: 5000 }, () => Math.random().toString(36).slice(2, 8))
const text = (words: number) =>
  Array.from({ length: words }, () => vocabulary[Math.floor(Math.random() * 5000)]).join(' ')

function makePin(i: number): Pin {
  return {
    id: String(i),
    url: `https://example.com/${i}`,
    hostname: 'example.com',
    title: text(8),
    summary: text(25),
    entities: [],
    text: text(860),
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
    vectors: randomVectors(PASSAGES),
  }
}

function time(what: string, work: () => unknown): void {
  const times = Array.from({ length: RUNS }, () => {
    const start = performance.now()
    work()
    return performance.now() - start
  }).sort((a, b) => a - b)
  const at = (share: number) => times[Math.floor((RUNS - 1) * share)]?.toFixed(1)
  console.log(`  ${what}: median ${at(0.5)} ms, slowest ${at(1)} ms`)
}

const query = `${vocabulary[0]} ${vocabulary[1]} ${vocabulary[2]}`
for (const count of [1_000, 10_000]) {
  const pins = Array.from({ length: count }, (_, i) => makePin(i))
  const [first] = pins
  if (!first) throw new Error('No pins')
  console.log(`${count} pins`)
  time('search by meaning and keywords', () => search(query, pins, randomVectors(1)))
  time('search by keywords alone', () => search(query, pins, null))
  time('related pins', () => related(first, pins))
}
