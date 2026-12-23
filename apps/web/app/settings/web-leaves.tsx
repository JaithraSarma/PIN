import { Item } from '@pin/ui/leaves'

/** Every request that the web app makes, with who receives it. Keep it complete. */
export function WebLeaves({
  syncHost,
  isSignedIn,
}: {
  syncHost: string | null
  isSignedIn: boolean
}) {
  return (
    <>
      <p>
        Your pins live in this browser. This is every request the web app makes, and who receives
        it.
      </p>
      <dl className="mt-3 flex flex-col gap-3.5">
        <Item to={location.host} now="When you open Pin with a connection">
          Sends you the app. It sees your IP address and which page of the app you open. It passes
          public pages on to whoever opens their link. It never receives your other pins.
        </Item>
        <Item to="huggingface.co" now="Once, with your first search after your pins arrive">
          Sends you the search model, 34 MB. Hugging Face sees your IP address, and nothing about
          your pins or your search.
        </Item>
        {syncHost ? (
          <>
            <Item
              to={syncHost}
              now={isSignedIn ? 'On: you are signed in' : 'Off: you are not signed in'}
            >
              Sign-in sends your email address. Sync sends your pins, encrypted with your
              passphrase. The server sees your IP address, how many pins you have, how large they
              are and when they change. It cannot read them.
            </Item>
            <Item to="Public pages" now="Only for pins you make public">
              The title, summary and address of that pin, readable by anyone with the link.
            </Item>
          </>
        ) : (
          <Item to="Sync, public pages" now="Not in this copy of Pin">
            Nothing is sent.
          </Item>
        )}
      </dl>
      <p className="mt-3.5">
        Nothing else. No cookies, no usage statistics, no crash reports. Pages you open from Pin
        load as usual.
      </p>
    </>
  )
}
