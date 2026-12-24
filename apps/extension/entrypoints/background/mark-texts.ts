/**
 * Marks the first match of each text with the CSS Custom Highlight API, which leaves the document
 * as it is. Runs inside the page, so it may use nothing from outside its own body.
 *
 * Texts are compared without any spaces first, because a selection has line breaks between blocks
 * where the document may have none. Spaces have to agree only within one text node.
 */
export function markTexts(address: string, name: string, texts: string[]): boolean {
  // The tab may have moved on since the texts were looked up.
  if (location.href.replace(/#$/, '') !== address) return false
  CSS.highlights.delete(name)
  if (texts.length === 0) return false

  const nodes: { data: string; node: Node; start: number }[] = []
  let page = ''
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = node.nodeValue ?? ''
    const solid = data.replace(/\s+/g, '')
    if (!solid || !node.parentElement?.checkVisibility()) continue
    nodes.push({ data, node, start: page.length })
    page += solid
  }

  // A selection has the capitals that `text-transform` shows. Every character keeps its length, so
  // that places in the text stay the same.
  const fold = (text: string) =>
    text.replace(/[^ -~]|[A-Z]/g, (character) => {
      const upper = character.toUpperCase()
      const lower = (upper.length === 1 ? upper : character).toLowerCase()
      return lower.length === 1 ? lower : character
    })
  let foldedPage: string | null = null

  /** The next character that is not a space, and how many spaces were passed inside its node. */
  function next(at: number, offset: number) {
    let spaces = 0
    for (let data = nodes[at]?.data; data !== undefined; data = nodes[at]?.data) {
      for (offset++; offset < data.length; offset++) {
        if (!/\s/.test(data.charAt(offset))) return { at, offset, spaces }
        spaces++
      }
      at++
      offset = -1
      spaces = 0
    }
    throw new RangeError('There is no more text')
  }

  // A page may be made of near matches. This is enough for half a million of them.
  let effort = 3_000_000

  function find(text: string, inPage: string): Range | null {
    const words = text.trim().split(/\s+/)
    const solid = words.join('')
    if (!solid) return null
    const wordStarts = new Set<number>()
    let length = 0
    for (const word of words) {
      wordStarts.add(length)
      length += word.length
    }

    let first = { ...next(0, -1), index: 0 }
    for (let index = inPage.indexOf(solid); index >= 0; index = inPage.indexOf(solid, index + 1)) {
      // Goes on from the match before, never from the start of the node again.
      let at = first.at
      while ((nodes[at + 1]?.start ?? Number.POSITIVE_INFINITY) <= index) at++
      if (at > first.at) first = { ...next(at, -1), index: nodes[at]?.start ?? 0 }
      while (first.index < index) {
        first = { ...next(first.at, first.offset), index: first.index + 1 }
      }

      effort -= solid.length
      let last = { at: first.at, offset: first.offset }
      let fits = true
      for (let i = 1; i < solid.length && fits; i++) {
        const character = next(last.at, last.offset)
        effort -= character.spaces
        fits = character.at > last.at || character.spaces > 0 === wordStarts.has(i)
        last = character
      }
      if (effort < 0) return null
      const [startNode, endNode] = [nodes[first.at]?.node, nodes[last.at]?.node]
      if (!fits || !startNode || !endNode) continue
      const range = document.createRange()
      range.setStart(startNode, first.offset)
      range.setEnd(endNode, last.offset + 1)
      return range
    }
    return null
  }

  function findInAnyCase(text: string): Range | null {
    const exact = find(text, page)
    if (exact) return exact
    foldedPage ??= fold(page)
    return find(fold(text), foldedPage)
  }

  if (!page) return false
  const ranges = texts.map(findInAnyCase).filter((range) => range !== null)
  if (ranges.length === 0) return false
  CSS.highlights.set(name, new Highlight(...ranges))
  return true
}
