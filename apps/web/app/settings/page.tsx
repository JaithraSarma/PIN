import type { Metadata } from 'next'
import { readCloudConfig } from '../../lib/config'
import { SettingsPage } from './settings-page'

export const metadata: Metadata = { title: 'Settings' }

export default function Page() {
  return <SettingsPage config={readCloudConfig()} />
}
