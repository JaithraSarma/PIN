import { readFileSync } from 'node:fs'
import { CAPTURE_THRESHOLD, type Signals, scoreCapture, scoreFeatures } from '@pin/core/capture'

type Session = { id: string | number; description?: string; label: 'save' | 'ignore' } & (
  | { signals: Signals }
  | { features: number[] } // a row exported from captureLog
)

// The totals recorded in ../README.md. v3 misses the launch target on holdout-3, so CI (--ci) guards
// against getting worse, while the plain run still fails until the target is met.
const HOLDOUTS = {
  'holdout-2': { precision: 25 / 30, recall: 25 / 38 },
  'holdout-3': { precision: 14 / 22, recall: 14 / 21 },
}
const MIN_PRECISION = 0.75
const MIN_RECALL = 0.65

function judge(session: Session): { score: number; pin: boolean } {
  if ('signals' in session) return scoreCapture(session.signals)
  const score = scoreFeatures(session.features)
  return { score, pin: score >= CAPTURE_THRESHOLD }
}

function evaluate(name: string, listMistakes: boolean) {
  const sessions: Session[] = JSON.parse(
    readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'),
  )
  let hits = 0
  let pinned = 0
  let wanted = 0
  for (const session of sessions) {
    const { pin, score } = judge(session)
    const want = session.label === 'save'
    if (pin) pinned++
    if (want) wanted++
    if (pin && want) hits++
    if (listMistakes && pin !== want) {
      const mistake = want ? 'missed' : 'wrongly saved'
      console.log(`  ${mistake} ${session.id} (${score.toFixed(2)}) ${session.description ?? ''}`)
    }
  }
  const precision = pinned ? hits / pinned : 0
  const recall = wanted ? hits / wanted : 0
  console.log(
    `${name}: precision ${precision.toFixed(3)} (${hits}/${pinned}), recall ${recall.toFixed(3)} (${hits}/${wanted}), ${sessions.length} sessions`,
  )
  return { precision, recall }
}

// With --dev the holdout files are never read, so tuning cannot leak into them.
if (process.argv.includes('--dev')) {
  evaluate('dev', true)
} else {
  evaluate('dev', false)
  const ci = process.argv.includes('--ci')
  for (const [name, recorded] of Object.entries(HOLDOUTS)) {
    const { precision, recall } = evaluate(name, false)
    if (precision < MIN_PRECISION || recall < MIN_RECALL) {
      console.error(`${name} misses the launch target: ${MIN_PRECISION} and ${MIN_RECALL}`)
      if (!ci) process.exitCode = 1
    }
    if (ci && (precision < recorded.precision || recall < recorded.recall)) {
      console.error(`${name} is worse than the recorded result`)
      process.exitCode = 1
    }
  }
}
