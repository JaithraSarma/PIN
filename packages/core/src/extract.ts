import { Readability } from '@mozilla/readability'
import { MAX_TEXT_CHARS, type PageExtract } from './types.ts'
import { extractEventAt, extractProduct } from './watch/product.ts'

const BLOCKS =
  'address,article,aside,blockquote,br,dd,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,td,th,tr,ul'

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// textContent joins neighbouring blocks into one word, and innerText needs a rendered page.
function blockText(root: Element): string {
  for (const block of root.querySelectorAll(BLOCKS)) {
    block.before('\n')
    block.after('\n')
  }
  return (root.textContent ?? '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

function meta(doc: Document, ...names: string[]): string {
  for (const name of names) {
    const content = doc
      .querySelector(`meta[name="${name}"], meta[property="${name}"]`)
      ?.getAttribute('content')
    if (content?.trim()) return collapse(content)
  }
  return ''
}

export function extractPage(doc: Document, url: string): PageExtract {
  // Readability rewrites the document it is given.
  const article = new Readability<Element>(doc.cloneNode(true) as Document, {
    serializer: (node) => node as Element,
  }).parse()
  let text = article?.content ? blockText(article.content) : ''
  if (!text && doc.body) {
    const body = doc.body.cloneNode(true) as HTMLElement
    for (const hidden of body.querySelectorAll('script,style,noscript,template')) hidden.remove()
    text = blockText(body)
  }
  const selection = doc.getSelection?.()?.toString().trim().slice(0, MAX_TEXT_CHARS)

  return {
    url,
    title: collapse(article?.title || doc.title).slice(0, 300) || new URL(url).hostname,
    description: meta(doc, 'description', 'og:description').slice(0, 1_000),
    siteName: meta(doc, 'og:site_name') || null,
    text: text.slice(0, MAX_TEXT_CHARS),
    wordCount: text.split(/\s+/).filter(Boolean).length,
    selection: selection || null,
    product: extractProduct(doc, url),
    eventAt: extractEventAt(doc),
  }
}
