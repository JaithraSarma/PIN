import { readPublicPage } from '@pin/core/cloud'
import { readCloudConfig } from './config'

/** For the server. Null when there is no such page. Whoever wrote what is in it may mean harm. */
export async function loadShare(id: string) {
  const config = readCloudConfig()
  if (!config) return null
  try {
    return await readPublicPage(config, id)
  } catch (error) {
    console.error('A public page could not be loaded', error)
    return 'failed'
  }
}
