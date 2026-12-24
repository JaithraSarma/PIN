import { selections } from '../selections.ts'
import type { Pin } from '../types.ts'

const WORDS = 220 // about 300 tokens; the model reads no more than 512
const MAX_PASSAGES = 15

/** The pin's words in reading order, with the selections first because the user chose them. */
export function chunks(pin: Pin, max = MAX_PASSAGES): string[] {
  const body = [...selections(pin), pin.text || pin.summary].join(' ').trim()
  const words = body.split(/\s+/, WORDS * max)
  const result: string[] = []
  for (let i = 0; i < words.length; i += WORDS) result.push(words.slice(i, i + WORDS).join(' '))
  return result
}

/** The texts to embed. `Pin.vectors` holds one vector for each, in this order. */
export function passages(pin: Pin): string[] {
  const [first, ...rest] = chunks(pin)
  return [`${pin.title}\n${first}`.trim(), ...rest]
}
