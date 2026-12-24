import { DataLinks } from '@pin/ui/data-links'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Pin keeps, what leaves your device, and how to delete it.',
}

export default function Page() {
  return (
    <>
      <header className="cloth">
        <div className="page axis tight pt-4 pb-4">
          <a href="/" className="side wordmark" aria-label="Pin, back to your pins">
            Pin
          </a>
          <h1 className="text-[20px] leading-8 font-bold">Privacy</h1>
        </div>
      </header>
      <main className="page flex flex-col gap-7 pt-7 pb-4">
        <Part label="In short">
          <p>
            Your pins live in your browser. Pin shows them to nobody else, unless you make one
            public or add a Groq key. With a key, Groq receives part of the text of new pins. There
            is no tracking of any kind. This page covers the browser extension and this web app.
          </p>
        </Part>
        <Part label="What Pin keeps">
          <p>
            For each page you pin: its address, title, summary and text, the texts you selected, and
            when you pinned it. If you turn on automatic pinning, the extension also keeps scores of
            your visits. Pages it does not save are remembered for a week, and only as a code that
            does not show the address. If you delete a page that was pinned automatically, its code
            is kept until you delete everything, so that Pin does not save the page again.
          </p>
          <p>
            Your email address and your sign-in are kept if you sign in, and your Groq key if you
            add one.
          </p>
          <p>All of this is in your browser, on your device.</p>
        </Part>
        <Part label="What leaves your device">
          <ul className="flex list-disc flex-col gap-2 pl-4">
            <li>
              <strong>Sync, if you sign in.</strong> Your pins are encrypted on your device with a
              passphrase that only you know, and stored with Supabase. The server sees your email
              address, your IP address, how many pins you have, how large they are and when they
              change. It cannot read them. If you lose the passphrase, nobody can recover the cloud
              copy.
            </li>
            <li>
              <strong>Public pages, if you make one.</strong> The title, summary and address of that
              pin are stored without encryption. Anyone with the link can read them until you remove
              the page.
            </li>
            <li>
              <strong>Better titles, if you add a Groq key.</strong> The extension sends Groq the
              site name and part of the text of new pins. Emails, phone and card numbers and
              passwords are removed first, but no filter finds everything.
            </li>
            <li>
              <strong>Watches, if you start one.</strong> The extension asks the shop for the page
              about once a day, without your cookies.
            </li>
            <li>
              <strong>The search model.</strong> It is downloaded once from Hugging Face, which sees
              your IP address. Your searches stay on your device.
            </li>
            <li>
              <strong>This web app.</strong> Its host sees your IP address and which page of the app
              you open, as with any website.
            </li>
          </ul>
        </Part>
        <Part label="What Pin does not do">
          <p>
            No cookies, no advertising, no usage statistics, no crash reports. Nothing is sold or
            passed on.
          </p>
        </Part>
        <Part label="How to delete it">
          <p>
            <a href="/settings#delete">Delete everything</a> is in the settings of the extension and
            of this app. "Delete everywhere" removes your account, the encrypted copy and your
            public pages from the server at once. Then do the same in each browser that has your
            pins, because deleting the account does not empty the others.
          </p>
          <p>
            Before that, you can <a href="/settings#export">export</a> all pins as one file.
          </p>
        </Part>
      </main>
      <DataLinks settingsUrl="/settings" />
    </>
  )
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="axis stack">
      <h2 className="side text-[14.5px] font-bold text-ink">{label}</h2>
      <div className="flex max-w-[62ch] flex-col gap-2">{children}</div>
    </section>
  )
}
