import { describe, expect, it } from 'vitest'
import { cpuTime } from '../../testing/cpu-time.ts'
import { formatPrice, parseAmount } from './price.ts'

describe('parseAmount', () => {
  it.each([
    ['49.99', 'EUR', 4999],
    [49.9, 'EUR', 4990],
    ['49.9900', 'EUR', 4999],
    ['1234.00', 'JPY', 1234],
    ['12.34', 'JPY', null],
    ['1.250', 'KWD', 1250],
    ['1.234', 'EUR', null],
    ['1.234,56', 'EUR', 123456],
    ['1,234.56', 'USD', 123456],
    ['49,99', 'EUR', 4999],
    ['£49.99', 'GBP', 4999],
    ['1.234,56 €', 'EUR', 123456],
    ['1\u202f234,56\u00a0€', 'EUR', 123456],
    ["CHF 1'234.50", 'CHF', 123450],
    ['12,- €', 'EUR', 1200],
    ['₹1,23,456.50', 'INR', 12345650],
    ['1,23,45', 'INR', null],
    ['129,90 zł', 'PLN', 12990],
    ['¥1,234', 'JPY', 1234],
    ['£12.99', 'EUR', null],
    ['ab 12,99 €', 'EUR', null],
    ['12.99 per month', 'EUR', null],
    ['£80.00 £55.00', 'GBP', null],
    ['Model 1200', 'EUR', null],
    [0, 'EUR', null],
    ['-5', 'EUR', null],
    ['call us', 'EUR', null],
  ])('reads %s %s', (raw, currency, expected) => {
    expect(parseAmount(raw, currency)).toBe(expected)
  })

  it('stays fast on hostile text', () => {
    const time = cpuTime(() => {
      for (const text of ['1 111', '£1,111', ' ', '1']) parseAmount(text.repeat(100_000), 'GBP')
    })
    expect(time).toBeLessThan(200)
  })
})

it('writes prices with the digits the currency has', () => {
  expect(formatPrice({ priceMinor: 12000, currency: 'EUR' })).toBe('EUR 120.00')
  expect(formatPrice({ priceMinor: 1200, currency: 'JPY' })).toBe('JPY 1200')
})
