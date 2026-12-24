import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { extractPage } from './extract.ts'
import { MAX_TEXT_CHARS } from './types.ts'

const url = 'https://example.com/post'
const sentence = 'Glass is an amorphous solid, and its atoms never settle into a crystal lattice.'

function dom(body: string, head = ''): Document {
  return parseHTML(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`).document
}

const article = `<nav><a href="/">Home</a><a href="/about">About us</a></nav>
  <article><h1>How glass works</h1>${`<p>${sentence}</p>`.repeat(12)}</article>
  <footer>Copyright notice</footer>`

describe('extractPage', () => {
  it('returns the article without navigation, with metadata', () => {
    const page = extractPage(
      dom(
        article,
        `<title>How glass works</title>
         <meta name="description" content=" Why glass is  a solid. ">
         <meta property="og:site_name" content="Materials">`,
      ),
      url,
    )
    expect(page).toMatchObject({
      url,
      title: 'How glass works',
      description: 'Why glass is a solid.',
      siteName: 'Materials',
      selection: null,
      product: null,
      eventAt: null,
    })
    expect(page.text).toContain(sentence)
    expect(page.text).not.toContain('About us')
    expect(page.text).not.toContain('Copyright')
  })

  it('keeps words apart when blocks touch in the markup', () => {
    const page = extractPage(dom('<div>one</div><div>two<br>three</div><p>four</p>'), url)
    expect(page.text).toBe('one\ntwo\nthree\nfour')
    expect(page.wordCount).toBe(4)
  })

  it('falls back to body text without scripts or styles', () => {
    const page = extractPage(
      dom('<style>p{}</style><p>Short note</p><script>track()</script>', '<title>Note</title>'),
      url,
    )
    expect(page).toMatchObject({
      title: 'Note',
      text: 'Short note',
      description: '',
      siteName: null,
    })
  })

  it('does not change the page', () => {
    const doc = dom(article)
    const before = doc.documentElement.outerHTML
    extractPage(doc, url)
    expect(doc.documentElement.outerHTML).toBe(before)
  })

  it('caps the text but counts every word', () => {
    const page = extractPage(dom(`<article>${`<p>${sentence}</p>`.repeat(400)}</article>`), url)
    expect(page.text.length).toBe(MAX_TEXT_CHARS)
    expect(page.wordCount).toBe(400 * sentence.split(' ').length)
  })

  it('caps the title and description, which a page can make any length', () => {
    const long = 'word '.repeat(1_000)
    const head = `<title>${long}</title><meta name="description" content="${long}">`
    const page = extractPage(dom('', head), url)
    expect(page.title.length).toBeLessThanOrEqual(300)
    expect(page.description).toHaveLength(1_000)
  })

  it('uses the hostname when the page has no title', () => {
    expect(extractPage(dom(''), url)).toMatchObject({
      title: 'example.com',
      text: '',
      wordCount: 0,
    })
  })

  it('includes the selected text', () => {
    const doc = dom(article)
    doc.getSelection = () => ({ toString: () => ' its atoms ' }) as Selection
    expect(extractPage(doc, url).selection).toBe('its atoms')
    // Not cut here, or a text that is too long to keep would lose its end without a word.
    doc.getSelection = () => ({ toString: () => 'x'.repeat(30_000) }) as Selection
    expect(extractPage(doc, url).selection).toHaveLength(30_000)
  })
})
