import { browser } from 'wxt/browser'
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'
import { watchPage } from './watch-page'

export default defineUnlistedScript(() => {
  // The manifest keeps Pin out of private windows already. This does not depend on it.
  if (!browser.extension.inIncognitoContext) watchPage()
})
