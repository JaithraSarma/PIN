import { readCloudConfig } from '../lib/config'
import { RecallPage } from './recall-page'

export default function Page() {
  return <RecallPage config={readCloudConfig()} />
}
