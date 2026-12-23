const MAX_TEXT_CHARS = 1000
const MAX_STEPS = 1000
const MAX_DEPTH = 100

/** The text of an element, or null when there is more of it than a name or a price would need. */
export function boundedText(root: Element): string | null {
  let text = ''
  let steps = 0
  let node: Node | null = root.firstChild
  while (node) {
    if (++steps > MAX_STEPS || text.length > MAX_TEXT_CHARS) return null
    if (node.nodeType === 3) text += node.nodeValue ?? ''
    let next: Node | null = node.firstChild
    while (!next && node && node !== root) {
      next = node.nextSibling
      if (!next) node = node.parentNode
    }
    node = next
  }
  return text.length > MAX_TEXT_CHARS ? null : text
}

/** The nearest ancestor among the given ones. Gives up on markup nested deeper than any real page. */
export function ownerWithin(
  element: Element,
  owners: ReadonlyMap<Element, unknown>,
): Element | null {
  let parent = element.parentElement
  for (let depth = 0; parent && depth < MAX_DEPTH; depth++) {
    if (owners.has(parent)) return parent
    parent = parent.parentElement
  }
  return null
}
