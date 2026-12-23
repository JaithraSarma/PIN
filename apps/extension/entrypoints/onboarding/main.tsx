import { Onboarding } from '@pin/ui/onboarding'
import { startCapture, stopCapture } from '../../utils/client'
import { mount } from '../../utils/mount'

mount(() => (
  <Onboarding settingsUrl="/options.html" startCapture={startCapture} stopCapture={stopCapture} />
))
