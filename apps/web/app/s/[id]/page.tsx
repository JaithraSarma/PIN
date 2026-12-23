import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache, type ReactNode } from 'react'
import { loadShare } from '../../../lib/share'

type Props = PageProps<'/s/[id]'>

const load = cache(loadShare)

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const share = await load((await params).id)
  const robots = { index: false, follow: false }
  if (!share || share === 'failed') return { title: 'Shared page', robots }
  const { summary } = share
  // A stranger wrote it, and alone it would look like a message from Pin.
  const title = `Shared page: ${share.title}`
  const description = summary || `A page on ${new URL(share.url).hostname}`
  return {
    title,
    description,
    robots,
    openGraph: { type: 'article', siteName: 'Shared with Pin', title, description },
    twitter: { card: 'summary', title, description },
  }
}

export default async function Page({ params }: Props) {
  const share = await load((await params).id)
  // Only when it was removed a moment ago. Otherwise proxy.ts has answered already.
  if (!share) notFound()
  if (share === 'failed') {
    return (
      <Frame>
        <h1 className="text-[22px] leading-[29px] font-bold">This page could not be loaded</h1>
        <p className="mt-2">It may still exist. Try again in a minute.</p>
      </Frame>
    )
  }
  const address = new URL(share.url)
  // In https://pin.example@evil.example/ they pose as the site.
  address.username = ''
  address.password = ''
  const { href, host, protocol } = address
  const date = new Date(share.createdAt).toLocaleDateString('en-GB', { dateStyle: 'long' })
  return (
    <Frame>
      <p className="mb-5 text-quiet">
        Shared on {date} by someone who uses Pin. Pin has not checked this text or the site it leads
        to.
      </p>
      <h1 className="text-[22px] leading-[29px] font-bold" dir="auto">
        {share.title}
      </h1>
      {share.summary && (
        <p className="mt-2.5 text-[16px] leading-6" dir="auto">
          {share.summary}
        </p>
      )}
      <p className="mt-5">
        <a href={href} rel="noopener noreferrer nofollow" className="button main-action">
          Open on {host}
        </a>
      </p>
      <p className="mt-2 text-quiet">
        {protocol}
        {'//'}
        <strong className="text-ink">{host}</strong>
        {href.slice(address.origin.length)}
      </p>
    </Frame>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="cloth">
        <div className="page axis tight pt-3 pb-3">
          <p className="side wordmark">Pin</p>
          <p className="leading-8">Shared page</p>
        </div>
      </header>
      <main className="page axis stack pt-7 pb-10">
        <div className="max-w-[62ch]">{children}</div>
      </main>
    </>
  )
}
