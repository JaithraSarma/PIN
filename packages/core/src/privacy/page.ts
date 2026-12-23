const PRIVATE_SUFFIXES = new Set([
  'bank',
  'corp',
  'home',
  'internal',
  'intranet',
  'lan',
  'local',
  'localdomain',
  'localhost',
  'private',
  'test',
])

const AUTH = [
  '2fa',
  'auth',
  'login',
  'log-in',
  'logon',
  'logout',
  'mfa',
  'oauth',
  'oauth2',
  'saml',
  'signin',
  'sign-in',
  'sign_in',
  'signup',
  'sign-up',
  'sign_up',
  'sso',
]
const PRIVATE_AREAS = [
  ...AUTH,
  'account',
  'accounts',
  'admin',
  'banking',
  'billing',
  'checkout',
  'dashboard',
  'ebanking',
  'inbox',
  'internet-banking',
  'mail',
  'my-account',
  'myaccount',
  'mychart',
  'netbanking',
  'online-banking',
  'onlinebanking',
  'patient-portal',
  'patientportal',
  'payment',
  'payments',
  'wallet',
  'webmail',
]

const PRIVATE_LABELS = new Set([
  ...PRIVATE_AREAS,
  'bank',
  'cpanel',
  'email',
  'identity',
  'idp',
  'intranet',
  'owa',
  'patient',
  'patients',
  'pay',
  'portal',
  'secure',
  'vpn',
  // Mail
  'fastmail',
  'gmail',
  'hotmail',
  'outlook',
  'proton',
  'protonmail',
  'tutanota',
  // Money
  'americanexpress',
  'axisbank',
  'bankofamerica',
  'barclays',
  'capitalone',
  'chase',
  'citi',
  'citibank',
  'coinbase',
  'commbank',
  'deutsche-bank',
  'fidelity',
  'hdfcbank',
  'hsbc',
  'icicibank',
  'kotak',
  'lloydsbank',
  'monzo',
  'n26',
  'natwest',
  'onlinesbi',
  'paypal',
  'revolut',
  'robinhood',
  'santander',
  'schwab',
  'usbank',
  'venmo',
  'wellsfargo',
  'wise',
  // Health
  'athenahealth',
  'followmyhealth',
  'myhealth',
  'myhealthrecord',
])

const PRIVATE_SEGMENTS = new Set([
  ...PRIVATE_AREAS,
  'administrator',
  'basket',
  'cart',
  'forgot-password',
  'invoice',
  'invoices',
  'messages',
  'order',
  'orders',
  'password',
  'reset-password',
  'settings',
  'wp-admin',
  'wp-login',
])

function isPrivateHost(hostname: string): boolean {
  // Global IPv6 addresses start with 2 or 3. The rest are loopback, link-local or site-local.
  if (hostname.startsWith('[')) return !/^\[[23][\da-f]{3}:/.test(hostname)
  if (/^\d+(\.\d+){3}$/.test(hostname)) {
    return /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
      hostname,
    )
  }
  const labels = hostname.replace(/\.$/, '').split('.')
  const suffix = labels.pop() as string
  return (
    labels.length === 0 ||
    PRIVATE_SUFFIXES.has(suffix) ||
    labels.some((label) => PRIVATE_LABELS.has(label)) ||
    hostname.endsWith('.home.arpa')
  )
}

/** Pages that automatic capture must never read. Anything that is not a web page counts as private. */
export function isPrivatePage(raw: string): boolean {
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return true
  if (isPrivateHost(url.hostname)) return true
  const route = /^#[/!]/.test(url.hash) ? url.hash.slice(1) : ''
  return `${url.pathname}/${route}`
    .toLowerCase()
    .split(/[/!?;]/)
    .some((segment) => PRIVATE_SEGMENTS.has(segment.replace(/\.[a-z]{2,5}$/, '')))
}
