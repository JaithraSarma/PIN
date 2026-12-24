# Threat model

Pin keeps everything on your device. This page is about what changes when you turn on sync or share a pin.

## What sync protects

Pins are encrypted on your device with a key that only your passphrase unlocks. The server (Supabase) stores the result. Someone who copies the whole database cannot read your pins unless they guess your passphrase. Each guess is slow and needs 64 MB of memory, but a weak passphrase can still be guessed.

## What the server sees

- Your email address, your IP address, and when you sign in and sync.
- How many pins you have, deleted ones included, and a random id for each.
- The size of each pin and when it last changed. A deleted pin is much smaller, so the server can probably tell that it was deleted.

It does not see titles, text, addresses, watches or your passphrase.

## What a hostile server could still do

- Hold back pins, delete its copies, or send an older copy. Pin does not detect this. A new device may then show an old version, or a pin you had deleted. An old copy does not replace a newer version of the same pin.
- Send back a pin you deleted and then pinned again. The two are merged: the new pin can take over the old one's selected texts and its watch, so a watch that already pinged could ping once more. If the device that made the old pin had its clock set ahead, or if the new pin came from an import, the old pin can replace the new one.
- It cannot read a pin, change one, or forge a deletion. Altered rows fail to decrypt, and Pin reports how many.

## If you lose your passphrase

The cloud copy is lost. Nobody can reset it. Pins on your devices stay, and you can delete the account and start again.

## Shared pins are public

Sharing publishes the title, the summary and the address of a pin, unencrypted. Anyone with the link can read it, and so can the server. Parameters in the address that look like secrets are removed, but this is a guess. A secret in the path, as in `/reset/8f14e45f`, stays. Check the page before you send it.

Deleting the share takes the page down. It does not reach people who already saw it. When you delete a shared pin in the extension, its page is taken down too, as soon as you are online and signed in. Until then it stays public.

## Highlighted pages

When Pin highlights your passages on a page, that page can see that something is highlighted and which text it is, so it can tell that you pinned it. With automatic pinning on, this happens on a visit without a click. Pin gives a page only the texts you pinned from that same address, and the page cannot ask for them.

## What Pin does not protect against

- Someone who can use your unlocked device or browser profile. Pins there are not encrypted, and the sync key and session are stored next to them.
- Malware, or a tampered copy of Pin.
- Text you send to Groq with your own key. Emails, phone numbers, card numbers, passwords and URL parameters are removed first, but no filter finds everything.
