<p align="center">
  <img src="docs/screenshots/banner.png" alt="Pin: find the page you half remember. Two real search windows, in light and dark, show saved pages found for the search old window glass." width="100%">
</p>

<p align="center">
  <a href="https://github.com/JaithraSarma/PIN/actions/workflows/ci.yml"><img src="https://github.com/JaithraSarma/PIN/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/Chrome-126%2B-0f4358" alt="Chrome 126 or newer">
  <img src="https://img.shields.io/badge/Firefox-140%2B-0f4358" alt="Firefox 140 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-0f4358" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="#install-from-source">Install</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#what-leaves-your-device">Privacy</a> ·
  <a href="docs/HOW_IT_WORKS.md#limits">Limits</a> ·
  <a href="docs/CONTRIBUTING.md">Contributing</a>
</p>

Pin is a browser extension that saves pages you want to keep and finds them again from what you remember of them. Search for "baking bread" and it finds the page about sourdough. There is no account to make.

<p align="center">
  <img src="docs/screenshots/demo.gif" alt="Demo: a passage on a page about sourdough is selected and pinned, and stays highlighted. Later, a search for baking bread finds that page." width="800">
  <br>
  <sub>Made from screenshots of the real extension and its real search model, on sample pages. Waiting times are shortened.</sub>
</p>

## What it does

- **Search by meaning.** Describe the page in your own words. A small language model runs inside your browser, so your searches are not sent anywhere.
- **Keep the exact passage.** Select text and pin it. Pin keeps several passages of a page and highlights them on the page itself.
- **Watch a page.** Get one notification when a price drops, an item is back in stock, or an event is a day away.
- **Sync, encrypted.** Optional, with your own server. Pins are encrypted on your device before they are uploaded.

## How it works

<p align="center">
  <img src="docs/screenshots/how-it-works.png" alt="In your browser: you pin a page, the search model turns its text into meaning, and the pin is stored in the browser. Your search goes through the same model and returns matching pins. Only if you turn it on: encrypted sync through Supabase, watches that visit a page about once a day, and better titles from Groq with your own key." width="100%">
</p>

1. **Pin a page.** Pin reads its text and stores it in your browser.
2. **The model turns it into numbers** that stand for its meaning. This happens on your computer.
3. **Search.** Pin compares your words, and their meaning, with every saved page.

| Part | Built with |
|---|---|
| Extension | TypeScript, React, WXT, Dexie (IndexedDB) |
| Search | Transformers.js, bge-small-en-v1.5 |
| Web app | Next.js, Tailwind CSS |
| Sync | Supabase (Postgres with row level security), AES-GCM, Argon2id |
| Tests | Vitest, Playwright |

The reasons behind the main choices are in the [decision records](docs/adr).

## Measured, not promised

| What was tested | Result |
|---|---|
| Automated tests, run on every change | 1,050 unit and 33 browser tests |
| Search: the right page is in the first three results | 24 of 28 searches |
| Watches: false alarms, on 42 made-up pairs of pages | 0 |
| Shops where Pin could read the price | 10 of 36 |
| Automatic saving: saved pages worth keeping, hardest test | 14 of 22, below our target of 75% |

Automatic saving is therefore experimental and off by default. The method and every result, including the failed ones, are in [evals](evals/README.md).

## What leaves your device

Nothing about your pins or searches, unless you turn on a feature that needs it. Pin has no usage statistics and no crash reports.

- **Always:** the search model is downloaded once from Hugging Face.
- **If you set a watch:** Pin visits that page about once a day, without cookies.
- **If you add your own Groq key:** part of the text of new pins is sent to Groq for better titles, with personal details filtered out first. No filter finds everything.
- **If you turn on sync:** your email address, and your pins, encrypted with a passphrase that only you know.
- **If you make a pin public:** its title, summary and address.

See [every request in detail](docs/HOW_IT_WORKS.md#what-leaves-your-device) and the [threat model](docs/threat-model.md).

## Install from source

Pin is version 0.1.0 and is not in the browser stores yet.

You need [Git](https://git-scm.com), [Node.js 24](https://nodejs.org) and [pnpm 11](https://pnpm.io/installation). In a terminal, go to the folder that this file is in. Then run:

```sh
pnpm install
pnpm build
```

This builds the extension for both browsers.

### Chrome (126 or newer)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the folder `apps/extension/.output/chrome-mv3`.
3. Pin opens a welcome page. Click the puzzle piece in the toolbar to keep Pin visible.

### Firefox (140 or newer)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and choose `apps/extension/.output/firefox-mv3/manifest.json`.

Firefox removes an add-on loaded this way when it closes, and your pins go with it. Export them first, in Pin's settings. A lasting install needs a version signed by Mozilla, which does not exist yet.

Pin was run in real Firefox 140 and 162 by a script: pinning, search, watches, settings, automatic saving and the consent prompts work. Import, public pages and pinning a selection have not been tried there.

### Web app

The web app shows your pins on a phone or another computer. It cannot save pages or check watches. To try it on your own computer:

```sh
pnpm --filter @pin/web build
pnpm --filter @pin/web start
```

Open <http://localhost:3000>. In this form it has no sync: you import a file that you exported from the extension.

For sync and public pages you need your own Supabase project, and a place to run the web app. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

## Status

Pinning, search and watches have been run in Chromium and Firefox. Pinning selected text, with its highlights, has been tested only in Chromium. Sync has been tested against a stand-in for Supabase, not yet a hosted project, and a real Groq key has not been tried. [Limits](docs/HOW_IT_WORKS.md#limits) lists what Pin cannot do, and [SCOPE.md](SCOPE.md) what it will not do.

## Contributing

[docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) explains the code and the checks. To run your own sync, see [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

## Licence

[MIT](LICENSE). The Atkinson Hyperlegible Next font has its own licence, the [SIL Open Font License](packages/ui/src/fonts/OFL.txt).
