# 0002: Run watches in the extension

Status: accepted, 2026-12-23

## Context

The blueprint checks watched pages from a server: Cloudflare Cron, Playwright on Fly, and Web Push. That needs the page address in plain text, an account, and a paid machine. Shops also block datacentre addresses more often than home ones.

## Decision

The browser checks its own watches, with an alarm and `fetch`.

- Each check asks for the page as a stranger would: no cookies, no referrer. The baseline comes from the same kind of request when the watch is armed, because a member price from the open tab would later look like a change.
- Only the device that armed a watch checks it, at most once a day, at most ten pages a run.
- A watch is marked fired in the database before the notification is shown. If the browser stops in between, the ping is lost. That is better than sending it twice.
- A price counts only when the page is clear about it. Ranges, "from" prices, several variants with different prices, a changed currency, a different product or a drop over 90% never fire.
- Text beside an amount is only accepted if every word of it is understood. Deposits, instalments, unit prices, delivery and member prices have too many names to list, so an unknown word means no price. In markup, any stated condition does the same.
- Prices come from JSON-LD, then microdata, then product meta tags. Sources are combined only when they name the same product. A page with none of these is used only if every amount around its single heading is the same full price and it has a buy button.
- Pages over 5 MB, 30,000 tags or 100,000 markup characters are refused, because the HTML parser slows down with the square of the nesting depth.

There are no per-shop templates. The blueprint asked for the top 50 shops. On 2026-12-23 one request was sent to a product page at each of 36 shop sites, with no attempt to get past a block. The general rules handled every shop page that loaded except Bandcamp, so templates would have added almost nothing:

- Price read: Adafruit, GOG, IKEA, itch.io, Nintendo, PlayStation Store, SparkFun, Steam, The Pi Hut, Thomann.
- Correctly no price: Apple (AirPods 5, two versions at different prices).
- Not supported: Bandcamp, which nests several releases with different prices in an album.
- Refused the request: Amazon (de, co.uk), Argos, B&H, Bookshop.org, Coolblue, Decathlon, Digi-Key, Discogs, eBay, Etsy, Kobo, LEGO, Newegg, Walmart, Waterstones.
- Not tested, because the page was missing, redirected or timed out: AbeBooks, Allbirds, Alternate, Best Buy, Humble, Overclockers, Target, Uniqlo.

These requests came from a command-line client. A browser may be treated better or worse.

## Consequences

- Nothing is checked while the browser is closed. Overdue checks run at the next start.
- Shops that refuse background requests cannot be watched. Arming fails with a reason instead of a watch that never fires.
- Pages that need JavaScript to show a price cannot be watched.
- A changed shop page can stop a watch from working. After 14 failed checks in a row the pin says so.
