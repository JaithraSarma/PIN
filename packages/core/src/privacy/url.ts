import { redact } from './redact.ts'

const TRACKING = new Set([
  '_ga',
  '_gl',
  '_hsenc',
  '_hsmi',
  '_openstat',
  'dclid',
  'epik',
  'fbclid',
  'gbraid',
  'gclid',
  'gclsrc',
  'hsctatracking',
  'igsh',
  'igshid',
  'li_fat_id',
  'mc_cid',
  'mc_eid',
  'mkt_tok',
  'msclkid',
  'oly_anon_id',
  'oly_enc_id',
  'srsltid',
  'ttclid',
  'twclid',
  'vero_id',
  'wbraid',
  'wickedid',
  'yclid',
])

const SECRET_NAME =
  /token|session|sess?id|passw|passcode|passphrase|pwd|secret|signature|credential|(?:api|access|private|auth|sign)-?key|auth(?!or(?!iz))|jwt|saml|csrf|xsrf|email|user-?id|phone/
const SECRET_WORDS = new Set([
  'assertion',
  'code',
  'hash',
  'hmac',
  'invite',
  'key',
  'mail',
  'mobile',
  'nonce',
  'otp',
  'pass',
  'pin',
  'pw',
  'sid',
  'sig',
  'state',
  'tel',
  'ticket',
  'uid',
  'user',
  'username',
])

/** Filters raw `name=value` parts, because re-encoding them could change which page the URL opens. */
function filterParams(search: string, keep: (name: string, value: string) => boolean): string {
  const kept = search
    .replace(/^\?/, '')
    .split('&')
    .filter((part) => {
      const [entry] = new URLSearchParams(part)
      return !entry || keep(...entry)
    })
    .join('&')
  // Without its own ?, the URL would take the first character of a query like ??a=1 for it.
  return kept && `?${kept}`
}

function isTracking(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith('utm_') || TRACKING.has(lower)
}

// Random strings switch between lower case, upper case and digits far more often than words do.
function looksRandom(value: string): boolean {
  if (!/^[\w+/=.~ -]+$/.test(value)) return false
  const kinds = value
    .replace(/[^a-z\d]/gi, '')
    .replace(/[a-z]/g, 'a')
    .replace(/[A-Z]/g, 'A')
    .replace(/\d/g, '0')
  const switches = kinds.match(/(.)(?!\1)(?=.)/g)?.length ?? 0
  return kinds.length >= 16 && switches / kinds.length >= 0.2
}

function isSecret(name: string, value: string): boolean {
  const kebab = name
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .replace(/[^a-z\d]+/gi, '-')
    .toLowerCase()
  return (
    SECRET_NAME.test(kebab) ||
    kebab.split('-').some((word) => SECRET_WORDS.has(word)) ||
    looksRandom(value) ||
    redact(value) !== value
  )
}

/**
 * The address a pin is stored under. Two different pages must never share one, so only parts known
 * to be irrelevant are dropped. It may still hold secrets: use `shareUrl` for anything public.
 * Throws a TypeError unless the URL is http(s).
 */
export function cleanUrl(raw: string): string {
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new TypeError(`Not a web page: ${url.protocol}`)
  }
  url.username = ''
  url.password = ''
  url.search = filterParams(url.search, (name) => !isTracking(name))
  // Single-page apps keep the route after #/ or #!, where it names a different page.
  if (!/^#[/!]/.test(url.hash)) url.hash = ''
  return url.href
}

export function shareUrl(raw: string): string {
  const url = new URL(cleanUrl(raw))
  url.hash = ''
  url.search = filterParams(url.search, (name, value) => !isSecret(name, value))
  // Java servers put the session in the path: /page;jsessionid=1A2B
  url.pathname = url.pathname.replace(/;([^=/;]*)=?([^/;]*)/g, (part, name, value) =>
    isSecret(name, value) ? '' : part,
  )
  return url.href
}
