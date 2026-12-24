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

  /** Where the character at `index` of `page` is. The search goes on from the node `from`. */
  function place(index: number, from: number) {
    let at = from
    while ((nodes[at + 1]?.start ?? Number.POSITIVE_INFINITY) <= index) at++
    const { data = '', start = 0 } = nodes[at] ?? {}
    let offset = -1
    for (let left = index - start; left >= 0; left--) {
      do offset++
      while (/\s/.test(data.charAt(offset)))
    }
    return { at, offset }
  }

  function find(text: string): Range | null {
    const solid = text.replace(/\s+/g, '')
    if (!solid) return null
    let from = 0
    for (let index = page.indexOf(solid); index >= 0; index = page.indexOf(solid, index + 1)) {
      const first = place(index, from)
      const last = place(index + solid.length - 1, first.at)
      from = first.at

      let rest = text.replace(/\s+/g, ' ')
      let fits = true
      for (let at = first.at; at <= last.at && fits; at++) {
        const end = at === last.at ? last.offset + 1 : undefined
        const part = nodes[at]?.data.slice(at === first.at ? first.offset : 0, end) ?? ''
        const words = part.replace(/\s+/g, ' ').trim()
        rest = rest.trimStart()
        fits = rest.startsWith(words)
        rest = rest.slice(words.length)
      }
      const [startNode, endNode] = [nodes[first.at]?.node, nodes[last.at]?.node]
      if (!fits || !startNode || !endNode) continue
      const range = document.createRange()
      range.setStart(startNode, first.offset)
      range.setEnd(endNode, last.offset + 1)
      return range
    }
    return null
  }

  const ranges = texts.map(find).filter((range) => range !== null)
  if (ranges.length === 0) return false
  CSS.highlights.set(name, new Highlight(...ranges))
  return true
}
