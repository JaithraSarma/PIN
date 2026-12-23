import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'wxt'

// Playwright cannot click the toolbar button, which is what grants activeTab.
const e2e = process.env.PIN_E2E === '1'

// ONNX Runtime is a dependency of transformers.js, not ours, so it is found from there.
const require = createRequire(import.meta.url)
const onnxDist = dirname(
  createRequire(require.resolve('@huggingface/transformers')).resolve('onnxruntime-web'),
)

const wasmFile = 'ort-wasm-simd-threaded.wasm'

/**
 * Removes the two fallback locations of the WebAssembly file, neither of which is used because
 * embedder.ts gives the address. Vite would copy the first into background.js as 38 MB of base64.
 * The second is a CDN, and a store reviewer should not have to work out that it is never reached.
 */
const bundledOnnx = {
  name: 'bundled-onnx',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    const fallback = id.includes('ort.wasm.bundle.min.mjs')
      ? `new URL("${wasmFile}",import.meta.url).href`
      : id.includes('transformers.web.js')
        ? // biome-ignore lint/suspicious/noTemplateCurlyInString: this is their source text.
          '`https://cdn.jsdelivr.net/npm/onnxruntime-web@${ONNX_ENV.versions.web}/dist/`'
        : null
    if (!fallback) return
    if (!code.includes(fallback))
      throw new Error(`${id} has changed. Check where it loads WASM from.`)
    return { code: code.replaceAll(fallback, '""'), map: null }
  },
}

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  manifestVersion: 3,
  outDirTemplate: `{{browser}}-mv{{manifestVersion}}{{modeSuffix}}${e2e ? '-e2e' : ''}`,
  vite: () => ({
    plugins: [tailwindcss(), bundledOnnx],
    // transformers.js asks for the WebGPU build, which is twice the size and loads its glue code
    // with a dynamic import. This one is CPU only and has the glue code inside.
    resolve: { alias: { 'onnxruntime-web/webgpu': join(onnxDist, 'ort.wasm.bundle.min.mjs') } },
  }),
  hooks: {
    // Types the path for getURL, then copies the file.
    'prepare:publicPaths': (_wxt, paths) => {
      paths.push(wasmFile)
    },
    'build:publicAssets': (_wxt, files) => {
      files.push({ absoluteSrc: join(onnxDist, wasmFile), relativeDest: wasmFile })
    },
  },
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
