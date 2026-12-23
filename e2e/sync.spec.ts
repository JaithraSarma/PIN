import type { BrowserContext, Page } from '@playwright/test'
import { CODE } from './addresses.ts'
import { closeOnboarding, expect, findWorker, test } from './fixtures.ts'
import { everything, openPin, pinPage, rows } from './pin.ts'

const EMAIL = 'someone@mail.example'
const PASSPHRASE = 'correct horse battery'
const ARTICLE = 'http://glass.example/article'
const LAMP = 'http://shop.example/lamp'

interface Device {
  context: BrowserContext
  settings: Page
}

async function signIn(context: BrowserContext): Promise<Device> {
  const worker = await findWorker(context)
  await closeOnboarding(context)
  const settings = await openPin(context, new URL('/options.html', worker.url()).href)
  await settings.getByLabel('Email address').fill(EMAIL)
  await settings.getByRole('button', { name: 'Send me a code' }).click()
  await settings.getByLabel(`Code sent to ${EMAIL}`).fill(CODE)
  await settings.getByRole('button', { name: 'Sign in' }).click()
  return { context, settings }
}

async function sync({ settings }: Device): Promise<void> {
  await settings.reload()
  await settings.getByRole('button', { name: 'Sync now' }).click()
  await expect(settings.getByText('Synced.', { exact: true })).toBeVisible()
}

const titles = async ({ settings }: Device) =>
  (await rows(settings, 'pins')).map((row) => row.title).sort()

test('two browsers keep the same pins, the server cannot read them, and deleting leaves nothing', async ({
  launch,
  site,
}) => {
  test.slow() // two browsers, and keys that are slow to derive on purpose
  const laptop = await signIn(await launch())
  await laptop.settings.getByLabel(/^Passphrase, at least/).fill(PASSPHRASE)
  await laptop.settings.getByLabel('The same again').fill(PASSPHRASE)
  await laptop.settings.getByRole('button', { name: 'Start sync' }).click()
  await expect(laptop.settings.getByText(/^On\./)).toBeVisible()
  await pinPage(laptop.context, laptop.settings, ARTICLE)
  await sync(laptop)

  // The other browser finds the account locked, and opens it with the same passphrase.
  const desk = await signIn(await launch())
  await expect(desk.settings.getByText('Locked.')).toBeVisible()
  await desk.settings.getByLabel('Passphrase').fill(PASSPHRASE)
  await desk.settings.getByRole('button', { name: 'Unlock' }).click()
  await expect(desk.settings.getByText(/^On\./)).toBeVisible()
  const popup = await openPin(desk.context, new URL('/popup.html', desk.settings.url()).href)
  await popup.getByRole('searchbox').fill('crystal lattice')
  await expect(popup.getByRole('link', { name: 'How glass works' })).toHaveAttribute(
    'href',
    ARTICLE,
  )

  // Changes go both ways: a new pin from one, a deletion from the other.
  await pinPage(desk.context, desk.settings, LAMP)
  await popup.getByRole('searchbox').fill('')
  await popup.getByRole('button', { name: 'Details of How glass works' }).click()
  await popup.getByRole('button', { name: 'Delete this pin' }).click()
  await popup.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(() => titles(desk)).toEqual(['lamp'])
  await sync(desk)
  await sync(laptop)
  expect(await titles(laptop)).toEqual(['lamp'])

  expect(site.sentToCloud.join('\n')).toContain('ciphertext')
  for (const secret of ['glass', 'shop.example', 'lamp', 'lattice', PASSPHRASE]) {
    expect(site.sentToCloud.join('\n')).not.toContain(secret)
  }

  const cloud = await site.cloud
  expect(await cloud.count('pins')).toBe(2) // the deleted one too, as an encrypted note
  await laptop.settings.getByRole('button', { name: 'Delete everything' }).click()
  await laptop.settings.getByRole('button', { name: 'Delete everywhere' }).click()
  await expect(laptop.settings.getByText('Everything is deleted.')).toBeVisible()
  for (const table of ['auth.users', 'vaults', 'pins', 'shares'] as const) {
    expect(await cloud.count(table), table).toBe(0)
  }
  const left = Object.entries(await everything(laptop.settings)).filter(([, all]) => all.length > 0)
  expect(left).toEqual([])
})
