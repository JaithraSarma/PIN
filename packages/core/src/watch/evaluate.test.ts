import { describe, expect, it } from 'vitest'
import type { Product, Watch } from '../types.ts'
import { DAY, evaluateWatch, suggestWatch } from './evaluate.ts'

const now = Date.UTC(2027, 0, 10)
const lamp: Product = {
  name: 'Arc lamp, brushed steel floor stand',
  priceMinor: 12000,
  currency: 'EUR',
  inStock: true,
  sku: 'L1',
}
const price: Watch = {
  id: 'w1',
  kind: 'price',
  deviceId: 'd1',
  armedAt: now - DAY,
  baseline: lamp,
  dropPercent: 5,
  eventAt: null,
  state: 'armed',
  firedAt: null,
  change: null,
}
const stock: Watch = { ...price, kind: 'availability', baseline: { ...lamp, inStock: false } }

describe('evaluateWatch', () => {
  it('fires once on a price drop', () => {
    const verdict = evaluateWatch(price, { ...lamp, priceMinor: 7200 }, now)
    const fired = { ...price, state: 'fired', firedAt: now, change: 'EUR 120.00 to EUR 72.00' }
    expect(verdict).toEqual({ changed: true, change: 'EUR 120.00 to EUR 72.00', watch: fired })
    expect(evaluateWatch(verdict.watch, { ...lamp, priceMinor: 6000 }, now).changed).toBe(false)
  })

  it.each<[string, Partial<Product>, boolean]>([
    ['exactly the wanted drop', { priceMinor: 11400 }, true],
    ['a smaller drop', { priceMinor: 11401 }, false],
    ['a higher price', { priceMinor: 13000 }, false],
    ['a drop of 90%', { priceMinor: 1200 }, true],
    ['a drop too good to be true', { priceMinor: 1199 }, false],
    ['no price', { priceMinor: null }, false],
    ['another currency', { priceMinor: 7200, currency: 'USD' }, false],
    ['another SKU', { priceMinor: 7200, sku: 'L2' }, false],
    ['something that is sold out', { priceMinor: 7200, inStock: false }, false],
    [
      'a slightly reworded name without a SKU',
      { priceMinor: 7200, sku: null, name: 'Arc lamp brushed steel floor stand – 40% off' },
      true,
    ],
    ['another name without a SKU', { priceMinor: 7200, sku: null, name: 'Desk lamp' }, false],
    ['another model number', { priceMinor: 7200, sku: null, name: `${lamp.name} 2` }, false],
  ])('price: %s', (_, observed, changed) => {
    expect(evaluateWatch(price, { ...lamp, ...observed }, now).changed).toBe(changed)
  })

  it('stays fast on hostile names', () => {
    const start = performance.now()
    const numbers = Array.from({ length: 50_000 }, (_, index) => index).join(' ')
    for (const name of ['1'.repeat(100_000), numbers]) {
      const hostile = { ...lamp, sku: null, name }
      evaluateWatch({ ...price, baseline: hostile }, hostile, now)
    }
    expect(performance.now() - start).toBeLessThan(500)
  })

  it('never fires on a zero drop', () => {
    expect(evaluateWatch({ ...price, dropPercent: 0 }, lamp, now).changed).toBe(false)
  })

  it('availability: fires when sold out turns into in stock', () => {
    expect(evaluateWatch(stock, lamp, now)).toMatchObject({
      changed: true,
      change: 'Back in stock',
    })
    expect(evaluateWatch(stock, { ...lamp, inStock: null }, now).changed).toBe(false)
    expect(evaluateWatch(stock, { ...lamp, sku: 'L2' }, now).changed).toBe(false)
    expect(evaluateWatch(stock, null, now).changed).toBe(false)
  })

  it.each([
    [DAY + 1, false],
    [DAY, true],
    [1, true],
    [0, false],
    [-1, false],
  ])('event: %i ms ahead gives %s', (ahead, changed) => {
    const watch: Watch = { ...price, kind: 'event', baseline: null, eventAt: now + ahead }
    expect(evaluateWatch(watch, null, now).changed).toBe(changed)
  })
})

it('suggests one watch that can be armed', () => {
  const suggest = (product: Product | null, eventAt: number | null = null) =>
    suggestWatch({ product, eventAt }, now)
  expect(suggest(lamp, now + 2 * DAY)).toBe('event')
  expect(suggest(lamp, now + DAY)).toBe('price')
  expect(suggest({ ...lamp, inStock: null })).toBe('price')
  expect(suggest({ ...lamp, inStock: false })).toBe('availability')
  expect(suggest({ ...lamp, priceMinor: null })).toBeNull()
  expect(suggest(null)).toBeNull()
})
