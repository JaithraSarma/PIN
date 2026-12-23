import { extractPage } from '@pin/core/extract'
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'

export default defineUnlistedScript({
  // Without a global, executeScript does not receive the return value.
  globalName: true,
  main: () => extractPage(document, location.href),
})
