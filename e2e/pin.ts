import type { BrowserContext, Page } from '@playwright/test'
import type { UiMessages } from '../apps/extension/utils/messages.ts'

interface ChromeApi {
  runtime: { sendMessage(message: object): Promise<unknown> }
  tabs: { query(filter: object): Promise<{ id: number }[]> }
}
declare const chrome: ChromeApi

/** One of Pin's own pages, which is where actions come from. */
export async function openPin(context: BrowserContext, pageUrl: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto(pageUrl)
  return page
}

export function send<K extends keyof UiMessages>(
  pin: Page,
  type: K,
  request: UiMessages[K]['request'],
): Promise<UiMessages[K]['reply']> {
  const message: object = { ...request, type }
  return pin.evaluate((m) => chrome.runtime.sendMessage(m), message) as Promise<
    UiMessages[K]['reply']
  >
}

export type Row = Record<string, unknown>

/** Reads a whole table the way any page of the extension could. */
export async function rows(pin: Page, table: string): Promise<Row[]> {
  return (await everything(pin))[table] ?? []
}

/** Every table of the database. */
export function everything(pin: Page): Promise<Record<string, Row[]>> {
  return pin.evaluate(
    () =>
      new Promise<Record<string, Row[]>>((resolve, reject) => {
        const open = indexedDB.open('pin')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const names = [...open.result.objectStoreNames]
          const transaction = open.result.transaction(names)
          const tables: Record<string, Row[]> = {}
          for (const name of names) {
            const all = transaction.objectStore(name).getAll()
            all.onsuccess = () => {
              tables[name] = all.result
            }
          }
          transaction.oncomplete = () => {
            open.result.close()
            resolve(tables)
          }
        }
      }),
  )
}

/** Pins a page of the test site and gives the pin's id. */
export async function pinPage(context: BrowserContext, pin: Page, url: string): Promise<string> {
  const tab = await context.newPage()
  await tab.goto(url)
  const tabId = await pin.evaluate(
    async (address) => (await chrome.tabs.query({ url: address }))[0]?.id ?? -1,
    url,
  )
  const result = await send(pin, 'pin-tab', { tabId })
  if (!result.ok) throw new Error(result.reason)
  await tab.close()
  const saved = (await rows(pin, 'pins')).find((row) => row.url === url)
  return String(saved?.id)
}
