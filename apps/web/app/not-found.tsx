import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Not found' }

export default function NotFound() {
  return (
    <main className="page axis stack py-8">
      <div className="max-w-[62ch]">
        <h1 className="text-[22px] leading-[29px] font-bold">There is no page here</h1>
        <p className="mt-2">
          If someone sent you this link, the page may have been removed. If you typed the address,
          check it.
        </p>
        <p className="mt-4">
          <a href="/">Open Pin</a>
        </p>
      </div>
    </main>
  )
}
