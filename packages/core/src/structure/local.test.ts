import { expect, it } from 'vitest'
import type { PageExtract } from '../types.ts'
import { structureLocally } from './local.ts'

const page: PageExtract = {
  url: 'https://www.materials.example/glass',
  title: 'How glass works',
  description: '',
  siteName: null,
  text: '',
  wordCount: 0,
  selection: null,
  product: null,
  eventAt: null,
}
const local = (changes: Partial<PageExtract>) => structureLocally({ ...page, ...changes })

it.each([
  ['How glass works | Materials Today', 'Materials Today', 'How glass works'],
  ['How glass works - materials', null, 'How glass works'],
  ['Materials.example: How glass works', null, 'How glass works'],
  ['Glass - how it works - Materials', null, 'Glass - how it works'],
  ['Glass - how it works', 'Materials', 'Glass - how it works'],
  ['Well-known glass', 'glass', 'Well-known glass'],
  ['Materials', 'Materials', 'Materials'],
  ['🎤 How glass works', null, 'How glass works'],
  ['🎤', null, 'www.materials.example'],
])('cleans the title "%s"', (title, siteName, expected) => {
  expect(local({ title, siteName }).title).toBe(expected)
})

it('shortens long titles at a word', () => {
  const { title } = local({ title: 'glass '.repeat(30) })
  expect(title.length).toBeLessThanOrEqual(90)
  expect(title).toMatch(/glass…$/)
  expect(local({ title: '硝'.repeat(200) }).title).toHaveLength(90)
})

it('prefers the description for the summary', () => {
  const text = 'Glass is a solid.'
  expect(local({ description: 'Why glass is hard. 🔥', text }).summary).toBe('Why glass is hard.')
  expect(local({ description: page.title, text }).summary).toBe(text)
})

it('otherwise takes whole sentences from the prose', () => {
  const text = `How glass works\nBy A. Writer\nGlass is a solid. It has no crystals.\n${'Atoms stay where they are. '.repeat(20)}`
  const { summary } = local({ text })
  expect(summary).toMatch(/^Glass is a solid\. It has no crystals\. Atoms stay/)
  expect(summary).toMatch(/are\.$/)
  expect(summary.length).toBeLessThanOrEqual(240)
})

it('cuts a sentence that is too long, and copes with no text', () => {
  expect(local({ text: `${'glass '.repeat(100)}.` }).summary).toMatch(/glass…$/)
  expect(local({ text: 'A list\nof lines' }).summary).toBe('A list of lines')
  expect(local({}).summary).toBe('')
})

it('names the product', () => {
  const product = { name: 'Arc lamp', priceMinor: null, currency: null, inStock: null, sku: null }
  expect(local({ product }).entities).toEqual([{ type: 'product', name: 'Arc lamp' }])
  expect(local({}).entities).toEqual([])
})
