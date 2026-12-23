import { readFileSync } from 'node:fs'
import { type Structured, structureLocally, structureWithGroq } from '@pin/core/structure'
import type { PageExtract } from '@pin/core/types'

interface GoldPage
  extends Pick<PageExtract, 'url' | 'title' | 'siteName' | 'description' | 'text'> {
  gold: Pick<Structured, 'title' | 'summary'>
}

// A sanity check against a broken rule, not a target. Only a reader can judge a summary.
const LOCAL_FLOOR = { title: 0.9, summary: 0.5 }

const pages: GoldPage[] = JSON.parse(readFileSync(new URL('pages.json', import.meta.url), 'utf8'))

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/** ROUGE-L: the F1 score of the longest common subsequence of words. */
function rougeL(candidate: string, reference: string): number {
  const a = words(candidate)
  const b = words(reference)
  let previous = new Array<number>(b.length + 1).fill(0)
  for (const word of a) {
    const row = [0]
    for (const [index, other] of b.entries()) {
      const best = Math.max(previous[index + 1] ?? 0, row[index] ?? 0)
      row.push(word === other ? (previous[index] ?? 0) + 1 : best)
    }
    previous = row
  }
  return (2 * (previous.at(-1) ?? 0)) / (a.length + b.length || 1)
}

async function score(name: string, structure: (page: PageExtract) => Promise<Structured>) {
  const total = { title: 0, summary: 0 }
  console.log(`${name}\n  title  summary`)
  for (const { gold, ...page } of pages) {
    const result = await structure({
      ...page,
      wordCount: words(page.text).length,
      selection: null,
      product: null,
      eventAt: null,
    })
    const title = rougeL(result.title, gold.title)
    const summary = rougeL(result.summary, gold.summary)
    total.title += title / pages.length
    total.summary += summary / pages.length
    console.log(`  ${title.toFixed(2)}   ${summary.toFixed(2)}     ${result.title}`)
  }
  console.log(`  ${total.title.toFixed(2)}   ${total.summary.toFixed(2)}     mean ROUGE-L\n`)
  return total
}

const local = await score('Local', async (page) => structureLocally(page))
if (local.title < LOCAL_FLOOR.title || local.summary < LOCAL_FLOOR.summary) {
  console.error(`Below the floor of ${LOCAL_FLOOR.title} and ${LOCAL_FLOOR.summary}`)
  process.exitCode = 1
}

const apiKey = process.env.GROQ_API_KEY
if (apiKey) await score('Groq', (page) => structureWithGroq(page, { apiKey, fetch }))
else console.log('Groq skipped: GROQ_API_KEY is not set')
