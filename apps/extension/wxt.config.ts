import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'wxt'

// Playwright cannot click the toolbar button, which is what grants activeTab.
const e2e = process.env.PIN_E2E === '1'

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  manifestVersion: 3,
  outDirTemplate: `{{browser}}-mv{{manifestVersion}}{{modeSuffix}}${e2e ? '-e2e' : ''}`,
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: ({ browser }) => ({
    name: 'Pin',
    description:
      'Save pages worth remembering and find them again. Your pins stay in your browser.',
    permissions: ['activeTab', 'contextMenus', 'scripting', 'unlimitedStorage'],
    ...(e2e && { host_permissions: ['<all_urls>'] }),
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'pin@pin-memory.local',
          // The first version that understands data_collection_permissions.
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
  zip: {
    name: 'pin',
    // Firefox review rebuilds from source, which needs the whole workspace.
    sourcesRoot: '../..',
    excludeSources: [
      'PIN.md',
      'PIN_PROMPT.md',
      'docs/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
      'evals/**',
      'supabase/**',
      'apps/web/{app,public}/**',
    ],
  },
})
