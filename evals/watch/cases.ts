import type { WatchKind } from '@pin/core/types'

export interface WatchCase {
  id: string
  kind: Exclude<WatchKind, 'event'>
  before: string
  after: string
  changed: boolean
}

interface Offer {
  name?: string
  sku?: string
  price?: string | number
  currency?: string
  stock?: string
  extra?: Record<string, string>
}

/** Schema.org JSON-LD, the way most shops publish it. */
function jsonLd({
  name = 'Trail shoe',
  sku = 'TS-9',
  price,
  currency = 'EUR',
  stock = 'InStock',
  extra,
}: Offer) {
  const offers = {
    '@type': 'Offer',
    price,
    priceCurrency: currency,
    availability: `https://schema.org/${stock}`,
    ...extra,
  }
  const data = { '@context': 'https://schema.org', '@type': 'Product', name, sku, offers }
  return `<title>${name}</title><script type="application/ld+json">${JSON.stringify(data)}</script><h1>${name}</h1>`
}

/** Microdata with a visible local price, as older European shops have it. */
function microdata(price: string, stock = 'InStock') {
  return `<div itemscope itemtype="http://schema.org/Product"><h1 itemprop="name">Kettle 1.7 l</h1>
    <div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><meta itemprop="priceCurrency" content="EUR">
    <span itemprop="price">${price}</span><link itemprop="availability" href="http://schema.org/${stock}"></div></div>`
}

/** Hosted shop themes that only fill in the social tags. */
function metaTags(price: string, currency = 'GBP') {
  return `<meta property="og:type" content="product"><meta property="og:title" content="Board game">
    <meta property="product:price:amount" content="${price}"><meta property="product:price:currency" content="${currency}">
    <h1>Board game</h1>`
}

/** No markup at all, with related items further down. */
function visible(price: string, related = '£4.00') {
  return `<html lang="en-GB"><main><section><h1>Wool blanket</h1>${price}<button>Add to basket</button></section>
    <section class="more"><h2>Goes well with</h2><p class="price">${related}</p></section></main></html>`
}

function group(...prices: number[]) {
  const offers = prices.map((price) => ({ '@type': 'Offer', price, priceCurrency: 'USD' }))
  const data = { '@graph': [{ '@type': 'Product', name: 'Desk', sku: 'D1', offers }] }
  return `<script type="application/ld+json">${JSON.stringify(data)}</script><h1>Desk</h1>`
}

/** JSON-LD for the lamp, with a related bulb in microdata that keeps its price. */
function lampPage(withOffer: boolean) {
  const offers = withOffer ? { price: 120, priceCurrency: 'EUR' } : undefined
  const data = { '@type': 'Product', name: 'Arc lamp', sku: 'A1', offers }
  return `<script type="application/ld+json">${JSON.stringify(data)}</script><h1>Arc lamp</h1>
    <div itemscope itemtype="http://schema.org/Product"><b itemprop="name">Bulb</b><div itemprop="offers" itemscope>
    <meta itemprop="price" content="30"><meta itemprop="priceCurrency" content="EUR"></div></div>`
}

const soldOut = { price: 90, stock: 'OutOfStock' }
const blocked = '<title>Just a moment</title><h1>Checking your browser</h1>'

export const cases: WatchCase[] = [
  {
    id: 'plain-drop',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 72 }),
    changed: true,
  },
  {
    id: 'small-drop',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 117 }),
    changed: false,
  },
  {
    id: 'price-rise',
    kind: 'price',
    before: jsonLd({ price: 72 }),
    after: jsonLd({ price: 120 }),
    changed: false,
  },
  {
    id: 'format-only',
    kind: 'price',
    before: jsonLd({ price: '1299.00' }),
    after: jsonLd({ price: '1.299,00' }),
    changed: false,
  },
  {
    id: 'cents-read-as-units',
    kind: 'price',
    before: jsonLd({ price: 12900 }),
    after: jsonLd({ price: '129.00' }),
    changed: false,
  },
  {
    id: 'currency-switch',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 100, currency: 'GBP' }),
    changed: false,
  },
  {
    id: 'replaced-product',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ name: 'Trail sock', sku: 'SK-1', price: 12.5 }),
    changed: false,
  },
  {
    id: 'yen-drop',
    kind: 'price',
    before: jsonLd({ price: '12800', currency: 'JPY' }),
    after: jsonLd({ price: '9800', currency: 'JPY' }),
    changed: true,
  },
  {
    id: 'cheap-and-sold-out',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 60, stock: 'OutOfStock' }),
    changed: false,
  },
  {
    id: 'microdata-drop',
    kind: 'price',
    before: microdata('1.049,00 €'),
    after: microdata('899,00 €'),
    changed: true,
  },
  {
    id: 'becomes-from-price',
    kind: 'price',
    before: microdata('49,00 €'),
    after: microdata('ab 29,00 €'),
    changed: false,
  },
  {
    id: 'meta-drop',
    kind: 'price',
    before: metaTags('34.99'),
    after: metaTags('24.99'),
    changed: true,
  },
  {
    id: 'visible-sale',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">Was £80.00 Now £55.00</p>'),
    changed: true,
  },
  {
    id: 'related-item-cheaper',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">£80.00</p>', '£2.00'),
    changed: false,
  },
  {
    id: 'monthly-instalment',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">£26.67 per month</p>'),
    changed: false,
  },
  {
    id: 'cheaper-variant-added',
    kind: 'price',
    before: group(400),
    after: group(400, 250),
    changed: false,
  },
  {
    id: 'bot-check',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: blocked,
    changed: false,
  },
  {
    id: 'restocked',
    kind: 'availability',
    before: jsonLd(soldOut),
    after: jsonLd({ price: 90 }),
    changed: true,
  },
  {
    id: 'pre-order-only',
    kind: 'availability',
    before: jsonLd(soldOut),
    after: jsonLd({ price: 90, stock: 'PreOrder' }),
    changed: false,
  },
  {
    id: 'microdata-restocked',
    kind: 'availability',
    before: microdata('49,00 €', 'OutOfStock'),
    after: microdata('49,00 €'),
    changed: true,
  },
  {
    id: 'instalments-added',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">£80.00 or 3 payments of £26.67</p>'),
    changed: false,
  },
  {
    id: 'delivery-added',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">£80.00 + £5.00 delivery</p>'),
    changed: false,
  },
  {
    id: 'unit-price-added',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">£80.00 (£4.00/100g)</p>'),
    changed: false,
  },
  {
    id: 'member-price-added',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p class="price">£80.00 £60.00 with Prime</p>'),
    changed: false,
  },
  {
    id: 'deposit-only',
    kind: 'price',
    before: visible('<p class="price">£80.00</p>'),
    after: visible('<p>Deposit</p><p class="price">£20.00</p>'),
    changed: false,
  },
  {
    id: 'other-product-left',
    kind: 'price',
    before: lampPage(true),
    after: lampPage(false),
    changed: false,
  },
  {
    id: 'lease-price',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({
      price: 40,
      extra: { businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut' },
    }),
    changed: false,
  },
  {
    id: 'used-one-left',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 40, extra: { itemCondition: 'https://schema.org/UsedCondition' } }),
    changed: false,
  },
]
