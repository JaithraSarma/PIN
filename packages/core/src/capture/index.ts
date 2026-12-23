import { isPrivatePage } from '../privacy/index.ts'

export interface Signals {
  url: string // location.href
  activeSeconds: number
  scrollDepth: number // 0..1
  visits7d: number // includes this visit
  wordCount: number
  selections: number
  copies: number
  addedToCart: boolean
  setPriceAlert: boolean
  priceMinor: number | null
  currency: string | null // ISO 4217
  ogType: string | null
  schemaTypes: string[]
  hasPasswordField: boolean
  hasVideo: boolean
  linkDensity: number // 0..1
}

export const CAPTURE_THRESHOLD = 0.5
const BIAS = -2.7
const NOTABLE_DOLLARS = 50
const WORDS_PER_SECOND = 4

/**
 * Minor units in roughly one US dollar. Only the order of magnitude matters, so rates need no
 * updating. Codes that are not listed give no price signal.
 */
const MINOR_PER_DOLLAR: Record<string, number> = {
  USD: 100,
  EUR: 90,
  GBP: 80,
  CHF: 90,
  CAD: 140,
  AUD: 150,
  NZD: 170,
  SGD: 130,
  HKD: 780,
  CNY: 720,
  JPY: 150,
  KRW: 1_400,
  INR: 8_500,
  SEK: 1_000,
  NOK: 1_000,
  DKK: 700,
  PLN: 400,
  CZK: 2_300,
  HUF: 36_000,
  RON: 450,
  BRL: 550,
  MXN: 1_900,
  ZAR: 1_800,
  ILS: 370,
  AED: 370,
  KWD: 310,
}

interface Feature {
  name: string
  weight: number
  /** Always 0..1, so weights can be compared with each other. */
  value: (s: Signals) => number
  /** Shown to the user when the feature counted in favour of saving. */
  reason?: (s: Signals) => string
}

const FEATURES: Feature[] = [
  // Attention
  {
    name: 'readingTime',
    weight: 1.5,
    value: (s) => (isVideoPage(s) ? 0 : ratio(s.activeSeconds, 300)),
    reason: (s) => `Read for ${duration(s.activeSeconds)}`,
  },
  {
    // Skipping to the end and idling on the first screen both score low.
    name: 'readThrough',
    weight: 2,
    value: (s) => ratio(s.activeSeconds * WORDS_PER_SECOND, s.wordCount) * ratio(s.scrollDepth, 1),
    reason: (s) => `Scrolled through ${Math.round(ratio(s.scrollDepth, 1) * 100)}% of it`,
  },
  {
    name: 'watchedVideo',
    weight: 4.5,
    value: (s) => (isVideoPage(s) ? ratio(s.activeSeconds, 600) : 0),
    reason: (s) => `Watched for ${duration(s.activeSeconds)}`,
  },
  { name: 'quickExit', weight: -3, value: (s) => 1 - ratio(s.activeSeconds, 15) },
  {
    name: 'leftRunning',
    weight: -4,
    value: (s) => (s.activeSeconds > 300 && s.scrollDepth < 0.02 ? 1 : 0),
  },

  // Coming back: a few times is interest, every day is a habit that needs no reminder.
  {
    name: 'returned',
    weight: 2,
    value: (s) => ratio(s.visits7d - 1, 3),
    reason: (s) => `Opened ${s.visits7d} times this week`,
  },
  { name: 'habit', weight: -5, value: (s) => ratio(s.visits7d - 4, 3) },

  // Deliberate acts
  {
    name: 'selected',
    weight: 1.5,
    value: (s) => ratio(s.selections, 1),
    reason: () => 'Selected text on it',
  },
  { name: 'copied', weight: 2, value: (s) => ratio(s.copies, 1), reason: () => 'Copied from it' },
  {
    name: 'priceAlert',
    weight: 4,
    value: (s) => Number(s.setPriceAlert),
    reason: () => 'Set a price alert',
  },
  {
    // Groceries go in carts too, so a cart counts only as far as the price does.
    name: 'costlyInCart',
    weight: 1.5,
    value: (s) => (s.addedToCart ? ratio(dollars(s), 100) : 0),
    reason: () => 'Added it to a cart',
  },

  // What kind of page it is. The two strong ones count only as far as the visit shows engagement:
  // otherwise skimming thirty job ads or laptops would save thirty pages.
  {
    name: 'costlyProduct',
    weight: 3.5,
    value: (s) => (isProduct(s) ? ratio(dollars(s), 500) * engagement(s) : 0),
    reason: () => 'A product at a price worth remembering',
  },
  {
    name: 'article',
    weight: 0.5,
    value: (s) => Number(s.ogType === 'article'),
    reason: () => 'An article',
  },
  {
    name: 'reference',
    weight: 1,
    value: (s) => hasType(s, /^(HowTo|Recipe|QAPage|TechArticle)$/),
    reason: () => 'Instructions or an answer you may need again',
  },
  {
    name: 'eventOrJob',
    weight: 3.5,
    value: (s) => (isEventOrJob(s) ? engagement(s) : 0),
    reason: () => 'An event or a job posting',
  },
  { name: 'news', weight: -1, value: (s) => hasType(s, /^(NewsArticle|LiveBlogPosting)$/) },
  { name: 'legalText', weight: -4, value: (s) => Number(segments(s.url).some(isLegalSegment)) },
  { name: 'linkDensity', weight: -2, value: (s) => ratio(s.linkDensity, 1) },
  { name: 'thinPage', weight: -2, value: (s) => 1 - ratio(s.wordCount, 100) },
]

/** Worth scoring at all. Most pages stop here. */
export function isCandidate(s: Signals): boolean {
  if (isVetoed(s)) return false
  return (
    // A video page barely scrolls, so time alone has to do.
    (s.activeSeconds > 90 && (s.scrollDepth > 0.6 || isVideoPage(s))) ||
    s.visits7d >= 3 ||
    s.selections > 0 ||
    s.copies > 0 ||
    s.addedToCart ||
    s.setPriceAlert ||
    (isProduct(s) && dollars(s) >= NOTABLE_DOLLARS) ||
    // It has a date, so people want it back. The score still asks for engagement.
    isEventOrJob(s) ||
    s.wordCount > 1500
  )
}

export function scoreCapture(s: Signals): {
  score: number
  pin: boolean
  reasons: string[]
  features: number[]
} {
  const features = FEATURES.map((feature) => feature.value(s))
  const score = scoreFeatures(features)
  const reasons = FEATURES.map((feature, i) => ({
    text: feature.reason,
    points: feature.weight * (features[i] ?? 0),
  }))
    .filter(({ points }) => points >= 0.5)
    .sort((a, b) => b.points - a.points)
    .flatMap(({ text }) => (text ? [text(s)] : []))
    .slice(0, 3)
  return { score, pin: score >= CAPTURE_THRESHOLD && isCandidate(s), reasons, features }
}

/** The model alone, for scoring logged feature vectors. */
export function scoreFeatures(features: number[]): number {
  const points = FEATURES.reduce((sum, { weight }, i) => sum + weight * (features[i] ?? 0), BIAS)
  return 1 / (1 + Math.exp(-points))
}

function isVetoed(s: Signals): boolean {
  return (
    s.hasPasswordField ||
    isPrivatePage(s.url) ||
    isHomePage(s.url) ||
    isSearchResults(s.url) ||
    isFeed(s.url) ||
    isEditor(s.url)
  )
}

// "/", "/index.html", "/en-gb/"
function isHomePage(url: string): boolean {
  return /^(index\.\w+)?$/.test(route(url).join('/'))
}

function isSearchResults(url: string): boolean {
  const { search, searchParams } = new URL(url)
  const path = route(url)
  return (
    path[0] === 'search' ||
    path.slice(0, -1).includes('search') || // "/maps/search/cafe", but not "/guide/search"
    ['q', 'query', 'search_query', '_nkw'].some((name) => searchParams.has(name)) ||
    (search !== '' && /^(search|results|find|s)(\.\w+)?$/.test(path.at(-1) ?? ''))
  )
}

function isFeed(url: string): boolean {
  const path = route(url)
  return (
    path[0] === 'feed' ||
    (path.length === 1 &&
      /^(home|timeline|explore|trending|popular|foryou|following|latest|news|newest)$/.test(
        path[0] ?? '',
      )) ||
    /^r\/[^/]+(\/(hot|new|top|rising|best))?$/.test(path.join('/'))
  )
}

// Something the user is writing, such as a Google Doc or a wiki edit form.
function isEditor(url: string): boolean {
  return route(url).at(-1) === 'edit'
}

function isLegalSegment(segment: string): boolean {
  return /^(legal|terms|tos|eula|privacy|cookies?)$|^terms-(of|and)-|^(privacy|cookies?|refund|returns?)-(policy|notice|statement)/.test(
    segment,
  )
}

function segments(url: string): string[] {
  return new URL(url).pathname.toLowerCase().split('/').filter(Boolean)
}

/** Path segments without a leading locale such as "/en-gb/" or "/gb/en/". */
function route(url: string): string[] {
  const path = segments(url)
  const start = path.findIndex((segment, i) => i > 1 || !/^[a-z]{2}([-_][a-z]{2})?$/.test(segment))
  return start < 0 ? [] : path.slice(start)
}

function isProduct(s: Signals): boolean {
  return s.ogType === 'product' || s.schemaTypes.includes('Product')
}

/** 0 for a glance; 1 after a proper look, a third visit, or a selection or copy. */
function engagement(s: Signals): number {
  const look = ratio(s.activeSeconds, 90) * ratio(s.scrollDepth, 0.5)
  return ratio(look + ratio(s.visits7d - 1, 2) + s.selections + s.copies, 1)
}

// A price without a currency is read as dollars.
function dollars({ priceMinor, currency }: Signals): number {
  const rate = MINOR_PER_DOLLAR[currency?.toUpperCase() ?? 'USD']
  return priceMinor === null || rate === undefined ? 0 : priceMinor / rate
}

function isEventOrJob(s: Signals): boolean {
  return s.schemaTypes.some((type) => /(Event|^JobPosting)$/.test(type))
}

// An embedded clip does not make an article a video page.
function isVideoPage(s: Signals): boolean {
  return (
    s.hasVideo && (s.ogType?.startsWith('video') === true || s.schemaTypes.includes('VideoObject'))
  )
}

function hasType(s: Signals, pattern: RegExp): number {
  return Number(s.schemaTypes.some((type) => pattern.test(type)))
}

function ratio(amount: number, full: number): number {
  const share = amount / full
  return full > 0 && Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0
}

function duration(seconds: number): string {
  return seconds < 60 ? `${Math.round(seconds)} seconds` : `${Math.round(seconds / 60)} min`
}
