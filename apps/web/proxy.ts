import { type NextRequest, NextResponse } from 'next/server'
import { readCloudConfig } from './lib/config'
import { loadShare } from './lib/share'

const isDevelopment = process.env.NODE_ENV === 'development'

function contentSecurityPolicy(nonce: string): string {
  const cloud = readCloudConfig()
  return [
    "default-src 'none'",
    // WebAssembly is for the search model and for turning a passphrase into a key.
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDevelopment ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    // Hugging Face has the search model, and sends its large file from storage hosts of its own.
    `connect-src 'self' ${cloud ? `${new URL(cloud.supabaseUrl).origin} ` : ''}https://huggingface.co https://*.hf.co`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

export async function proxy(request: NextRequest) {
  // Next.js finds the nonce in this header and puts it on its own scripts.
  const policy = contentSecurityPolicy(Buffer.from(crypto.randomUUID()).toString('base64'))
  const headers = new Headers(request.headers)
  headers.set('Content-Security-Policy', policy)
  const init = { request: { headers } }
  // notFound() in the page itself would answer with an empty document that needs a script.
  const [, shareId] = /^\/s\/([^/]+)$/.exec(request.nextUrl.pathname) ?? []
  const isMissing = shareId !== undefined && (await loadShare(shareId)) === null
  const response = isMissing
    ? NextResponse.rewrite(new URL('/no-such-page', request.url), init)
    : NextResponse.next(init)
  response.headers.set('Content-Security-Policy', policy)
  return response
}

// Leaves out the files of the app by name, so that no page escapes the policy.
export const config = {
  matcher:
    '/((?!_next/static/|(?:sw\\.js|manifest\\.webmanifest|(?:apple-)?icon\\.png|icon-(?:192|512|maskable-512)\\.png)$).*)',
}
