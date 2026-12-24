# Store listing

Text for the Chrome Web Store and Firefox Add-ons (AMO). Nothing has been submitted. The names of the form fields may have changed by the time you fill them in.

## Name

Pin

## Short description

Taken from the manifest:

> Save pages worth remembering and find them again. Your pins stay in your browser.

## Description

> Pin saves web pages you want to remember, and finds them again from what you remember of them.
>
> Right-click a page and choose "Pin this page", or select a passage and pin that. You can pin several passages of one page, and Pin highlights them there. Later, search for what it was about. You do not need the exact words: a small language model inside your browser looks for pages with a similar meaning. It is made for English. Pages in other languages are mostly found by their words.
>
> Pin can also watch a page and tell you, once, when a price drops, when something is back in stock, or when an event is a day away. Watches run while your browser is open. They work on shops that publish their prices in a form made for machines. Many large shops do not allow it, and then Pin says so.
>
> Automatic pinning is off unless you turn it on. It is experimental. In our hardest test, with made-up browsing sessions, 8 of the 22 pages it saved were not worth keeping.
>
> Your pins stay in your browser. No account is needed. There are no usage statistics. The settings list every request that Pin makes and who receives it.
>
> Pin reads text only, not images.

If the published build has sync, add:

> With an account, you can keep the same pins on several devices. They are encrypted with a passphrase that only you know, before they leave your device. If you lose the passphrase, the copy in the cloud cannot be recovered.

## Single purpose

> Save web pages that the user wants to remember, and find them again.

## Why each permission is needed

| Permission | Reason |
|---|---|
| `activeTab` | To read the page in front of the user at the moment they pin it, and to highlight the passages they pinned from it when they open Pin there. |
| `scripting` | To run the script that reads the page being pinned, and to highlight pinned passages on their page. Also to add the script for automatic pinning when the user turns that on, and to remove it when they turn it off. |
| `contextMenus` | For the menu entries "Pin this page" and "Pin selection". |
| `alarms` | To check watches about once a day, to sync, and to finish work that was cut off when the browser stopped the background. |
| `notifications` | To show one notification when something that the user watches has changed. It never says what changed. |
| `unlimitedStorage` | Pins are stored only in the browser. Without this the browser may delete them when space runs low. |
| Access to a site (optional) | Asked for when the user starts a price or stock watch, for that one site. Pin needs it to load the page again later. |
| Access to all sites (optional) | Asked for only when the user turns on automatic pinning. Pin needs it to see how long a page is read, on any site. It is off by default. |

**Remote code:** none. All scripts and the WebAssembly file are in the package. Pin downloads one data file set, the weights of the search model, from Hugging Face at a fixed version.

## Data use

These are suggested answers. You are the one who confirms them.

For Chrome, "collect" includes sending data off the device, so declare what the optional parts send:

| Category | Why |
|---|---|
| Personally identifiable information | The email address, for sync |
| Authentication information | The sign-in code, and the user's own Groq key |
| Web history | The site name goes to Groq. The addresses of pins go to sync, encrypted. The address of a public page is sent as plain text |
| User activity | Why a page was pinned automatically, in sync, encrypted |
| Website content | Text of pinned pages: to Groq with some personal details removed, and to sync, encrypted. Title and summary of public pages, as plain text |

Leave out what the published build cannot do. Without sync, the email address, the sign-in code and user activity do not apply.

Pin does not sell data, does not use it for anything but its single purpose, and does not use it to judge creditworthiness.

For Firefox, the manifest declares that no data is required, and lists the optional kinds. [ADR 0006](adr/0006-permissions.md) has the table.

## Privacy policy

Use the address of `/privacy` on your web app. It is written in plain words and covers the extension too. Add who runs Pin and how to reach them first.

## Notes for Firefox reviewers

> The code is built with WXT and Vite, and is minified. To build it from the source archive you need Node.js 24 and pnpm 11:
>
> `pnpm install --frozen-lockfile`
>
> `pnpm --filter @pin/extension exec wxt build -b firefox`
>
> The result is in `apps/extension/.output/firefox-mv3`. `ort-wasm-simd-threaded.wasm` comes unchanged from the npm package `onnxruntime-web`.

If the build has sync, also give the reviewers the three lines of `apps/extension/.env`. They are not in the archive, and without them the result differs.

## Pictures

In `docs/screenshots`: `popup.png`, `popup-dark.png`, `detail.png`, `settings.png` and `onboarding.png`. The stores ask for certain sizes. For Chrome that is 1280 x 800 or 640 x 400, so new ones are needed.
