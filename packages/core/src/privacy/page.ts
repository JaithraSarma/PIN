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

// Names are compared without separators, so my-account, my_account and myAccount are one name.

/** Private wherever they are in a path. Hardly any article has these as a whole segment. */
const PRIVATE = [
  '2fa',
  'accountsettings',
  'admin',
  'administrator',
  'authenticate',
  'authorize',
  'billing',
  'billinginfo',
  'cart',
  'changepassword',
  'checkout',
  'checkoutnow',
  'checkouts',
  'confirmemail',
  'cpanel',
  'createaccount',
  'dashboard',
  'ebanking',
  'emailpreferences',
  'emailverify',
  'forgotpassword',
  'forgottenpassword',
  'inbox',
  'internetbanking',
  'invoices',
  'login',
  'loginactions',
  'logoff',
  'logon',
  'logout',
  'lostpassword',
  'magiclink',
  'medicalrecords',
  'mfa',
  'myaccount',
  'mychart',
  'myorders',
  'netbanking',
  'newpassword',
  'oauth',
  'oauth2',
  'onepagecheckout',
  'onestepcheckout',
  'onlinebanking',
  'openidconnect',
  'orderconfirmation',
  'orderdetails',
  'orderhistory',
  'orderreceived',
  'orderstatus',
  'ordertracking',
  'passwordchange',
  'passwordforgot',
  'passwordrecovery',
  'passwordreset',
  'patientportal',
  'paymentinfo',
  'paymentmethods',
  'phpmyadmin',
  'placeorder',
  'preferences',
  'recoverpassword',
  'resetpassword',
  'saml',
  'saml2',
  'securecheckout',
  'settings',
  'shoppingbag',
  'shoppingcart',
  'signin',
  'signinoidc',
  'signout',
  'signup',
  'spc', // Amazon's checkout
  'sso',
  'trackorder',
  'twofactor',
  'twofactorauth',
  'twofactorchallenge',
  'twostepverification',
  'ucp',
  'unsubscribe',
  'usercp',
  'userlogin',
  'userpreferences',
  'userprofile',
  'verifyemail',
  'viewcart',
  'webmail',
  'wpadmin',
  'wplogin',
  'youraccount',
  'yourorders',
  'yourpayments',
]

/** Private only at the start of a path. Further in, they are as likely the subject of an article. */
const PRIVATE_FIRST = new Set([
  'account',
  'accounts',
  'activate',
  'auth',
  'authentication',
  'bag',
  'banking',
  'basket',
  'checkpoint',
  'confirm',
  'direct',
  'emailverification',
  'identity',
  'invitation',
  'invitations',
  'invite',
  'invoice',
  'mail',
  'messages',
  'messaging',
  'my',
  'order',
  'orders',
  'owa',
  'password',
  'payment',
  'payments',
  'profile',
  'recover',
  'recovery',
  'register',
  'registration',
  'session',
  'sessions',
  'verify',
  'wallet',
])

/** Come before the part that matters: /en/order, /shop/account, /users/password, /12345678/orders */
const PREFIX =
  /^(?:[a-z]{2}(?:[-_][a-z]{2,4})?|index\.php|api|app|com_users|customer|email|gp|member|members|portal|sales|secure|shop|store|user|users|\d{5,})$/

const PRIVATE_ANYWHERE = new Set(PRIVATE)
const PRIVATE_LABELS = new Set([
  ...PRIVATE,
  'account',
  'accounts',
  'auth',
  'bank',
  'banking',
  'email',
  'identity',
  'idp',
  'intranet',
  'mail',
  'orders',
  'owa',
  'patient',
  'patients',
  'pay',
  'payment',
  'payments',
  'portal',
  'register',
  'secure',
  'session',
  'vpn',
  'wallet',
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
  'deutschebank',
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

// Shop and forum software that serves every page from one file names the page in here.
const ROUTE_PARAMS = [
  'route',
  'r',
  'controller',
  'view',
  'action',
  'act',
  'do',
  'mode',
  'page',
  'title',
]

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
    labels.some((label) => PRIVATE_LABELS.has(squash(label))) ||
    hostname.endsWith('.home.arpa')
  )
}

function squash(name: string): string {
  return name.replace(/[-_]/g, '')
}

function isPrivateRoute(route: string): boolean {
  // One escape at a time: decodeURIComponent refuses the whole path if any of it is malformed.
  const segments = route
    .replace(/%([2-7][\da-f])/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .toLowerCase()
    .split(/[/!?;:]/)
    .filter(Boolean)
  const names = segments.map((segment) => squash(segment.replace(/\.[a-z]{2,6}$/, '')))
  const first = segments.findIndex((segment) => !PREFIX.test(segment))
  return names.some((name) => PRIVATE_ANYWHERE.has(name)) || PRIVATE_FIRST.has(names[first] ?? '')
}

/** Pages that automatic capture must never read. Anything that is not a web page counts as private. */
export function isPrivatePage(raw: string): boolean {
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return true
  if (isPrivateHost(url.hostname) || isPrivateRoute(url.pathname)) return true
  if (/^#[/!]/.test(url.hash) && isPrivateRoute(url.hash.slice(1))) return true
  return ROUTE_PARAMS.some((name) => {
    const value = url.searchParams.get(name)
    // A title such as "Order" is an article. The other names always point at a page of the site.
    return value && isPrivateRoute(name === 'title' ? `title/${value}` : value)
  })
}
