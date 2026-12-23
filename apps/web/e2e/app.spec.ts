import { savePin } from '@pin/core/db'
import { APP, CLOUD, CLOUDLESS_APP } from './addresses.ts'
import { makePin, PINS, startExtension } from './extension.ts'
import { expect, openPins, signIn, test, waitForServiceWorker } from './fixtures.ts'

const [glass] = PINS

test('brings pins from the extension, finds them by word, and syncs changes back', async ({
  page,
  email,
}) => {
  const extension = await startExtension(email)
  const toHuggingFace: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('huggingface.co')) toHuggingFace.push(request.url())
  })

  await page.goto('/')
  await page.getByRole('searchbox').fill('window')
  await page.waitForTimeout(500)
  expect(toHuggingFace).toEqual([])
  await page.getByRole('searchbox').fill('')

  await openPins(page, email)
  const pins = page.getByRole('list', { name: 'Pins' }).getByRole('listitem')
  await expect(pins).toHaveCount(3)

  // The model cannot be downloaded here.
  await page.getByRole('searchbox').fill('cathedral window')
  await expect(pins).toHaveCount(1)
  await expect(page.locator('mark').first()).toBeVisible()
  await expect(page.getByText(/^Exact words only/)).toBeVisible()
  expect(toHuggingFace.length).toBeGreaterThan(0)

  await page.getByRole('searchbox').fill('lamp')
  await page.getByRole('button', { name: 'Details of Arc lamp, brass' }).click()
  await expect(page.getByText(/on the device where you started it/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Watch on this device/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Delete this pin' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect
    .poll(async () => {
      await extension.cloud.sync()
      return extension.db.pins.count()
    })
    .toBe(2)

  // And the other way: a pin made later arrives when the page is opened again.
  await savePin(extension.db, makePin({ title: 'A new page', text: 'Something else.' }))
  await extension.cloud.sync()
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'A new page' })).toBeVisible()
})

test('says what is wrong with a code or a passphrase', async ({ page, email }) => {
  await startExtension(email, [])
  await page.goto('/')
  await page.getByLabel('Email address').fill(email)
  await page.getByRole('button', { name: 'Send me a code' }).click()
  await page.getByLabel(`Code sent to ${email}`).fill('000000')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('This code is wrong or too old.')).toBeVisible()
  await page.getByRole('button', { name: 'Use another address' }).click()
  await signIn(page, email)
  await page.getByLabel('Passphrase').fill('not the right one')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByText('This is not the right passphrase.')).toBeVisible()
})

test('opens and searches offline, with a strict policy and nothing of the cloud kept', async ({
  page,
  context,
  email,
}) => {
  await startExtension(email)
  await openPins(page, email)
  await waitForServiceWorker(page)
  await context.setOffline(true)

  const response = await page.reload()
  expect(response?.fromServiceWorker()).toBe(true)
  const policy = (await response?.headerValue('content-security-policy')) ?? ''
  expect(policy).toMatch(/script-src 'nonce-[\w+/=]+' 'strict-dynamic' 'wasm-unsafe-eval';/)
  expect(policy).not.toContain('unsafe-inline')
  await expect(page.getByRole('list', { name: 'Pins' }).getByRole('listitem')).toHaveCount(3)
  await page.getByRole('searchbox').fill('apple')
  await expect(page.getByRole('list', { name: 'Pins' }).getByRole('listitem')).toHaveCount(1)
  await page.getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByText('3 pins in this browser.')).toBeVisible()
  await expect(page.getByText('You are offline.')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export' }).click()
  expect((await download).suggestedFilename()).toMatch(/^pin-.*\.json$/)
  // Proves that the network is really gone.
  await expect(page.goto('/s/00000000-0000-4000-8000-000000000001')).rejects.toThrow()

  await context.setOffline(false)
  let failures = 0
  await context.route(APP, (route) => {
    failures += 1
    return route.fulfill({ status: 502, body: 'Bad gateway' })
  })
  await page.goto('/')
  await expect(page.getByRole('list', { name: 'Pins' })).toBeVisible()
  expect(failures).toBeGreaterThan(0)
  await context.unroute(APP)

  await page.goto('/')
  const kept = await page.evaluate(async () => {
    const names = await caches.keys()
    const all = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()))
    return all.flat().map(({ url }) => url)
  })
  expect(kept.length).toBeGreaterThan(5)
  expect(kept.filter((url) => url.startsWith(CLOUD) || url.includes('/s/'))).toEqual([])
})

test('gives every visit its own nonce', async ({ request }) => {
  const nonce = async () => {
    const response = await request.get('/')
    const [, value] =
      /'nonce-([^']+)'/.exec(response.headers()['content-security-policy'] ?? '') ?? []
    expect(await response.text()).toContain(`nonce="${value}"`)
    return value
  }
  expect(await nonce()).not.toBe(await nonce())
})

test('signs out with or without the pins, and never loses one', async ({
  page,
  context,
  email,
}) => {
  await startExtension(email)
  await openPins(page, email)
  await page.goto('/settings#sync')

  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('button', { name: 'Sign out, keep pins' }).click()
  await expect(page.getByLabel('Email address')).toBeVisible()
  await expect(page.getByText('3 pins in this browser.')).toBeVisible()

  await signIn(page, email)
  await expect(page.getByText(/^On\./)).toBeVisible()
  // A pin that has not reached the cloud.
  await context.route(`${CLOUD}/rest/v1/rpc/push_pins`, (route) => route.abort())
  const pin = { ...makePin({ title: 'Only here', text: 'Text.' }), vectors: null, updatedAt: 1 }
  await page.getByLabel('Import').setInputFiles({
    name: 'pin.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ pin: 1, pins: [pin] })),
  })
  await expect(page.getByText('4 pins in this browser.')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('button', { name: 'Sign out and remove pins' }).click()
  await expect(page.getByText(/1 pin is only in this browser/)).toBeVisible()
  await expect(page.getByText('4 pins in this browser.')).toBeVisible()

  await context.unroute(`${CLOUD}/rest/v1/rpc/push_pins`)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('button', { name: 'Sign out and remove pins' }).click()
  await expect(page.getByText('0 pins in this browser.')).toBeVisible()
  await expect(page.getByLabel('Email address')).toBeVisible()
})

test('deletes everything, the cloud copy and public pages included', async ({ page, email }) => {
  const extension = await startExtension(email)
  const shared = await extension.cloud.share(glass?.id ?? '')
  await extension.cloud.sync()
  if (!shared.ok) throw new Error(shared.reason)
  expect((await page.goto(shared.url))?.status()).toBe(200)

  await openPins(page, email)
  await page.goto('/settings#delete')
  await page.getByRole('button', { name: 'Delete everything' }).click()
  await expect(page.getByText(/also deletes your account, the cloud copy/)).toBeVisible()
  await page.getByRole('button', { name: 'Delete everywhere' }).click()
  await expect(page.getByText('0 pins in this browser.')).toBeVisible()
  expect((await page.goto(shared.url))?.status()).toBe(404)
})

test('makes and removes a public page', async ({ page, email }) => {
  await startExtension(email)
  await openPins(page, email)
  await page.getByRole('button', { name: `Details of ${glass?.title}` }).click()
  await page.getByRole('button', { name: 'Make a public page' }).click()
  const link = page.locator('a[href*="/s/"]')
  const address = (await link.getAttribute('href')) ?? ''
  expect((await page.request.get(address)).status()).toBe(200)

  await page.goto('/settings#public')
  await expect(page.getByRole('link', { name: glass?.title })).toHaveAttribute(
    'href',
    new URL(address).pathname,
  )
  await page.getByRole('button', { name: /^Remove the public page of/ }).click()
  await page.getByRole('button', { name: 'Remove it' }).click()
  await expect(page.getByText('The page is gone.')).toBeVisible()
  expect((await page.request.get(address)).status()).toBe(404)
})

test('explains itself when there is no cloud', async ({ page }) => {
  await page.goto(CLOUDLESS_APP)
  await expect(page.getByText(/This copy of Pin is not set up for sync/)).toBeVisible()
  await page.getByRole('link', { name: 'import the file' }).click()
  await expect(page.getByText(/Whoever runs it can add a Supabase project/)).toBeVisible()
  const share = await page.goto(`${CLOUDLESS_APP}/s/00000000-0000-4000-8000-000000000001`)
  expect(share?.status()).toBe(404)
})

test('can be installed', async ({ page, context }) => {
  await page.goto('/')
  const session = await context.newCDPSession(page)
  const { installabilityErrors } = await session.send('Page.getInstallabilityErrors')
  // Tests run in a private window, which is the one thing that stands in the way.
  expect(installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito')).toEqual([])
})
