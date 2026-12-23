import { browser } from 'wxt/browser'

/**
 * What Firefox calls data collection: anything personal that leaves the browser, encrypted or not.
 * ADR 0006 says what each word stands for here.
 */
const SENT = {
  groq: ['authenticationInfo', 'browsingActivity', 'websiteContent'],
  cloud: [
    'authenticationInfo',
    'browsingActivity',
    'personallyIdentifyingInfo',
    'websiteActivity',
    'websiteContent',
  ],
}
export const OPTIONAL_DATA = [...new Set(Object.values(SENT).flat())]

type Service = keyof typeof SENT

/** Only Firefox knows this kind of permission, and the types of the browser API do not. */
interface FirefoxPermissions {
  request(permissions: { data_collection: string[] }): Promise<boolean>
  getAll(): Promise<{ data_collection?: string[] }>
  remove(permissions: { data_collection: string[] }): Promise<boolean>
}
const isFirefox = () => import.meta.env.BROWSER === 'firefox'
const firefox = () => browser.permissions as unknown as FirefoxPermissions

/** Asks once. Like every permission prompt, it has to be the first thing in a click handler. */
export async function askConsent(service: Service): Promise<boolean> {
  return !isFirefox() || firefox().request({ data_collection: SENT[service] })
}

/** The user can take it back in Firefox's add-on settings at any time. */
export async function hasConsent(service: Service): Promise<boolean> {
  if (!isFirefox()) return true
  const { data_collection: granted = [] } = await firefox().getAll()
  return SENT[service].every((type) => granted.includes(type))
}

/** Firefox remembers consent after the data is gone, and would not ask again. */
export async function withdrawConsent(): Promise<void> {
  if (isFirefox()) await firefox().remove({ data_collection: OPTIONAL_DATA })
}
