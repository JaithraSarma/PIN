import type { Signals } from '@pin/core/capture'

type Facts = Pick<Signals, 'ogType' | 'schemaTypes' | 'hasVideo' | 'linkDensity'>

const CART = /\badd(ed)? to (your |my )?(cart|basket|bag|trolley)\b/i
const PRICE_ALERT = /\b(price (alert|drop|watch)|(track|watch|follow) (this |the )?price)/i

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value]
}

/** Only what the page itself is. A video or a product inside an article does not count. */
function schemaTypes(doc: Document): string[] {
  const types: unknown[] = []
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown
    try {
      data = JSON.parse(script.textContent ?? '')
    } catch {
      continue // A broken block says nothing. The page may have others.
    }
    const tops = list(data).filter(isObject)
    const nodes = tops.flatMap((top) => [top, ...list(top['@graph']), ...list(top.mainEntity)])
    for (const node of nodes) if (isObject(node)) types.push(...list(node['@type']))
  }
  for (const scope of doc.querySelectorAll('[itemscope][itemtype]')) {
    if (scope.parentElement?.closest('[itemscope]')) continue
    types.push(...(scope.getAttribute('itemtype') ?? '').split(/\s+/))
  }
  const names = types.flatMap((type) =>
    typeof type === 'string' ? [type.split('/').at(-1) ?? ''] : [],
  )
  return [...new Set(names.filter(Boolean))]
}

function textLength(element: Element): number {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim().length
}

export function pageFacts(doc: Document): Facts {
  const links = [...doc.querySelectorAll('a[href]')].reduce((sum, a) => sum + textLength(a), 0)
  // biome-ignore lint/performance/useDomNodeTextContent: textContent would count scripts as text.
  const all = (doc.body?.innerText ?? '').replace(/\s+/g, ' ').trim().length
  return {
    ogType: doc.querySelector('meta[property="og:type"]')?.getAttribute('content') || null,
    schemaTypes: schemaTypes(doc),
    hasVideo: doc.querySelector('video, iframe[src*="youtube"], iframe[src*="vimeo"]') !== null,
    linkDensity: all > 0 ? Math.min(1, links / all) : 0,
  }
}

/** A login dialog that is in the page but closed does not make an article private. */
export function showsPasswordField(doc: Document): boolean {
  return [...doc.querySelectorAll('input[type="password"]')].some((field) => {
    const box = field.getBoundingClientRect()
    return (
      field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      box.width > 1 &&
      box.height > 1 &&
      box.right > 0
    )
  })
}

export function clickMeaning(target: EventTarget | null): 'cart' | 'price-alert' | null {
  if (!(target instanceof Element)) return null
  const button = target.closest('button, a, [role="button"], input[type="submit"]')
  const label = [
    button?.textContent,
    button?.getAttribute('aria-label'),
    button?.getAttribute('value'),
  ]
    .join(' ')
    .trim()
  if (label.length > 200) return null // A whole card that is one link.
  if (CART.test(label)) return 'cart'
  return PRICE_ALERT.test(label) ? 'price-alert' : null
}
