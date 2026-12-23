import type { Metadata, Viewport } from 'next'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import './globals.css'

export const metadata: Metadata = {
  title: { default: 'Pin', template: '%s | Pin' },
  description: 'Find the pages you pinned, on any device.',
  appleWebApp: { title: 'Pin', capable: true },
  formatDetection: { telephone: false, email: false, address: false },
}

export const viewport: Viewport = { themeColor: '#0f4358', colorScheme: 'light dark' }

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every request gets its own nonce, so no page can be rendered ahead of time.
  await connection()
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <div className="grow">{children}</div>
        <nav aria-label="About Pin" className="page axis stack pb-5 text-[13.5px]">
          <p>
            Your pins are kept in your browser. If you sync, the cloud copy is encrypted.{' '}
            <a href="/privacy">Privacy</a>
          </p>
        </nav>
      </body>
    </html>
  )
}
