import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

type Preferences = Record<string, string | number | boolean>
type Waiting = PromiseWithResolvers<unknown> & { name: string }

export async function until<T>(what: string, check: () => T | Promise<T>, ms = 20_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await check()
    if (value) return value as NonNullable<T>
    await sleep(200)
  }
  throw new Error(`Timed out: ${what}`)
}

/**
 * Firefox over its own Marionette protocol. Playwright cannot load an extension in Firefox, and this
 * also reaches the browser's windows, where the toolbar button and the permission prompts are.
 */
export class Firefox {
  readonly #process: ChildProcess
  readonly #socket: Socket
  readonly #waiting = new Map<number, Waiting>()
  #received = Buffer.alloc(0)
  #lastId = 0

  private constructor(process: ChildProcess, port: number) {
    this.#process = process
    this.#socket = connect(port, '127.0.0.1')
    this.#socket.on('data', (data) => this.#read(data))
    this.#socket.on('error', (error) => {
      for (const { reject } of this.#waiting.values()) reject(error)
    })
  }

  static async start(binary: string, profile: string, more: Preferences): Promise<Firefox> {
    const preferences: Preferences = {
      'marionette.port': 0,
      'browser.aboutwelcome.enabled': false,
      'browser.shell.checkDefaultBrowser': false,
      'dom.security.https_first': false,
      ...more,
    }
    const lines = Object.entries(preferences).map(
      ([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`,
    )
    writeFileSync(join(profile, 'user.js'), lines.join(''))
    const flags = ['--headless', '--no-remote', '--marionette', '--remote-allow-system-access']
    const process_ = spawn(binary, [...flags, '--profile', profile], {
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
      stdio: 'ignore',
    })
    const portFile = join(profile, 'MarionetteActivePort')
    const port = await until(
      'Firefox starts',
      () => existsSync(portFile) && readFileSync(portFile, 'utf8'),
      60_000,
    )
    const firefox = new Firefox(process_, Number(port))
    await firefox.send('WebDriver:NewSession', {})
    return firefox
  }

  /** Every message is its length, a colon and JSON. */
  #read(data: Buffer): void {
    this.#received = Buffer.concat([this.#received, data])
    for (;;) {
      const colon = this.#received.indexOf(':')
      const end = colon + 1 + Number(this.#received.subarray(0, Math.max(colon, 0)))
      if (colon < 0 || this.#received.length < end) return
      const message = JSON.parse(this.#received.subarray(colon + 1, end).toString())
      this.#received = this.#received.subarray(end)
      if (!Array.isArray(message)) continue // the greeting
      const [, id, error, result] = message
      const waiting = this.#waiting.get(id)
      this.#waiting.delete(id)
      if (error) waiting?.reject(new Error(`${waiting.name}: ${error.message}`))
      else waiting?.resolve(result && 'value' in result ? result.value : result)
    }
  }

  send(name: string, parameters: object): Promise<unknown> {
    const id = ++this.#lastId
    const body = JSON.stringify([0, id, name, parameters])
    this.#socket.write(`${Buffer.byteLength(body)}:${body}`)
    const waiting = { ...Promise.withResolvers<unknown>(), name }
    this.#waiting.set(id, waiting)
    return waiting.promise
  }

  /** Runs in the current tab. */
  page<T, A extends unknown[]>(run: (...args: A) => T, ...args: A): Promise<Awaited<T>> {
    const script = `return (${run}).apply(null, arguments)`
    return this.send('WebDriver:ExecuteScript', { script, args, sandbox: null }) as Promise<
      Awaited<T>
    >
  }

  /** Runs `work` on the browser's own window instead of the tab. */
  async #inBrowser<T>(work: () => Promise<T>): Promise<T> {
    await this.send('Marionette:SetContext', { value: 'chrome' })
    try {
      return await work()
    } finally {
      await this.send('Marionette:SetContext', { value: 'content' })
    }
  }

  /** The body of a function, with the browser's own rights. */
  browser<T>(script: string, ...args: unknown[]): Promise<T> {
    return this.#inBrowser(
      () => this.send('WebDriver:ExecuteScript', { script, args, sandbox: 'system' }) as Promise<T>,
    )
  }

  async open(url: string): Promise<string> {
    const { handle } = (await this.send('WebDriver:NewWindow', { type: 'tab' })) as {
      handle: string
    }
    await this.show(handle)
    await this.send('WebDriver:Navigate', { url })
    return handle
  }

  show(handle: string): Promise<unknown> {
    return this.send('WebDriver:SwitchToWindow', { handle, focus: true })
  }

  /** Waits for the element, which React may not have made yet. */
  async #find(xpath: string): Promise<unknown> {
    const parameters = { using: 'xpath', value: xpath }
    const found = await until(xpath, () =>
      this.send('WebDriver:FindElement', parameters).catch(() => null),
    )
    return Object.values(found)[0]
  }

  async click(xpath: string): Promise<void> {
    await this.send('WebDriver:ElementClick', { id: await this.#find(xpath) })
  }

  clickInBrowser(xpath: string): Promise<void> {
    return this.#inBrowser(() => this.click(xpath))
  }

  async type(xpath: string, text: string): Promise<void> {
    await this.send('WebDriver:ElementSendKeys', { id: await this.#find(xpath), text })
  }

  perform(...actions: object[]): Promise<unknown> {
    return this.send('WebDriver:PerformActions', { actions })
  }

  async stop(): Promise<void> {
    const exited = new Promise((resolve) => this.#process.once('exit', resolve))
    this.send('Marionette:Quit', { flags: ['eForceQuit'] }).catch(() => {}) // the answer may not come
    await Promise.race([exited, sleep(15_000)])
    this.#process.kill()
    this.#socket.destroy()
  }
}
