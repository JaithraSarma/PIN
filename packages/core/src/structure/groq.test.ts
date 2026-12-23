import { describe, expect, it, vi } from 'vitest'
import type { PageExtract } from '../types.ts'
import { StructureError, structureWithGroq } from './index.ts'

const page: PageExtract = {
  url: 'https://news.example/glass?session=abc123#top',
  title: 'How glass works',
  description: 'Glass, explained.',
  siteName: null,
  text: 'Glass is an amorphous solid. Ada Byron of the Glass  Institute wrote to ada@example.com about it.',
  wordCount: 16,
  selection: null,
  product: null,
  eventAt: null,
}
const good = {
  title: 'How glass stays solid',
  summary: 'Glass is an amorphous solid without a crystal lattice.',
  entities: [{ type: 'person', name: 'Ada Byron' }],
}

/** The shape that Groq's chat completions endpoint documents. */
function completion(content: unknown): Response {
  return Response.json({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1766480000,
    model: 'openai/gpt-oss-20b',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: typeof content === 'string' ? content : JSON.stringify(content),
        },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 400, completion_tokens: 90, total_tokens: 490 },
  })
}

function failure(status: number, error: object = {}, headers: HeadersInit = {}): Response {
  return Response.json({ error: { message: 'no', ...error } }, { status, headers })
}

function groq(...responses: (Response | Error)[]) {
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit): Promise<Response> => {
    const next = responses.shift()
    if (!next) throw new Error('No response recorded')
    if (next instanceof Error) throw next
    return next
  })
  const run = (changes: Partial<PageExtract> = {}) =>
    structureWithGroq({ ...page, ...changes }, { apiKey: 'gsk_test', fetch })
  return { fetch, run }
}

function sent(fetch: ReturnType<typeof groq>['fetch'], call = 0) {
  return JSON.parse(String(fetch.mock.calls[call]?.[1]?.body))
}

it('returns the answer', async () => {
  expect(await groq(completion(good)).run()).toEqual(good)
})

describe('the request', () => {
  it('holds redacted text and the hostname, never the address', async () => {
    const { fetch, run } = groq(completion(good))
    await run()
    const body = String(fetch.mock.calls[0]?.[1]?.body)
    expect(body).toContain('news.example')
    expect(body).toContain('[email]')
    expect(body).not.toMatch(/abc123|\/glass|ada@example/)
  })

  it('cuts every address in the text down to its hostname', async () => {
    const { fetch, run } = groq(completion(good))
    const text =
      'See https://docs.example/team/plan-2027?x=1, http://a.example:8080/private, //news.example/private/two and intra.example/users/ada.'
    await run({ text })
    const content: string = sent(fetch).messages[1].content
    expect(content).toMatch(/See docs\.example,? a\.example,? news\.example and intra\.example/)
    expect(content).not.toMatch(/plan-2027|8080|private|two|users/)
  })

  it('asks for strict JSON with every field required', async () => {
    const { fetch, run } = groq(completion(good))
    await run()
    expect(sent(fetch)).toMatchObject({
      model: 'openai/gpt-oss-20b',
      reasoning_effort: 'low',
      include_reasoning: false,
      response_format: {
        type: 'json_schema',
        json_schema: {
          strict: true,
          schema: { additionalProperties: false, required: ['title', 'summary', 'entities'] },
        },
      },
    })
  })

  it('puts the page between markers that differ each time, and limits its length', async () => {
    const { fetch, run } = groq(completion(good), completion(good))
    await run({ text: 'word '.repeat(4000) })
    await run()
    const [first, second] = [0, 1].map((call): string => sent(fetch, call).messages[1].content)
    expect(first?.length).toBeLessThan(6200)
    const marker = first?.split('\n')[0] ?? ''
    expect(marker).toMatch(/^page-[\da-f-]{36}$/)
    expect(first?.endsWith(marker)).toBe(true)
    expect(second).not.toContain(marker)
  })

  it('redacts before it cuts', async () => {
    const { fetch, run } = groq(completion(good))
    await run({ title: '', description: '', text: `${'x'.repeat(5950)} gsk_${'a1'.repeat(20)}` })
    expect(sent(fetch).messages[1].content).not.toContain('gsk_a1')
  })
})

describe('validation', () => {
  it.each([
    ['broken JSON', '{"title":'],
    ['no content', ''],
    ['a missing field', { title: 'A', summary: 'B' }],
    ['an unknown entity type', { ...good, entities: [{ type: 'animal', name: 'Glass' }] }],
    ['a long title', { ...good, title: 'x'.repeat(91) }],
    ['a long summary', { ...good, summary: 'x'.repeat(241) }],
    ['an empty title', { ...good, title: ' ' }],
    ['emoji', { ...good, summary: 'Glass is a solid 🔥' }],
    ['a first-person summary', { ...good, summary: 'I noticed that glass is a solid.' }],
    ['a contraction', { ...good, summary: "Glass, which we've read about, is a solid." }],
    ['a later I', { ...good, summary: 'After a test, I found that glass is hard.' }],
    ['a lowercase we', { ...good, summary: 'In the lab we melted the sand.' }],
    ['a lowercase my', { ...good, summary: 'A story of my time with the glass trade.' }],
    ['an exclamation mark', { ...good, summary: 'Glass is a solid!' }],
    ['a first-person title', { ...good, title: 'My notes on glass' }],
  ])('asks once more after %s', async (_, bad) => {
    const { fetch, run } = groq(completion(bad), completion(good))
    expect(await run()).toEqual(good)
    expect(fetch).toHaveBeenCalledTimes(2)
    await expect(groq(completion(bad), completion(bad)).run()).rejects.toMatchObject({
      code: 'invalid-output',
    })
  })

  it('treats a rejected generation as invalid output', async () => {
    const rejected = failure(400, { type: 'invalid_request_error', code: 'json_validate_failed' })
    expect(await groq(rejected, completion(good)).run()).toEqual(good)
  })

  it('accepts words that only look like the first person', async () => {
    const answer = { ...good, summary: 'Glass was rationed in World War I. The US made more.' }
    expect(await groq(completion(answer)).run()).toEqual(answer)
    for (const summary of [
      'My Neighbor Totoro is a film by Hayao Miyazaki.',
      'The essay “What we owe the sea” is about the coast.',
      'The reign of Elizabeth I began in 1558.',
      'Festiwal odbywa się we Wrocławiu.',
    ]) {
      expect(await groq(completion({ ...good, summary })).run()).toMatchObject({ summary })
    }
    const title = 'Why I left the glass trade'
    expect(await groq(completion({ ...good, title })).run({ title })).toMatchObject({ title })
  })

  it('keeps only entities that the page names, once each', async () => {
    const entities = [
      { type: 'organization', name: 'Glass Institute' },
      { type: 'organization', name: 'glass institute' },
      { type: 'person', name: 'Charles Babbage' },
      { type: 'person', name: '[email]' },
      { type: 'topic', name: '' },
    ]
    const answer = await groq(completion({ ...good, entities })).run()
    expect(answer.entities).toEqual([{ type: 'organization', name: 'Glass Institute' }])
  })
})

describe('errors', () => {
  it.each([
    ['a bad key', failure(401), { code: 'bad-key' }],
    ['a forbidden model', failure(403), { code: 'bad-key' }],
    [
      'a rate limit',
      failure(429, {}, { 'retry-after': '7.5' }),
      { code: 'rate-limited', retryAfterSeconds: 8 },
    ],
    ['a rate limit without a time', failure(429), { code: 'rate-limited', retryAfterSeconds: 60 }],
    ['an outage', failure(503), { code: 'unavailable' }],
    ['another bad request', failure(400), { code: 'unavailable' }],
    ['no network', new TypeError('Failed to fetch'), { code: 'unavailable' }],
    ['a proxy page', new Response('<html>'), { code: 'unavailable' }],
  ])('names %s, without a retry', async (_, response, expected) => {
    const { fetch, run } = groq(response)
    const error = await run().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(StructureError)
    expect(error).toMatchObject(expected)
    expect(String(error)).not.toContain('gsk_test')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
