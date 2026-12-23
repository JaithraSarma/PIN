import { describe, expect, it } from 'vitest'
import { formatPrice, parseAmount, parsePrice } from './price.ts'

describe('parsePrice', () => {
  it.each([
    ['1.234,56 €', 123456, 'EUR'],
    ['€1,234.56', 123456, 'EUR'],
    ['1 234,56 €', 123456, 'EUR'],
    ['1\u202f234,56\u00a0€', 123456, 'EUR'],
    ["CHF 1'234.50", 123450, 'CHF'],
    ['1.234 €', 123400, 'EUR'],
    ['£55', 5500, 'GBP'],
    ['12,- €', 1200, 'EUR'],
    ['₹1,23,456', 12345600, 'INR'],
    ['₹1,23,456.50', 12345650, 'INR'],
    ['₹1,23,45', null, null],
    ['¥1,234', null, null],
    ['1,234円', 1234, 'JPY'],
    ['₩12,000', 12000, 'KRW'],
    ['12.99 USD', 1299, 'USD'],
    ['US$12.99', 1299, 'USD'],
    ['129,90 zł', 12990, 'PLN'],
    ['£55 Price £ 55', 5500, 'GBP'],
  ])('reads %s', (text, priceMinor, currency) => {
    expect(parsePrice(text)).toEqual(priceMinor === null ? null : { priceMinor, currency })
  })

  it.each([
    ['Was £120.00 Now £80.00', 8000],
    ['£80.00 RRP £120.00', 8000],
    ['£80.00 (-33%) Was: £120.00', 8000],
    ['Regular price £120.00 Sale price £80.00', 8000],
    ['Now only £80.00 incl. VAT', 8000],
    ['£80.00 (save £40.00)', 8000],
    ['£80.00 £40.00 off', 8000],
  ])('takes the sale price from %s', (text, priceMinor) => {
    expect(parsePrice(text)).toEqual({ priceMinor, currency: 'GBP' })
  })

  it.each([
    'From £99.70',
    '£120.00 £80.00',
    '£49.90 or 3 payments of £16.63',
    '£20.00 + £5.00 delivery',
    '£20.00 (£4.00/100g)',
    '£20.00 £4.00 per kg',
    '£20.00 £15.00 with Prime',
    '£5.00 deposit',
    'Deposit £5.00',
    '3 x £16.63',
    '2 for £30.00',
    '£16.63 a month',
    '£16.63 /mo',
    '16,63 € mtl.',
    '16,63 € pro Monat',
    '4,99 € zzgl. Versand',
    '£4.99 shipping',
    '£40.00 with trade-in',
    '£40.00 with coupon',
    '£40.00 member price',
    '£4.00 each',
    '£40.00 + VAT',
    '£40.00 refurbished',
    'Was £120.00',
    'Save £40.00',
    'ab 12,99 €',
    'à partir de 10 €',
    '£10 - £20',
    '£10 to £20',
    '£9.99/month',
    '£9.99 per month',
    '£50.00 ex VAT £60.00 inc VAT',
    '£10 £20 £30',
    '£10 €12',
    '£0.00',
    '12.99',
    'Model 1200',
    'TOP 10',
    '',
  ])('gives up on "%s"', (text) => {
    expect(parsePrice(text)).toBeNull()
  })

  it('reads a shared sign only when the currency is known', () => {
    expect(parsePrice('$12.99')).toBeNull()
    expect(parsePrice('$12.99', 'CAD')).toEqual({ priceMinor: 1299, currency: 'CAD' })
    expect(parsePrice('£12.99', 'EUR')).toBeNull()
  })

  it('stays fast on hostile text', () => {
    const start = performance.now()
    parsePrice('1 111'.repeat(100_000))
    parsePrice('£1,111'.repeat(100_000))
    expect(performance.now() - start).toBeLessThan(200)
  })
})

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
    [0, 'EUR', null],
    ['-5', 'EUR', null],
    ['call us', 'EUR', null],
  ])('reads %s %s', (raw, currency, expected) => {
    expect(parseAmount(raw, currency)).toBe(expected)
  })
})

it('writes prices with the digits the currency has', () => {
  expect(formatPrice({ priceMinor: 12000, currency: 'EUR' })).toBe('EUR 120.00')
  expect(formatPrice({ priceMinor: 1200, currency: 'JPY' })).toBe('JPY 1200')
})
