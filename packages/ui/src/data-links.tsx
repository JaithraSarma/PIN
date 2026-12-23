/**
 * On every page: the way to take everything out, and the way to delete it. Links to settings open in
 * the same tab. Where that is wrong, as in the popup, the page has a `<base target>`.
 */
export function DataLinks({
  settingsUrl,
  inSettings = false,
}: {
  settingsUrl: string
  inSettings?: boolean
}) {
  return (
    <footer className={`page axis pt-4 pb-5 text-[13.5px] ${inSettings ? 'stack' : ''}`}>
      <nav aria-label="Your data" className="flex flex-wrap gap-x-5 gap-y-2">
        {!inSettings && <a href={settingsUrl}>Settings</a>}
        <a href={`${settingsUrl}#export`}>Export</a>
        <a href={`${settingsUrl}#delete`}>Delete everything</a>
      </nav>
    </footer>
  )
}
