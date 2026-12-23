import { expect, it } from 'vitest'
import { isPrivatePage } from './index.ts'

it.each([
  'nonsense',
  'about:blank',
  'chrome://settings',
  'file:///c:/a.html',
  'http://localhost:3000/',
  'http://app.localhost/',
  'http://127.0.0.1/',
  'http://10.1.2.3/',
  'http://172.16.0.1/',
  'http://172.31.0.1/',
  'http://192.168.1.1/',
  'http://169.254.1.1/',
  'http://100.64.0.1/',
  'http://2130706433/',
  'http://[::1]/',
  'http://[fe80::1]/',
  'http://[fd00::1]/',
  'http://[::ffff:10.0.0.1]/',
  'http://wiki/',
  'http://wiki./',
  'http://nas.local/',
  'https://jira.corp/',
  'http://router.home.arpa/',
  'https://mail.google.com/mail/u/0/',
  'https://outlook.live.com/',
  'https://www.chase.com/',
  'https://hello.bank/',
  'https://mychart.example.org/',
  'https://accounts.google.com/',
  'https://example.com/login',
  'https://example.com/en/Sign-In/',
  'https://example.com/wp-login.php',
  'https://shop.example.com/checkout/step-1',
  'https://example.com/account/orders',
  'https://example.com/admin',
  'https://example.com/#/login?next=1',
  'https://example.com/#!/settings',
])('%s is private', (url) => {
  expect(isPrivatePage(url)).toBe(true)
})

it.each([
  'https://example.com/',
  'https://en.wikipedia.org/wiki/Bank',
  'https://www.worldbank.org/en/topic',
  'https://mailchimp.com/resources',
  'https://auth0.com/blog/refresh-tokens',
  'https://purchase.edu/',
  'https://example.com/blog/how-login-works',
  'https://example.com/blog/post#login',
  'https://example.com/accounting',
  'http://8.8.8.8/',
  'http://172.32.0.1/',
  'http://[2606:4700:4700::1111]/',
])('%s is not private', (url) => {
  expect(isPrivatePage(url)).toBe(false)
})
