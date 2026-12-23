/** On every page: the way to take everything out, and the way to delete it. */
export function DataLinks({
  settingsUrl,
  inSettings = false,
}: {
  settingsUrl: string
  inSettings?: boolean
}) {
  const target = inSettings ? undefined : '_blank'
  return (
    <footer className={`page axis pt-4 pb-5 text-[13.5px] ${inSettings ? 'stack' : ''}`}>
      <nav aria-label="Your data" className="flex flex-wrap gap-x-5 gap-y-2">
        {!inSettings && (
          <a href={settingsUrl} target={target}>
            Settings
          </a>
        )}
        <a href={`${settingsUrl}#export`} target={target}>
          Export
        </a>
        <a href={`${settingsUrl}#delete`} target={target}>
          Delete everything
        </a>
      </nav>
    </footer>
  )
}
