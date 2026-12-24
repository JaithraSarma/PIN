import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { Firefox, until } from './marionette.ts'
import { TestSite } from './server.ts'

/**
 * Runs the published build in a real Firefox: node e2e/firefox.ts <path of the firefox program>
 * By hand, because it needs the network for the search model and leans on Firefox's own interface.
 * The profile is new and is removed afterwards.
 */
const binary = process.argv[2]
if (!binary) throw new Error('Give the path of a Firefox program, version 140 or later.')

const ID = 'pin@pin-memory.local'
const extension = fileURLToPath(new URL('../apps/extension/.output/firefox-mv3', import.meta.url))

type Row = Record<string, unknown>
interface BrowserApi {
  alarms: {
    create(name: string, alarm: object): Promise<void>
    getAll(): Promise<{ name: string }[]>
  }
  notifications: { getAll(): Promise<object> }
  permissions: { getAll(): Promise<{ origins: string[]; data_collection: string[] }> }
}
declare const browser: BrowserApi

execSync('pnpm --filter @pin/extension exec wxt build -b firefox', { stdio: 'inherit' })
const folder = mkdtempSync(join(tmpdir(), 'pin-firefox-'))
const downloads = mkdtempSync(join(folder, 'downloads-'))
const site = new TestSite()
await site.start()
const proxy = `function FindProxyForURL(url, host) {
  return dnsDomainIs(host, '.example') ? 'PROXY 127.0.0.1:${site.port}' : 'DIRECT'
}`
const firefox = await Firefox.start(binary, mkdtempSync(join(folder, 'profile-')), {
  'network.proxy.type': 2,
  'network.proxy.autoconfig_url': `data:text/javascript,${encodeURIComponent(proxy)}`,
  'browser.download.folderList': 2,
  'browser.download.dir': downloads,
})

const button = (label: string) => `//button[normalize-space()="${label}"]`
// biome-ignore lint/performance/useDomNodeTextContent: textContent would run the blocks together.
const text = () => firefox.page(() => document.body.innerText)
const shows = (part: string) =>
  until(`"${part}" is shown`, async () => (await text()).includes(part))

/** Reads a whole table, or changes each of its rows, from one of Pin's pages. */
function rows(table: string, change: Row = {}): Promise<Row[]> {
  return firefox.page(
    (name, changed) =>
      new Promise<Row[]>((resolve, reject) => {
        const open = indexedDB.open('pin')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const transaction = open.result.transaction(name, 'readwrite')
          const all = transaction.objectStore(name).getAll()
          all.onsuccess = () => {
            if (Object.keys(changed).length === 0) return
            for (const row of all.result) transaction.objectStore(name).put({ ...row, ...changed })
          }
          transaction.oncomplete = () => {
            open.result.close()
            resolve(all.result.map((row) => ({ ...row, vectors: row.vectors?.length ?? null })))
          }
        }
      }),
    table,
    change,
  )
}

/** Answers the prompt that Firefox shows for a permission or for consent to send data. */
async function answerPrompt(expected: string, answer: 'primary' | 'secondary'): Promise<void> {
  const prompt = "document.getElementById('addon-webext-permissions-notification')"
  const said = await until('the permission prompt', () =>
    firefox.browser<string | null>(
      `return PopupNotifications.panel.state === 'open' ? ${prompt}?.textContent : null`,
    ),
  )
  assert.match(said, new RegExp(expected))
  await sleep(1000) // Firefox ignores clicks that come too soon after the prompt.
  await firefox.browser(`${prompt}.querySelector('.popup-notification-${answer}-button').click()`)
}

const popup = "document.querySelector('browser[webextension-view-type=popup]')"

/** Only a click on the toolbar button lets Pin into the page in front. */
async function openPopup(): Promise<void> {
  // One from before stays open without a real click elsewhere, and was let into another page.
  await until('an earlier popup to close', () =>
    firefox.browser<boolean>(`${popup}?.closest('panel').hidePopup(); return !${popup}`),
  )
  const id = await firefox.browser<string>(
    `const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs')
    const { extension } = WebExtensionPolicy.getByID(arguments[0])
    const { widget } = ExtensionParent.apiManager.global.browserActionFor(extension)
    CustomizableUI.addWidgetToArea(widget.id, 'nav-bar')
    return widget.id`,
    ID,
  )
  await firefox.clickInBrowser(
    `//*[@id="${id}"]//*[contains(@class, "unified-extensions-item-action-button")]`,
  )
  // Firefox loads it out of sight and moves it into the panel. Messages get lost before that.
  await until('the popup', () =>
    firefox.browser<boolean>(`return ${popup}?.closest('panel').state === 'open'`),
  )
}

async function pinWithToolbarButton(expected = 'Pinned.'): Promise<void> {
  await openPopup()
  // The popup closes with its tab, so its answer is awaited in there.
  const press = `(function press() {
    const buttons = [...content.document.querySelectorAll('button')]
    const pin = buttons.find((each) => each.textContent.trim() === 'Pin this page')
    if (!pin) return content.setTimeout(press, 100)
    pin.click()
    const status = () => content.document.querySelector('[role=status]').textContent
    const wait = () => (status() ? sendAsyncMessage('answer', status()) : content.setTimeout(wait, 100))
    content.setTimeout(wait, 100)
  })()`
  const answer = await firefox.browser<string>(
    `return new Promise((resolve) => {
      const { messageManager } = ${popup}
      messageManager.addMessageListener('answer', ({ data }) => resolve(data))
      messageManager.loadFrameScript('data:,' + encodeURIComponent(arguments[0]), false)
    })`,
    press,
  )
  assert.equal(answer, expected)
}

/** What is marked in the current tab, read the way the page itself could. */
const marked = () =>
  firefox.page(() => [...(CSS.highlights.get('pin-selection') ?? [])].map((range) => String(range)))

/** Reads to the end with a real pointer, and copies a sentence. */
async function readPage(): Promise<void> {
  const parameters = { pointerType: 'mouse' }
  const move = (y: number) => ({ type: 'pointerMove', duration: 50, x: 100, y, origin: 'viewport' })
  const press = [
    { type: 'pointerDown', button: 0 },
    { type: 'pointerUp', button: 0 },
  ]
  await firefox.perform({ type: 'pointer', id: 'mouse', parameters, actions: [move(50), move(90)] })
  await firefox.page(() => scrollTo(0, document.body.scrollHeight))
  const actions = [move(300), ...press, ...press, ...press]
  await firefox.perform({ type: 'pointer', id: 'mouse', parameters, actions })
  const control = '\uE009'
  const keys = [
    { type: 'keyDown', value: control },
    { type: 'keyDown', value: 'c' },
    { type: 'keyUp', value: 'c' },
    { type: 'keyUp', value: control },
  ]
  await firefox.perform({ type: 'key', id: 'keyboard', actions: keys })
}

async function check(name: string, run: () => Promise<void>): Promise<void> {
  await run()
  console.log(`ok  ${name}`)
}

try {
  await firefox.send('Addon:Install', { path: extension, temporary: true })
  const home = await firefox.browser<string>(
    `return WebExtensionPolicy.getByID(arguments[0]).getURL('')`,
    ID,
  )
  await check('installs without warnings and opens onboarding', async () => {
    const warnings = 'return WebExtensionPolicy.getByID(arguments[0]).extension.warnings'
    assert.deepEqual(await firefox.browser(warnings, ID), [])
    const tabs = 'return gBrowser.tabs.map((tab) => tab.linkedBrowser.currentURI.spec)'
    await until('onboarding', async () =>
      (await firefox.browser<string[]>(tabs)).includes(`${home}onboarding.html`),
    )
  })
  const settings = await firefox.open(`${home}options.html`)
  await shows('Your data')

  await check('has its alarms', async () => {
    const alarms = await firefox.page(async () =>
      (await browser.alarms.getAll()).map((a) => a.name),
    )
    assert.deepEqual(alarms.sort(), ['hourly', 'sync'])
  })

  await check('the toolbar button pins a shop page, and its text finds it', async () => {
    await firefox.open('http://shop.example/lamp')
    await pinWithToolbarButton()
    await firefox.show(settings)
    await until('the pin', async () => (await rows('pins')).length === 1)
    await firefox.open(`${home}popup.html`)
    await firefox.type('//input[@type="search"]', 'lamp')
    await shows('1 pin found')
  })

  const sentence = 'Glass is an amorphous solid, and its atoms never form a crystal lattice.'
  await check('a selected text is pinned, and marked again when Pin opens', async () => {
    await firefox.open('http://glass.example/marked')
    await firefox.page(() => {
      const paragraph = document.querySelectorAll('p')[1]
      if (paragraph) getSelection()?.selectAllChildren(paragraph)
    })
    await pinWithToolbarButton('Pinned the text you selected.')
    await until('the mark', async () => (await marked()).length === 1)
    assert.deepEqual(await marked(), [sentence])
    const background = () =>
      getComputedStyle(document.querySelector('p') as Element, '::highlight(pin-selection)')
        .backgroundColor
    assert.equal(await firefox.page(background), 'rgb(255, 226, 122)')

    await firefox.open('http://glass.example/marked')
    assert.deepEqual(await marked(), [])
    await openPopup()
    await until('the mark after a click', async () => (await marked()).length === 1)
  })
  await firefox.open(`${home}popup.html`)
  await firefox.type('//input[@type="search"]', 'lamp')

  await check('a watch asks for its site, and notifies when the price drops', async () => {
    await firefox.click('//button[@aria-label="Details of lamp"]')
    await firefox.click(button('Watch the price'))
    await answerPrompt('shop.example', 'primary')
    await until('the check', async () => (await rows('checks')).length === 1)
    site.prices['/lamp'] = 60
    await rows('checks', { nextCheckAt: 0 })
    await firefox.page(() =>
      browser.alarms.create('hourly', { when: Date.now(), periodInMinutes: 60 }),
    )
    const shown = () =>
      firefox.page(async () => Object.keys(await browser.notifications.getAll()).length)
    await until('the notification', async () => (await shown()) === 1)
  })

  await check('the model downloads, and searches by meaning', async () => {
    await until('the vectors', async () => (await rows('pins'))[0]?.vectors, 120_000)
    await firefox.open(`${home}popup.html`)
    await firefox.type('//input[@type="search"]', 'something to light my desk')
    await until('a result', async () => /pin found|the nearest/.test(await text()))
  })

  await firefox.show(settings)
  await check('a refused consent keeps the Groq key out', async () => {
    await firefox.type('//input[@name="key"]', 'gsk_test')
    await firefox.click(button('Save the key'))
    await answerPrompt('data collection', 'secondary')
    await shows('Groq needs your permission')
    assert.ok(!(await rows('settings')).some((row) => row.key === 'groqKey'))
  })

  await check('automatic pinning asks for all sites, and saves a page that was read', async () => {
    await firefox.click(button('Turn on'))
    await answerPrompt('all websites', 'primary')
    await shows('Turn off')
    await firefox.open('http://glass.example/marked')
    await until('the mark without a click', async () => (await marked()).length === 1)
    await firefox.open('http://glass.example/article')
    await readPage()
    await sleep(40_000)
    await firefox.show(settings)
    await until('the automatic pin', async () =>
      (await rows('pins')).some((row) => row.source === 'auto'),
    )
  })

  await check('exports', async () => {
    await firefox.click(button('Export'))
    await shows('Saved to your downloads.')
    // The file is there before its content is.
    await until('the pins in the file', () =>
      readdirSync(downloads).some((name) =>
        readFileSync(join(downloads, name), 'utf8').includes('glass.example'),
      ),
    )
  })

  await check('deletes everything, and gives the permissions back', async () => {
    await firefox.click(button('Delete everything'))
    await firefox.click(button('Delete 3 pins'))
    await shows('Everything is deleted.')
    for (const table of ['pins', 'checks', 'visits', 'settings']) {
      assert.deepEqual(await rows(table), [])
    }
    const left = await firefox.page(() => browser.permissions.getAll())
    assert.deepEqual([left.origins, left.data_collection], [[], []])
  })
} finally {
  await firefox.stop()
  site.stop()
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
  } catch (error) {
    console.warn(`${folder} could not be removed`, error) // and must not hide a failed check
  }
}
