import type { Watch } from '@pin/core/types'
import { evaluateWatch, extractProduct } from '@pin/core/watch'
import { parseHTML } from 'linkedom'
import { cases } from './cases.ts'

const url = 'https://shop.example/item'
const read = (html: string) => extractProduct(parseHTML(html).document, url)

let falseAlarms = 0
let missed = 0
for (const { id, kind, before, after, changed } of cases) {
  const baseline = read(before)
  if (!baseline || (kind === 'price' && baseline.priceMinor === null)) {
    throw new Error(`${id}: the first page has nothing to watch`)
  }
  const watch: Watch = {
    id,
    kind,
    deviceId: 'eval',
    armedAt: 0,
    baseline,
    dropPercent: 5,
    eventAt: null,
    state: 'armed',
    firedAt: null,
    change: null,
  }
  const verdict = evaluateWatch(watch, read(after), 1)
  if (verdict.changed && !changed) falseAlarms++
  if (!verdict.changed && changed) missed++
  const mark = verdict.changed === changed ? 'ok  ' : 'FAIL'
  console.log(`${mark} ${id}: ${verdict.change ?? 'no change'}`)
}

console.log(`\n${cases.length} pairs, ${falseAlarms} false alarms, ${missed} missed changes`)
if (falseAlarms || missed) process.exitCode = 1
