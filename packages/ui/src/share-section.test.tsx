// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ShareSection } from './share-section.tsx'
import { pin } from './testing.ts'

afterEach(cleanup)

it('takes a public page down only after a second yes, and keeps the focus', async () => {
  const user = userEvent.setup()
  const unshare = vi.fn(async () => ({ ok: true as const }))
  const sharing = { state: 'ready' as const, share: vi.fn(), unshare }
  const section = (shareId: string | null) => (
    <ShareSection
      pin={pin({ id: 'lamp', shareId })}
      sharing={sharing}
      settingsUrl="/options.html"
    />
  )
  const { rerender } = render(section('s1'))
  await user.click(screen.getByRole('button', { name: 'Remove the public page' }))
  expect(unshare).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Remove it' }))
  expect(unshare).toHaveBeenCalledExactlyOnceWith('lamp')
  expect(await screen.findByText('The public page is gone.')).toBeTruthy()

  rerender(section(null))
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Share' })),
  )
})
