# 0002: Run watches in the extension

Status: accepted, 2026-12-23

## Context

The blueprint checks watched pages from a server: Cloudflare Cron, Playwright on Fly, and Web Push. That needs the page address in plain text, an account, and a paid machine. Shops also block datacentre addresses more often than home ones.

## Decision

The browser checks its own watches, with an alarm and `fetch`.

- Each check asks for the page as a stranger would: no cookies, no referrer. The baseline comes from the same kind of request when the watch is armed, because a member price from the open tab would later look like a change.
- Only the device that armed a watch checks it, at most once a day, at most ten pages a run.
- A watch is marked fired in the database before the notification is shown. If the browser stops in between, the ping is lost. That is better than sending it twice.
- Prices, stock and SKUs come only from markup made for machines: JSON-LD, then microdata, then product meta tags. The first kind that has an offer for the product is used alone; fields are never combined. Visible text is not read. An earlier version did, guarded by lists of words, and review kept finding layouts that fooled it. A wrong ping uses up the only one a watch has, while a missed one costs little.
- Arming stores the kind of markup, the host and the terms of the offer on the device. The terms are every field of the offer, and of the product or offer around it, except those that move by nature: prices, dates, stock, ratings and delivery. A later read counts only if all of these are the same, along with the currency and the product: its SKU, or its exact name when either side has no SKU. Anything else is a failed check, never a ping.
- If the address names a variant, only that variant's offer counts. Otherwise all offers must have one price. A range has no price.
- An offer is skipped if the standard fields say it is not the normal price: second-hand, leased, for members, per unit or period, a part payment, or not yet valid. A past end date is ignored, because many shops leave an old one in place. A price without tax is fine, because a change of tax changes the terms.
- A drop over 90% never fires.
- Pages over 5 MB, 30,000 tags or 100,000 markup characters are refused, because the HTML parser slows down with the square of the nesting depth.

There are no per-shop templates. The blueprint asked for the top 50 shops. On 2026-12-23 one request was sent to a product page at each of 36 shop sites, with no attempt to get past a block. The general rules handled every shop page that loaded except Bandcamp, so templates would have added almost nothing. The saved pages were read again after visible text was dropped, with the same prices:

- Price read: Adafruit, GOG, IKEA, itch.io, Nintendo, PlayStation Store, SparkFun, Steam, The Pi Hut, Thomann.
- Correctly no price: Apple (AirPods 5, two versions at different prices).
- Not supported: Bandcamp, which nests several releases with different prices in an album.
- Refused the request: Amazon (de, co.uk), Argos, B&H, Bookshop.org, Coolblue, Decathlon, Digi-Key, Discogs, eBay, Etsy, Kobo, LEGO, Newegg, Walmart, Waterstones.
- Not tested, because the page was missing, redirected or timed out: AbeBooks, Allbirds, Alternate, Best Buy, Humble, Overclockers, Target, Uniqlo.

These requests came from a command-line client. A browser may be treated better or worse.

PIN.md 5.2 also lists watches for a new version and for an author's new post. The plan left them out, and no reason was recorded.

## Consequences

- Nothing is checked while the browser is closed. Overdue checks run at the next start.
- Shops that refuse background requests cannot be watched. Arming fails with a reason instead of a watch that never fires.
- Pages that need JavaScript to show a price, or that have no such markup, cannot be watched.
- A shop that renames a product without a SKU, or changes its markup, stops the watch from working. So does a misleading price in the markup itself, such as a deposit given as the price: Pin trusts it.
- A changed shop page can stop a watch from working. After 14 failed checks in a row the pin says so.
