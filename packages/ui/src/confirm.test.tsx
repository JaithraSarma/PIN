// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Confirm } from './confirm.tsx'

afterEach(cleanup)

const confirm = (run: () => void, busy: boolean) => (
  <Confirm
    label="Delete"
    question="Delete this? It cannot be undone."
    choices={[{ label: 'Yes', run }]}
    keep="Keep it"
    busy={busy}
  />
)

it('describes the group by its question', async () => {
  const user = userEvent.setup()
  render(confirm(vi.fn(), false))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  const described = screen.getByRole('group', { name: 'Delete' }).getAttribute('aria-describedby')
  expect(document.getElementById(described ?? '')?.textContent).toBe(
    'Delete this? It cannot be undone.',
  )
})

it('takes no answer while something else is running', async () => {
  const user = userEvent.setup()
  const run = vi.fn()
  const { rerender } = render(confirm(run, true))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(screen.queryByRole('group')).toBeNull()

  rerender(confirm(run, false))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  rerender(confirm(run, true))
  const yes = screen.getByRole('button', { name: 'Yes' })
  expect(yes.getAttribute('aria-disabled')).toBe('true')
  await user.click(yes)
  expect(run).not.toHaveBeenCalled()
  expect(screen.getByRole('group')).toBeTruthy()
})
