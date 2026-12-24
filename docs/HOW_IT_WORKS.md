# How Pin works, in detail

What Pin decides, what it sends, and where it falls short. The [README](../README.md) has the short version.

## How Pin decides what to save

By default, Pin saves only what you pin.

If you turn on automatic pinning, Pin looks at how you use a page: how long you read, how far you scroll, whether you come back, whether you select or copy text, and what kind of page it is. About 20 such signals are added up to one score. Above a fixed limit, the page is saved. Each saved page lists the reasons, and one click throws it away. The scoring happens on your device. If you sync, the score and the reasons go to the cloud with the pin, encrypted.

Pin never saves a page by itself when it recognises it as mail, banking, health, sign-in, checkout or account pages, or when the page shows a password field. It skips home pages, search results and feeds. It does not run in private windows.

**Automatic pinning is not good enough yet.** Before testing, we set a target: at least 75% of the saved pages should be worth keeping (precision), and at least 65% of the pages worth keeping should be saved (recall). The current version was tested on two sets of browsing sessions that were not used to tune it:

| Test set | Saved pages worth keeping | Worthwhile pages saved | Target met |
|---|---|---|---|
| 100 sessions, used once before with an older version | 83% (25 of 30) | 66% (25 of 38) | Yes |
| 60 sessions, never used before | **64% (14 of 22)** | 67% (14 of 21) | **No** |

The second set is harder. Half of it is people going through many similar pages, such as job ads or products. There, 8 of the 22 pages that Pin saved were not worth keeping.

All these sessions are invented. No real browsing was measured, so the numbers may be better or worse for you. [evals/README.md](../evals/README.md) has the method and every result, including the failed ones.

## What leaves your device

This is every request that Pin makes. There are no usage statistics and no crash reports.

| Who receives it | When | What they get |
|---|---|---|
| Hugging Face (`huggingface.co`, `*.hf.co`) | Once, with your first pin or search | Your IP address. Pin downloads the search model (34 MB). Nothing about your pins or searches is sent |
| A shop you watch | When you start a price or stock watch, then about once a day | Your IP address and which page it is. No cookies |
| Groq (`api.groq.com`) | For each new pin, only if you entered your own Groq key | Your key, your IP address, the site name, and up to 6,000 characters of the page: title, description and text. Email addresses, phone numbers, card numbers, passwords and the details of links are removed first, but no filter finds everything. The page address is not sent. Pages that Pin recognises as private are not sent |
| The Supabase project of your copy of Pin | Only if you sign in for sync | Your email address, your IP address, and your pins, encrypted with a passphrase that only you know. The server also sees how many pins you have, how large they are and when they change |
| Anyone with the link | Only for a pin that you make public | The title, summary and address of that pin, not encrypted |
| Whoever hosts the web app | Only if you use it, or open a public page | Your IP address and which page of the app you open |

A copy built with the steps in the README has no Supabase project, so sync and public pages are off. Pages that you open from Pin load as usual.

In settings you can export everything to one file, or delete everything.

On your own device pins are not encrypted. Someone who can use your browser profile can read them. The [threat model](threat-model.md) says what sync protects, what it does not, and what the server could do to you.

## Limits

- **Highlights come back when Pin may look at the page.** That is when you pin, when you open Pin on that page, and, with automatic pinning on, when you visit it (not when you reload it). They need the text to be there still. They do not appear inside frames, or when the selection ran across text that the page does not let you select. A text that occurs more than once is highlighted at the first place. The page can see which text is highlighted.
- **"Show on page" is up to the browser.** It jumps to the passage and marks it. When it does not find it, for example because the page loads its text later or you selected only part of a word, the page opens at the top.
- **Selected text has a limit** of 20,000 characters for one page. Pin says so when there is no room, and keeps what it has.
- **Automatic pinning** misses its target, as described above.
- **Watches work only while your browser is open.** A check that was missed runs after the next start.
- **Watches work only on some shops.** The page must state its price in a form made for machines, and the shop must answer a background request. In a test of 36 shops, prices were read at 10. Another 16 refused the request, among them Amazon, eBay, Etsy and Walmart. For the rest, see [ADR 0002](adr/0002-watches-run-in-the-extension.md). When a page cannot be watched, Pin says so at once.
- **A watch pings once.** After that it is silent until you start it again.
- **Search by meaning is for English.** Pages in other languages, and very short pages, are mostly found by their words. In a test with 28 searches that were not used to tune it, the right page was among the first three results 24 times. In 7 of those 24, Pin showed it only as a weak match. When no page fitted, Pin still showed something in 17 of 32 searches, usually as a weak match. See [ADR 0007](adr/0007-local-semantic-search.md).
- **Better titles need your own Groq key.** Without one, titles and summaries come from the page itself.
- **Text only.** Pin does not read images, videos or PDF files.
- **A lost passphrase cannot be recovered.** The cloud copy is then lost. The pins on your devices stay.

### Not tested

These have never been tried for real. The code has only been tested against stand-ins:

- a real Groq key
- a hosted Supabase project, including real sign-in emails
- the browsers' own permission prompts: the tests use a build that already has access to all sites
- the web app in Safari on an iPhone or iPad
