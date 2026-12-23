import { expect } from '@playwright/test'
import { makePin, startExtension } from './extension.ts'
import { test } from './fixtures.ts'

const HOSTILE = '<img src=x onerror=alert(1)><script>alert(2)</script>'

async function share(email: string, changes: Parameters<typeof makePin>[0]): Promise<string> {
  const pin = makePin(changes)
  const { cloud } = await startExtension(email, [pin])
  const result = await cloud.share(pin.id)
  if (!result.ok) throw new Error(result.reason)
  return result.url
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('a public page can be read, and treats what it shows as text', async ({ page, email }) => {
    const address = await share(email, {
      title: `Lamp ${HOSTILE}`,
      summary: `Bright ${HOSTILE}`,
      text: 'The text stays private.',
      url: 'https://pin.example:secret@shop.example/lamp?color=red&token=secret',
    })
    const response = await page.goto(address)
    expect(response?.status()).toBe(200)
    const headers = response?.headers() ?? {}
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(headers['content-security-policy']).not.toContain('unsafe-inline')
    expect(headers['strict-transport-security']).toContain('max-age=')
    expect(headers['referrer-policy']).toBe('no-referrer')

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Lamp ${HOSTILE}`)
    await expect(page.getByText(`Bright ${HOSTILE}`)).toBeVisible()
    await expect(page.locator('main img, main script')).toHaveCount(0)
    const link = page.getByRole('link', { name: 'Open on shop.example' })
    await expect(link).toHaveAttribute('href', 'https://shop.example/lamp?color=red')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow')

    await expect(page.getByText('https://shop.example/lamp?color=red')).toBeVisible()

    const html = (await response?.text()) ?? ''
    expect(html).not.toContain('pin.example')
    expect(html).not.toContain('The text stays private.')
    const head = html.slice(0, html.indexOf('</head>'))
    expect(head).toContain('<meta name="robots" content="noindex, nofollow"/>')
    expect(head).toContain('<meta property="og:title" content="Shared page: Lamp &lt;img')
    expect(head).toContain('<meta property="og:description"')
  })

  test('an unknown or malformed address is a clear 404', async ({ page }) => {
    for (const address of [
      '/s/00000000-0000-4000-8000-000000000009',
      "/s/x'--",
      '/s/x.png',
      '/s/%F0%9F%92%A9',
      '/x.png',
      '/nope.js',
    ]) {
      const response = await page.goto(address)
      expect(response?.status()).toBe(404)
      expect(response?.headers()['content-security-policy']).toContain("default-src 'none'")
      await expect(page.getByRole('heading', { name: 'There is no page here' })).toBeVisible()
      await expect(page.locator('meta[name=robots]').first()).toHaveAttribute('content', /noindex/)
    }
  })
})

test('a visitor of a public page keeps nothing of the app', async ({ page, email }) => {
  await page.goto(await share(email, { title: 'Lamp', text: 'Text.' }))
  const read = () =>
    page.evaluate(async () => ({
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      caches: await caches.keys(),
      databases: await indexedDB.databases(),
    }))
  await page.waitForLoadState('networkidle')
  expect(await read()).toEqual({ workers: 0, caches: [], databases: [] })
})
