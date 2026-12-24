import { describe, expect, it, vi } from 'vitest'
import { EMBEDDING_DIM, type Pin, type Watch } from '../types.ts'
import { passages, related, search, toInt8 } from './index.ts'

let count = 0

function pin(overrides: Partial<Pin>): Pin {
  count++
  return {
    id: `pin-${count}`,
    url: `https://example.com/${count}`,
    hostname: 'example.com',
    title: '',
    summary: '',
    entities: [],
    text: '',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: count,
    updatedAt: count,
    structured: 'local',
    product: null,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: null,
    ...overrides,
  }
}

/** Unit vectors in the plane of the first two dimensions, one per angle, end to end. */
function vectors(...degrees: number[]): Int8Array {
  const all = new Int8Array(degrees.length * EMBEDDING_DIM)
  for (const [i, angle] of degrees.entries()) {
    const unit = new Array(EMBEDDING_DIM).fill(0)
    unit[0] = Math.cos((angle * Math.PI) / 180)
    unit[1] = Math.sin((angle * Math.PI) / 180)
    all.set(toInt8(unit), i * EMBEDDING_DIM)
  }
  return all
}

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ')
const titles = (results: { pin: Pin }[]) => results.map((r) => r.pin.title)

describe('toInt8', () => {
  it('scales by 127 and never wraps around', () => {
    expect([...toInt8([1, -1, 0.5, 0, 1.0000001, -1.0000001])]).toEqual([
      127, -127, 64, 0, 127, -127,
    ])
  })
})

describe('passages', () => {
  it('splits the text and puts the title on the first passage only', () => {
    const result = passages(pin({ title: 'Glass', text: words(500) }))
    expect(result).toHaveLength(3)
    expect(result[0]).toMatch(/^Glass\nw0 .* w219$/)
    expect(result[1]).toMatch(/^w220 .* w439$/)
    expect(result[2]).toMatch(/^w440 .* w499$/)
  })

  it('stops at 15', () => {
    expect(passages(pin({ text: words(9000) }))).toHaveLength(15)
  })

  it('has every selection', () => {
    const chosen = pin({ title: 'T', selection: 'new', earlierSelections: ['old'], text: 'page' })
    expect(passages(chosen)).toEqual(['T\nnew old page'])
  })

  it('starts with the selection, which may not be in the text', () => {
    expect(passages(pin({ title: 'T', selection: 'chosen words', text: 'page' }))).toEqual([
      'T\nchosen words page',
    ])
  })

  it('falls back to the summary, then to the title alone', () => {
    expect(passages(pin({ title: 'T', summary: 'About it' }))).toEqual(['T\nAbout it'])
    expect(passages(pin({ title: 'T' }))).toEqual(['T'])
  })
})

describe('search without vectors', () => {
  const pins = [
    pin({ title: 'Bread', text: 'Any oven will do. Serve on a glass plate.' }),
    pin({ title: 'How glass works', text: 'An amorphous solid.' }),
    pin({ title: 'Tides', text: 'The moon pulls the sea.', hostname: 'ocean.test' }),
  ]

  it('ranks a title match over a match in the text, ignoring case', () => {
    expect(titles(search('GLASS', pins, null))).toEqual(['How glass works', 'Bread'])
  })

  it('matches the start of a word while it is being typed, but not its middle', () => {
    expect(titles(search('amorph', pins, null))).toEqual(['How glass works'])
    expect(search('morphous', pins, null)).toEqual([])
  })

  it('finds every text that the user selected', () => {
    const chosen = pin({ id: 'x', selection: 'newest', earlierSelections: ['zebra crossing'] })
    expect(search('zebra', [chosen], null).map((result) => result.pin.id)).toEqual(['x'])
  })

  it('finds pins by site', () => {
    expect(titles(search('ocean', pins, null))).toEqual(['Tides'])
  })

  it('does not let common words match everything', () => {
    expect(titles(search('what does the moon do', pins, null))).toEqual(['Tides'])
  })

  it('needs more than half of the words', () => {
    expect(search('moon landing', pins, null)).toEqual([])
    expect(titles(search('moon landing sea', pins, null))).toEqual(['Tides'])
  })

  it('treats punctuation in the query as text, not as a pattern', () => {
    expect(titles(search('(glass.*', pins, null))).toEqual(['How glass works', 'Bread'])
  })

  it('ignores a possessive ending', () => {
    const sugar = pin({ title: 'Sugar' })
    const mom = pin({ title: 'A recipe from Mom' })
    for (const query of ["mom's recipe", 'mom’s recipe', "mom's"]) {
      expect(titles(search(query, [sugar, mom], null))).toEqual(['A recipe from Mom'])
    }
  })

  it('matches a single letter only as a whole word', () => {
    const cats = pin({ title: 'Cats' })
    const cpp = pin({ title: 'Learning C++' })
    expect(titles(search('c++', [cats, cpp], null))).toEqual(['Learning C++'])
  })

  it('returns the passage that holds the words', () => {
    const long = pin({ text: `${words(220)} the needle is here` })
    expect(search('needle', [long], null)[0]?.passage).toBe('the needle is here')
  })

  it('does not split the text of a pin until its passage is read', () => {
    const split = vi.fn(() => 'the text')
    const lazy = Object.defineProperty(pin({}), 'text', { get: split })
    const [result] = search('', [lazy], null)
    expect(split).not.toHaveBeenCalled()
    expect(result?.passage).toBe('the text')
  })

  it('lists everything, newest first, when nothing was typed', () => {
    expect(titles(search('  ', pins, null))).toEqual(['Tides', 'How glass works', 'Bread'])
  })
})

describe('search with vectors', () => {
  it('ranks by the best passage and returns it', () => {
    const near = pin({ title: 'near', text: words(440), vectors: vectors(90, 10) })
    const nearer = pin({ title: 'nearer', text: 'only one', vectors: vectors(5) })
    const far = pin({ title: 'far', text: 'x', vectors: vectors(90) })
    const results = search('unrelated', [near, far, nearer], vectors(0))
    expect(titles(results)).toEqual(['nearer', 'near'])
    expect(results[1]?.passage).toMatch(/^w220 /)
    expect(results[0]?.score).toBeCloseTo(Math.cos((5 * Math.PI) / 180), 1)
  })

  it('offers the three nearest pins, marked as weak, when nothing matches closely', () => {
    const pins = [56, 54, 55, 53].map((angle) =>
      pin({ title: `${angle}`, vectors: vectors(angle) }),
    )
    const distant = pin({ title: 'distant', vectors: vectors(60) })
    const results = search('unrelated', [...pins, distant], vectors(0))
    expect(titles(results)).toEqual(['53', '54', '55'])
    expect(results.every((r) => r.isWeak)).toBe(true)
  })

  it('leaves weak matches out when a pin matches by meaning or by word', () => {
    const weak = pin({ title: 'weak', vectors: vectors(55) })
    const near = pin({ title: 'near', vectors: vectors(40) })
    const named = pin({ title: 'zirconium', vectors: vectors(90) })
    const byMeaning = search('unrelated', [weak, near], vectors(0))
    expect(byMeaning).toMatchObject([{ pin: { title: 'near' }, isWeak: false }])
    const byWord = search('zirconium', [weak, named], vectors(0))
    expect(byWord).toMatchObject([{ pin: { title: 'zirconium' }, isWeak: false }])
  })

  it('looks for weak matches only among the pins that pass the filters', () => {
    const other = pin({ hostname: 'other.test', vectors: vectors(40) })
    const weak = pin({ title: 'weak', vectors: vectors(55) })
    const results = search('unrelated', [other, weak], vectors(0), { hostname: 'example.com' })
    expect(results).toMatchObject([{ pin: { title: 'weak' }, isWeak: true }])
  })

  it('lets a keyword decide between two similar pins', () => {
    const plain = pin({ title: 'plain', vectors: vectors(10) })
    const named = pin({ title: 'zirconium', vectors: vectors(15) })
    expect(titles(search('zirconium', [plain, named], vectors(0)))).toEqual(['zirconium', 'plain'])
  })

  it('shows the passage with the word when no passage is near in meaning', () => {
    const text = `${words(220)} the needle is here`
    const found = search('needle', [pin({ text, vectors: vectors(70, 90) })], vectors(0))
    expect(found[0]?.passage).toBe('the needle is here')
  })

  it('scores a keyword match no lower once the pin has vectors', () => {
    const [before] = search('zirconium', [pin({ title: 'zirconium' })], vectors(0))
    const [after] = search(
      'zirconium',
      [pin({ title: 'zirconium', vectors: vectors(65) })],
      vectors(0),
    )
    expect(after?.score).toBe(before?.score)
  })

  it('still finds a pin that has no vectors yet', () => {
    const waiting = pin({ title: 'zirconium' })
    expect(titles(search('zirconium', [waiting], vectors(0)))).toEqual(['zirconium'])
  })
})

describe('filters', () => {
  const watch: Watch = {
    id: 'w',
    kind: 'price',
    deviceId: 'd',
    armedAt: 0,
    baseline: null,
    dropPercent: 5,
    eventAt: null,
    state: 'armed',
    firedAt: null,
    change: null,
  }
  const pins = [
    pin({ title: 'a', hostname: 'a.test', pinnedAt: 100 }),
    pin({ title: 'b', hostname: 'b.test', pinnedAt: 200, watch }),
    pin({ title: 'c', hostname: 'b.test', pinnedAt: 300 }),
  ]

  it('narrow by site, date range (inclusive) and watch kind', () => {
    expect(titles(search('', pins, null, { hostname: 'b.test' }))).toEqual(['c', 'b'])
    expect(titles(search('', pins, null, { from: 100, to: 200 }))).toEqual(['b', 'a'])
    expect(titles(search('', pins, null, { watch: 'price' }))).toEqual(['b'])
    expect(titles(search('', pins, null, { watch: 'event' }))).toEqual([])
    expect(titles(search('a', pins, null, { hostname: 'b.test' }))).toEqual([])
  })
})

describe('related', () => {
  const target = pin({ title: 'target', vectors: vectors(-10, 10) })

  it('orders by the mean of all passages and leaves out itself and distant pins', () => {
    const close = pin({ title: 'close', vectors: vectors(-20, 25) })
    const closer = pin({ title: 'closer', vectors: vectors(1) })
    const distant = pin({ title: 'distant', vectors: vectors(80) })
    const waiting = pin({ title: 'waiting' })
    expect(related(target, [close, distant, target, waiting, closer]).map((p) => p.title)).toEqual([
      'closer',
      'close',
    ])
  })

  it('ignores what all pins have in common', () => {
    const pins = [0, 20, 40].map((angle) => pin({ vectors: vectors(angle) }))
    expect(related(pins[0] as Pin, pins)).toEqual([])
  })

  it('is empty until the pin has vectors', () => {
    expect(related(pin({}), [target])).toEqual([])
  })

  it('returns at most five', () => {
    const many = Array.from({ length: 8 }, (_, i) => pin({ vectors: vectors(i < 7 ? 0 : 90) }))
    expect(related(target, many)).toHaveLength(5)
  })
})
