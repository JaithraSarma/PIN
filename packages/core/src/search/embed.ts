import { env, type FeatureExtractionPipeline, pipeline } from '@huggingface/transformers'
import { EMBEDDING_DIM } from '../types.ts'
import { toInt8 } from './vectors.ts'

const MODEL = 'Xenova/bge-small-en-v1.5'
const REVISION = 'ea104dacec62c0de699686887e3f920caeb4f3e3'
// The model was trained with this in front of queries, and nothing in front of passages.
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: '

/** Returns one vector per text, end to end, in the format of `Pin.vectors`. */
export type Embed = (texts: string[], kind: 'query' | 'passage') => Promise<Int8Array>

/**
 * The model is downloaded on first use and then kept in Cache Storage. `wasmUrl` is the app's own
 * copy of ort-wasm-simd-threaded.wasm; without it the runtime would come from a CDN.
 */
export function createEmbed(wasmUrl: string): Embed {
  let model: Promise<FeatureExtractionPipeline> | null = null

  function load(): Promise<FeatureExtractionPipeline> {
    const { wasm } = env.backends.onnx
    if (!wasm) throw new Error('ONNX Runtime has no WebAssembly backend')
    wasm.wasmPaths = { wasm: wasmUrl }
    // More threads need a dynamic import, which service workers forbid.
    wasm.numThreads = 1
    env.allowLocalModels = false
    // Set here because pipeline() looks for some files on the main branch even when given a revision,
    // which would also contact Hugging Face at every start instead of using the cache.
    env.remotePathTemplate = `{model}/resolve/${REVISION}/`
    return pipeline('feature-extraction', MODEL, { dtype: 'q8', device: 'wasm' })
  }

  return async (texts, kind) => {
    model ??= load().catch((error) => {
      model = null // so that the next call tries again
      throw error
    })
    const extract = await model
    const vectors = new Int8Array(texts.length * EMBEDDING_DIM)
    // One at a time: the quantised model scales a whole batch together, so a text's vector would
    // depend on its neighbours.
    for (const [i, text] of texts.entries()) {
      const input = kind === 'query' ? QUERY_PREFIX + text : text
      const output = await extract(input, { pooling: 'cls', normalize: true })
      vectors.set(toInt8(output.data as Float32Array), i * EMBEDDING_DIM)
      output.dispose()
    }
    return vectors
  }
}
