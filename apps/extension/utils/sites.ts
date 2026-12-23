export const ALL_SITES = ['http://*/*', 'https://*/*']

/** The permission that lets the background read one page's site. Ports cannot be part of it. */
export function sitePattern(url: string): string {
  const { protocol, hostname } = new URL(url)
  return `${protocol}//${hostname}/*`
}

/**
 * "https://www.example.com/a", "*.example.com" and "example.com" all mean example.com. Null when it
 * is no site, or one that browsers refuse in a match pattern: other wildcards and IPv6.
 */
export function parseSite(input: string): string | null {
  const text = input.trim()
  const url = URL.parse(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  const site = url?.hostname.replace(/^(\*\.)?(www\.)?/, '').replace(/\.$/, '')
  return site && !/[*[]/.test(site) ? site : null
}

export function isBlocked(url: string, sites: string[]): boolean {
  const { hostname } = new URL(url)
  return sites.some((site) => hostname === site || hostname.endsWith(`.${site}`))
}
