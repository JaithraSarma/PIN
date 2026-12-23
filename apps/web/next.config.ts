import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import type { NextConfig } from 'next'

// ONNX Runtime is a dependency of transformers.js, not ours, so it is found from there.
const fromCore = createRequire(createRequire(import.meta.url).resolve('@pin/core/types'))
const onnxDist = dirname(
  createRequire(fromCore.resolve('@huggingface/transformers')).resolve('onnxruntime-web'),
)
const onnx = (file: string) =>
  `./${relative(import.meta.dirname, join(onnxDist, file)).replaceAll('\\', '/')}`

// In the environment, because the build loads this file again in its worker processes.
process.env.PIN_BUILD_ID ??= randomUUID()

const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]

const config: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  transpilePackages: ['@pin/core', '@pin/ui'],
  // The service worker keeps one cache for each build.
  env: { PIN_BUILD_ID: process.env.PIN_BUILD_ID },
  // Metadata is always in the head, also for readers without JavaScript.
  htmlLimitedBots: /.*/,
  turbopack: {
    root: join(import.meta.dirname, '../..'),
    resolveAlias: {
      // transformers.js asks for the WebGPU build, which is twice the size and loads its glue code
      // with a dynamic import. This one is CPU only and has the glue code inside.
      'onnxruntime-web/webgpu': onnx('ort.wasm.bundle.min.mjs'),
      'onnx-wasm': onnx('ort-wasm-simd-threaded.wasm'),
    },
  },
  headers: async () => [{ source: '/:path*', headers: securityHeaders }],
}

export default config
