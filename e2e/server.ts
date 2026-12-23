import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { createStandIn } from '../supabase/tests/stand-in.ts'
import { CLOUD, CODE } from './addresses.ts'

const paragraph = '<p>Glass is an amorphous solid, and its atoms never form a crystal lattice.</p>'

/** What a page can do by itself to look as if someone copied from it and bought something. */
const pretendReader = `<button>Add to cart</button><script>
  setInterval(() => {
    getSelection().selectAllChildren(document.querySelectorAll('p')[Math.floor(Math.random() * 160)])
    for (const name of ['pointerup', 'copy']) document.dispatchEvent(new Event(name))
    document.querySelector('button').click()
  }, 1000)
</script>`

function product(name: string, price: number | undefined): string {
  const offers = { price, priceCurrency: 'EUR', availability: 'InStock' }
  const data = { '@type': 'Product', name, sku: name, offers }
  return `<title>${name}</title><script type="application/ld+json">${JSON.stringify(data)}</script><h1>${name}</h1>`
}

function page(url: URL): string {
  const head = '<meta charset="utf-8"><title>How glass works</title>'
  const article = `<article>${paragraph.repeat(160)}</article>`
  const recipe = '<script type="application/ld+json">{"@type":"HowTo"}</script>'
  if (url.pathname === '/with-password') {
    return `${head}${recipe}<input type="password">${article}`
  }
  if (url.pathname === '/hidden-password') {
    return `${head}${recipe}<dialog><input type="password"></dialog>${article}`
  }
  if (url.pathname === '/scripted') return `${head}${recipe}${article}${pretendReader}`
  return `${head}${recipe}${article}`
}

/** Every host ending in .example leads here, for tabs and for the background alike. */
export class TestSite {
  /** Pages of shop.example, by path. */
  readonly prices: Record<string, number> = { '/lamp': 120, '/chair': 80 }
  /** Requests for pages of shop.example, by path. */
  readonly visits: Record<string, number> = {}
  /** Everything that was sent to the cloud. */
  readonly sentToCloud: string[] = []
  readonly #server: Server
  #cloud: ReturnType<typeof createStandIn> | null = null

  constructor() {
    this.#server = createServer(async (request, response) => {
      const url = new URL(request.url ?? '/', `http://${request.headers.host}`)
      if (url.origin === CLOUD) {
        const { method = 'GET', headers } = request
        const body = await text(request)
        this.sentToCloud.push(`${url.href} ${JSON.stringify(headers)} ${body}`)
        const { authorization } = headers
        const answer = await (await this.cloud).answer({ url, method, authorization, body })
        response.writeHead(answer.status, { 'content-type': 'application/json' })
        response.end(await answer.text())
        return
      }
      response.setHeader('content-type', 'text/html')
      const price = url.host === 'shop.example' ? this.prices[url.pathname] : undefined
      if (price === undefined) return response.end(page(url))
      this.visits[url.pathname] = (this.visits[url.pathname] ?? 0) + 1
      response.end(product(url.pathname.slice(1), price))
    })
  }

  /** Starts when it is first needed, because it takes seconds. */
  get cloud(): ReturnType<typeof createStandIn> {
    this.#cloud ??= createStandIn(CODE)
    return this.#cloud
  }

  get port(): number {
    return (this.#server.address() as AddressInfo).port
  }

  start(): Promise<void> {
    return new Promise((resolve) => this.#server.listen(0, '127.0.0.1', resolve))
  }

  stop(): void {
    this.#server.closeAllConnections()
    this.#server.close()
  }
}
