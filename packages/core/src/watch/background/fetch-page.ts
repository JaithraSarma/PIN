import { parseHTML } from 'linkedom/worker'

export interface FetchedPage {
  url: string // after redirects
  html: string
}
export type FetchPage = (url: string) => Promise<FetchedPage>

const TIMEOUT_MS = 15_000
const MAX_BYTES = 5_000_000
// The largest of 36 shop pages had 6,000 tags.
const MAX_TAGS = 30_000
const MAX_MARKS = 100_000 // every < and &, since each can become a node of its own

async function readBody(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  // Leaving the loop cancels the download.
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > MAX_BYTES) throw new Error(`Page is larger than ${MAX_BYTES} bytes`)
    chunks.push(chunk)
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

function decode(body: Uint8Array<ArrayBuffer>, contentType: string): string {
  const start = new TextDecoder('latin1').decode(body.subarray(0, 1024))
  const label = `${contentType} ${start}`.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
  try {
    return new TextDecoder(label ?? 'utf-8').decode(body)
  } catch (error) {
    if (error instanceof RangeError) return new TextDecoder().decode(body) // unknown label
    throw error
  }
}

/** Reads a page as a stranger would: no cookies, no referrer, nothing from the cache. */
export const fetchPage: FetchPage = async (url) => {
  const { protocol } = new URL(url)
  if (protocol !== 'https:' && protocol !== 'http:')
    throw new Error(`Cannot check a ${protocol} page`)
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    headers: { accept: 'text/html' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const contentType = response.headers.get('content-type') ?? ''
  if (!response.ok || !/html/i.test(contentType)) {
    await response.body?.cancel()
    throw new Error(`Page answered ${response.status} ${contentType}`)
  }
  return { url: response.url || url, html: decode(await readBody(response), contentType) }
}

/** Service workers have no DOMParser. */
export function parsePage(html: string): Document {
  // The parser's time grows with the square of the nesting depth: a hostile megabyte took 49 seconds.
  let tags = 0
  let marks = 0
  for (const [mark] of html.matchAll(/<[a-z]?|&/gi)) {
    marks++
    if (mark.length === 2) tags++
    if (tags > MAX_TAGS || marks > MAX_MARKS) throw new Error('Page has too much markup to read')
  }
  return parseHTML(html).document
}
