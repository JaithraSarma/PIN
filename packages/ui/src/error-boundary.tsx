import { Component, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}
interface State {
  error: Error | null
}

/** Goes around every surface. A database that does not open is thrown while rendering. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="page axis py-6">
        <h1 className="text-[20px] leading-7 font-bold">Pin could not open your pins</h1>
        <p className="mt-2">
          They have not been deleted. Close other Pin tabs and try again. If that does not help,
          restart the browser and check that your disk is not full.
        </p>
        <p className="mt-4">
          <button type="button" className="button main-action" onClick={() => location.reload()}>
            Try again
          </button>
        </p>
        <h2 className="side mt-5">Technical reason</h2>
        <p className="mt-5">
          {error.name}: {error.message.split('\n')[0]}
        </p>
      </main>
    )
  }
}
