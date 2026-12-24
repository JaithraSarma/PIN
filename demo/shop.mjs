// A pretend shop for showing a price watch. Start it with: node demo/shop.mjs
import { createServer } from 'node:http'

const PORT = 4455
let price = 120

const page = () => {
  const offers = { '@type': 'Offer', price, priceCurrency: 'EUR', availability: 'InStock' }
  const product = { '@type': 'Product', name: 'Brass desk lamp', sku: 'lamp-1', offers }
  return `<!doctype html><meta charset="utf-8"><title>Brass desk lamp</title>
<script type="application/ld+json">${JSON.stringify(product)}</script>
<body style="font: 18px system-ui; max-width: 40rem; margin: 3rem auto">
<h1>Brass desk lamp</h1><p>EUR ${price}.00, in stock</p>
<p>A small lamp for reading at night, with a weighted base and a warm bulb.</p>
<form method="post"><button>${price === 120 ? 'Drop the price to EUR 72' : 'Put the price back to EUR 120'}</button></form>`
}

createServer((request, response) => {
  if (request.method === 'POST') {
    price = price === 120 ? 72 : 120
    response.writeHead(303, { location: '/' }).end()
    return
  }
  response.writeHead(200, { 'content-type': 'text/html' }).end(page())
}).listen(PORT, '127.0.0.1', () => console.log(`The shop is open at http://localhost:${PORT}`))
