export const ALL_SITES = ['http://*/*', 'https://*/*']

/** The permission that lets the background read one page's site. Ports cannot be part of it. */
export function sitePattern(url: string): string {
  const { protocol, hostname } = new URL(url)
  return `${protocol}//${hostname}/*`
}

/** "https://www.example.com/a" and "example.com" both mean example.com. Null when it is no site. */
export function parseSite(input: string): string | null {
  const text = input.trim()
  const url = URL.parse(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  return url?.hostname.replace(/^www\./, '').replace(/\.$/, '') || null
}

export function isBlocked(url: string, sites: string[]): boolean {
  const { hostname } = new URL(url)
  return sites.some((site) => hostname === site || hostname.endsWith(`.${site}`))
}
