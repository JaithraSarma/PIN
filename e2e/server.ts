import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

const paragraph = '<p>Glass is an amorphous solid, and its atoms never form a crystal lattice.</p>'

function page(url: URL, price: number): string {
  const head = '<meta charset="utf-8"><title>How glass works</title>'
  const article = `<article>${paragraph.repeat(160)}</article>`
  const recipe = '<script type="application/ld+json">{"@type":"HowTo"}</script>'
  if (url.pathname === '/lamp') {
    const offers = { price, priceCurrency: 'EUR', availability: 'InStock' }
    const product = { '@type': 'Product', name: 'Arc lamp', sku: 'L1', offers }
    return `${head}<script type="application/ld+json">${JSON.stringify(product)}</script><h1>Arc lamp</h1>`
  }
  if (url.pathname === '/with-password') {
    return `${head}${recipe}<input type="password">${article}`
  }
  if (url.pathname === '/hidden-password') {
    return `${head}${recipe}<dialog><input type="password"></dialog>${article}`
  }
  return `${head}${recipe}${article}`
}

/** Every host ending in .example leads here, for tabs and for the background alike. */
export class TestSite {
  price = 120
  readonly #server: Server

  constructor() {
    this.#server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', `http://${request.headers.host}`)
      response.setHeader('content-type', 'text/html')
      response.end(page(url, this.price))
    })
  }

  async start(): Promise<number> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve))
    return (this.#server.address() as AddressInfo).port
  }

  stop(): void {
    this.#server.closeAllConnections()
    this.#server.close()
  }
}
