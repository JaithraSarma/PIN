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

- Hold back pins, delete them, or give a device an older copy. Pin does not detect this. The pins on your devices are not affected by missing rows.
- It cannot read a pin, change one, or forge a deletion. Altered rows fail to decrypt, and Pin reports how many.

## If you lose your passphrase

The cloud copy is lost. Nobody can reset it. Pins on your devices stay, and you can delete the account and start again.

## Shared pins are public

Sharing publishes the title, the summary and the address of a pin, unencrypted. Anyone with the link can read it, and so can the server. Parts of the address that look like secrets are removed, but this is a guess, so check the page before you send it. Deleting the share removes it from the server, not from people who already saw it.

## What Pin does not protect against

- Someone who can use your unlocked device or browser profile. Pins there are not encrypted, and the sync key and session are stored next to them.
- Malware, or a tampered copy of Pin.
- Text you send to Groq with your own key. Emails, phone numbers, card numbers, passwords and URL parameters are removed first, but no filter finds everything.
