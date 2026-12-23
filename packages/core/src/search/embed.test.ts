import { env, pipeline } from '@huggingface/transformers'
import { beforeEach, expect, it, vi } from 'vitest'
import { EMBEDDING_DIM } from '../types.ts'
import { createEmbed } from './embed.ts'

vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: vi.fn(),
}))

const seen: string[] = []

/** Stands in for the model: the first number of the vector is the length of the text. */
const extract = async (text: string) => {
  seen.push(text)
  const data = new Float32Array(EMBEDDING_DIM)
  data[0] = text.length / 127
  return { data, dispose: () => {} }
}

beforeEach(() => {
  seen.length = 0
  vi.mocked(pipeline).mockReset()
  vi.mocked(pipeline).mockResolvedValue(extract as never)
})

it('returns one vector per text, end to end and in order', async () => {
  const vectors = await createEmbed('/ort.wasm')(['a', 'bbb'], 'passage')
  expect(vectors).toHaveLength(2 * EMBEDDING_DIM)
  expect([vectors[0], vectors[EMBEDDING_DIM]]).toEqual([1, 3])
})

it('puts the instruction in front of queries only', async () => {
  const embed = createEmbed('/ort.wasm')
  await embed(['glass'], 'query')
  await embed(['glass'], 'passage')
  expect(seen).toEqual(['Represent this sentence for searching relevant passages: glass', 'glass'])
})

it('loads the model once, from the pinned revision, with the WASM file of the app', async () => {
  const embed = createEmbed('/ort.wasm')
  await Promise.all([embed(['a'], 'query'), embed(['b'], 'query')])
  expect(pipeline).toHaveBeenCalledTimes(1)
  expect(env.backends.onnx.wasm?.wasmPaths).toEqual({ wasm: '/ort.wasm' })
  expect(env.remotePathTemplate).toMatch(/^\{model\}\/resolve\/[0-9a-f]{40}\/$/)
})

it('tries again after a failed download', async () => {
  vi.mocked(pipeline).mockRejectedValueOnce(new Error('offline'))
  const embed = createEmbed('/ort.wasm')
  await expect(embed(['a'], 'query')).rejects.toThrow('offline')
  await expect(embed(['a'], 'query')).resolves.toHaveLength(EMBEDDING_DIM)
})
