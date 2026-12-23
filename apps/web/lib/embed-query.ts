import type { Embed } from '@pin/core/search/embed'

let embed: Embed | null = null

/** The first call downloads the model. Null when that fails, and then keywords are all there is. */
export async function embedQuery(query: string): Promise<Int8Array | null> {
  try {
    // Loaded when needed, because it is half of the app's code.
    const { createEmbed } = await import('@pin/core/search/embed')
    // next.config.ts says which file this is.
    embed ??= createEmbed(new URL('onnx-wasm', import.meta.url).href)
    return await embed([query], 'query')
  } catch (error) {
    console.warn('The search model is not available', error)
    return null
  }
}
