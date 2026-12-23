const PEM = /-----BEGIN [A-Z\d ]{1,40}-----[\s\S]*?(?:-----END [A-Z\d ]{1,40}-----|$)/g

const URL_WITH_SCHEME = /([a-z][a-z\d+.-]{0,20}:\/\/)([^\s<>"`]+)/gi
const URL_WITHOUT_SCHEME =
  /(?<![\w.@/-])((?:[a-z\d-]{1,63}\.){1,8}[a-z]{2,24}(?::\d{1,5})?)(\/[^\s<>"`?#]*)?[?#][^\s<>"`]+/gi

const TOKENS = [
  /\beyJ[\w-]{5,}\.[\w-]+(?:\.[\w-]*)*/g, // JWT
  /\b(?:sk|pk|rk|gsk|hf|npm|whsec|sbp|sb_secret|dop_v1|shp(?:at|ca|pa|ss)|gh[opusr]|github_pat)_\w{16,}/g,
  /\b(?:sk|glpat|pypi|key|xox[a-z]|xapp)-[\w-]{16,}/g,
  /\b(?:AKIA|ASIA)[A-Z\d]{16}\b/g, // AWS
  /\bAIza[\w-]{30,}/g, // Google
  /\bya29\.[\w-]{20,}/g, // Google OAuth
  /\bSG\.[\w-]{16,}\.[\w-]{16,}/g, // SendGrid
  /\b(?:AC|SK)[a-f\d]{32}\b/g, // Twilio
  /\b\d{8,10}:[\w-]{35}\b/g, // Telegram
  /(?<=hooks\.slack\.com\/services\/)[\w/]+/g,
  /(?<=\bBearer\s{1,4})[\w.+/=~-]{16,}/gi,
]

// The value is a quoted string or one word. A phrase runs to the end of its line.
const PAIR =
  /\b([\w-]{0,40}(?:password|passwd|passcode|pwd|secret|token|credentials?|authorization|jwt|otp|(?:api|access|private|secret|encryption)[_ -]?key|session(?:[_ -]?id|(?=["']?\s?=))|sessid|(?:security|verification|access|one[_ -]time|login|confirmation|reset|backup|recovery)[_ -]code)s?\d{0,3}(?:[_-][\w-]{0,20})?["']?)(\s{0,4}[:=]\s{0,4}|\s{1,4}is:?\s{1,4}(?=\S{0,40}\d))((?:(?:Bearer|Basic|Token)\s{1,4})?(?:"[^"\n]*"|'[^'\n]*'|[^\s"'][^\s,;]*))/gi
const PHRASE =
  /\b((?:pass|seed|recovery|secret|mnemonic)[_ -]?phrase["']?\s{0,4}[:=]\s{0,4})[^\n]+/gi

// The top-level domain has to be letters: react@19.3.1 is a package version.
const EMAIL =
  /[\p{L}\p{N}._%+'-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}(?:xn--[a-z\d-]{2,59}|\p{L}{2,24})/giu

const IBAN = /\b[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z\d]{4}){2,7}(?:[ \u00a0]?[A-Z\d]{1,3})?\b/g

// Real issuer prefixes only, which leaves out ISBNs (97x) and rows of years (19xx, 20xx).
const CARDS = [
  '\\d{11,17}',
  '\\d\\d(?:[ .\\u00a0-]\\d{4}){3}[ .\\u00a0-]\\d{3}',
  '\\d\\d(?:[ .\\u00a0-]\\d{4}){3}',
  '\\d\\d[ .\\u00a0-]\\d{6}[ .\\u00a0-]\\d{4,5}',
].map(
  (rest) => new RegExp(`(?<!\\d|\\d[.,])(?:2[2-7]|3[04-9]|4\\d|5[0-8]|6\\d)${rest}(?!\\d)`, 'g'),
)

const PHONES = [
  // International. The first lookahead leaves out "+12.5 2024-2025".
  /(?<![\w+])(?:\+|00(?=[1-9]))(?!\d+[.,]\d{1,2}(?![.\d]))\d{1,3}(?:[ .\u00a0/-]?\(?\d{1,5}\)?){2,6}(?!\d)/g,
  // North America: 3-3-4
  /(?<![\w.,$€£¥₹-])(?:1[ .\u00a0-])?(?:\([2-9]\d{2}\)[ .\u00a0-]?|[2-9]\d{2}[ .\u00a0-])\d{3}[ .\u00a0-]\d{4}(?![.-]?\d)/g,
  // National numbers with a leading zero
  /(?<![\w.,$€£¥₹-])0\d(?:[ .\u00a0-]\d{2}){4}(?![.-]?\d)/g,
  /(?<![\w.,$€£¥₹-])(?:\(0\d{1,4}\) ?|0\d{2,4}[ \u00a0/-]|0\d[ \u00a0])\d{3,4}[ \u00a0-]?\d{3,4}(?![.-]?\d)/g,
  // India: 5-5
  /(?<![\w.,$€£¥₹-])[6-9]\d{4}[ \u00a0-]\d{5}(?![.-]?\d)/g,
]
// Without separators a phone number looks like any other id, so it needs a label.
const LABELLED_PHONE =
  /\b((?:(?:tele)?phone|tel|mobile|cell|fax|whatsapp|call|sms|text)(?:(?: number| no| us(?: at| on)?)?[.:]{1,2}| number| us(?: at| on)|(?= \d{9,12}\b))\s{0,4})\(?\d[\d ().\u00a0-]{5,18}\d(?!\d)/gi

function digits(text: string): string {
  return text.replace(/\D/g, '')
}

function passesLuhn(candidate: string): boolean {
  let sum = 0
  for (const [index, digit] of [...digits(candidate)].reverse().entries()) {
    const value = Number(digit) * (index % 2 ? 2 : 1)
    sum += value > 9 ? value - 9 : value
  }
  return sum % 10 === 0
}

function passesMod97(iban: string): boolean {
  let remainder = 0
  for (const character of iban.slice(4) + iban.slice(0, 4)) {
    const value = Number.parseInt(character, 36)
    remainder = (remainder * (value > 9 ? 100 : 10) + value) % 97
  }
  return remainder === 1
}

/** Length of the IBAN at the start of the text, which may run into the next capitalised word. */
function ibanLength(candidate: string): number {
  const groups = candidate.split(/[ \u00a0]/)
  for (; groups.length; groups.pop()) {
    const iban = groups.join('')
    if (iban.length >= 15 && passesMod97(iban)) return groups.join(' ').length
  }
  return 0
}

/** Like replace, but a rejected match is retried from its next character, not skipped over. */
function replaceMeasured(
  text: string,
  pattern: RegExp,
  measure: (match: string) => number,
  label: string,
): string {
  let result = ''
  let copied = 0
  pattern.lastIndex = 0
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const length = measure(match[0])
    if (length) {
      result += text.slice(copied, match.index) + label
      copied = match.index + length
    }
    pattern.lastIndex = length ? copied : match.index + 1
  }
  return result + text.slice(copied)
}

/** Removes personal data and secrets. Everything sent to a model provider goes through here. */
export function redact(text: string): string {
  let safe = text
    .replace(PEM, '[secret]')
    .replace(
      URL_WITH_SCHEME,
      (_, scheme: string, rest: string) =>
        scheme + rest.replace(/[?#].*/, '').replace(/^[^/]*@/, ''),
    )
    .replace(URL_WITHOUT_SCHEME, (_, host: string, path = '') => host + path)
  for (const token of TOKENS) safe = safe.replace(token, '[secret]')
  safe = safe.replace(PHRASE, '$1[secret]').replace(PAIR, '$1$2[secret]').replace(EMAIL, '[email]')
  safe = replaceMeasured(safe, IBAN, ibanLength, '[iban]')
  for (const card of CARDS) {
    safe = replaceMeasured(safe, card, (match) => (passesLuhn(match) ? match.length : 0), '[card]')
  }
  for (const phone of PHONES) {
    safe = safe.replace(phone, (match) => {
      const count = digits(match).length
      return count >= 8 && count <= 15 ? '[phone]' : match
    })
  }
  return safe.replace(LABELLED_PHONE, '$1[phone]')
}
