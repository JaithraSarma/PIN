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
  ogType: string | null
  schemaTypes: string[]
  hasPasswordField: boolean
  hasVideo: boolean
  linkDensity: number // 0..1
}

export const CAPTURE_THRESHOLD = 0.5
const BIAS = -2.7
const NOTABLE_PRICE_MINOR = 5_000
const WORDS_PER_SECOND = 4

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
    value: (s) => ratio(s.selections, 2),
    reason: () => 'Selected text on it',
  },
  { name: 'copied', weight: 1.5, value: (s) => ratio(s.copies, 1), reason: () => 'Copied from it' },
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
    value: (s) => (s.addedToCart ? ratio(s.priceMinor ?? 0, 10_000) : 0),
    reason: () => 'Added it to a cart',
  },

  // What kind of page it is
  {
    name: 'costlyProduct',
    weight: 2,
    value: (s) => (isProduct(s) ? ratio(s.priceMinor ?? 0, 10_000) : 0),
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
    value: (s) => hasType(s, /(Event|^JobPosting)$/),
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
    (isProduct(s) && (s.priceMinor ?? 0) >= NOTABLE_PRICE_MINOR) ||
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
    isFeed(s.url)
  )
}

// "/", "/index.html", "/en/", "/en-gb/"
function isHomePage(url: string): boolean {
  return /^\/([a-z]{2}([-_][a-z]{2})?\/?)?(index\.\w+)?$/i.test(new URL(url).pathname)
}

function isSearchResults(url: string): boolean {
  const { search, searchParams } = new URL(url)
  const path = segments(url)
  return (
    path[0] === 'search' ||
    ['q', 'query', 'search_query', '_nkw'].some((name) => searchParams.has(name)) ||
    (search !== '' && /^(search|results|find|s)(\.\w+)?$/.test(path.at(-1) ?? ''))
  )
}

function isFeed(url: string): boolean {
  const path = segments(url)
  return (
    path[0] === 'feed' ||
    (path.length === 1 &&
      /^(home|timeline|explore|trending|popular|foryou|following|latest|news|newest)$/.test(
        path[0] ?? '',
      )) ||
    /^r\/[^/]+(\/(hot|new|top|rising|best))?$/.test(path.join('/'))
  )
}

function isLegalSegment(segment: string): boolean {
  return /^(legal|terms|tos|eula|privacy|cookies?)$|^terms-(of|and)-|^(privacy|cookies?|refund|returns?)-(policy|notice|statement)/.test(
    segment,
  )
}

function segments(url: string): string[] {
  return new URL(url).pathname.toLowerCase().split('/').filter(Boolean)
}

function isProduct(s: Signals): boolean {
  return s.ogType === 'product' || s.schemaTypes.includes('Product')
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
  return full > 0 ? Math.min(1, Math.max(0, amount / full)) : 0
}

function duration(seconds: number): string {
  return seconds < 60 ? `${Math.round(seconds)} seconds` : `${Math.round(seconds / 60)} min`
}
