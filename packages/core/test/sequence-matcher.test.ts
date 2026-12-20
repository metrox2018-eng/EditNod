import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { similarityRatio } from '../src/sequence-matcher.js'
import { ALPHABET, MAX_LENGTH, PAIR_COUNT, SEED, randomPairs } from './random-pairs.js'

// Reference values from difflib.js 0.2.4, `new SequenceMatcher(null, a, b).ratio()`, recorded once.
// The fixture stores only the ratios; the inputs are rebuilt by the deterministic generator.
interface RatioFixture {
  reference: string
  seed: number
  alphabet: string
  maxLength: number
  pairCount: number
  ratios: number[]
}
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/ratio-reference.json', import.meta.url), 'utf8'),
) as RatioFixture

const junkCase = (len: number, k: number, atEnd: boolean): string =>
  atEnd ? 'q'.repeat(len - k) + 'z'.repeat(k) : 'z'.repeat(k) + 'q'.repeat(len - k)

// [a, b, ratio(a, b), ratio(b, a)]; the junk cases cross difflib's popular-character threshold (len >= 200).
const EDGE_CASES: [string, string, number, number][] = [
  ['', '', 1, 1],
  ['', 'a', 0, 0],
  ['abc', 'abc', 1, 1],
  ['abc', 'xyz', 0, 0],
  ['中文锚点文本', '中文锚点文字', 0.8333333333333334, 0.8333333333333334],
  ['a😀b', 'a😀c', 0.75, 0.75],
  ['𠀀𠀁x', '𠀀𠀁y', 0.8, 0.8],
]
const JUNK_RATIOS: [number, number][] = [
  [0.01990049751243781, 0.01990049751243781], [0.01990049751243781, 0.01990049751243781],
  [0.0297029702970297, 0.0297029702970297], [0.0297029702970297, 0.0297029702970297],
  [0.029556650246305417, 0.029556650246305417], [0.029556650246305417, 0.029556650246305417],
  [0.0392156862745098, 0.0392156862745098], [0, 0.0392156862745098],
  [0.029411764705882353, 0.029411764705882353], [0.029411764705882353, 0.029411764705882353],
  [0.03902439024390244, 0.03902439024390244], [0, 0.03902439024390244],
]
let j = 0
for (const len of [199, 200, 201]) {
  for (const extra of [1, 2]) {
    for (const atEnd of [false, true]) {
      const k = Math.floor(len / 100) + extra
      const [ab, ba] = JUNK_RATIOS[j++]!
      EDGE_CASES.push(['z'.repeat(k), junkCase(len, k, atEnd), ab, ba])
    }
  }
}

describe('similarityRatio', () => {
  it('matches difflib exactly on edge cases', () => {
    for (const [a, b, ab, ba] of EDGE_CASES) {
      const label = JSON.stringify([a.slice(0, 20), b.slice(0, 20)])
      expect(similarityRatio(a, b), label).toBe(ab)
      expect(similarityRatio(b, a), label).toBe(ba)
    }
  })

  it('the fixture was recorded from this generator', () => {
    expect([fixture.seed, fixture.alphabet, fixture.maxLength, fixture.pairCount]).toEqual([SEED, ALPHABET, MAX_LENGTH, PAIR_COUNT])
    expect(fixture.ratios).toHaveLength(PAIR_COUNT)
  })

  it('matches difflib exactly on 2000 seeded random pairs', () => {
    randomPairs().forEach(([a, b], i) => {
      const want = fixture.ratios[i]
      const got = similarityRatio(a, b)
      if (got !== want) throw new Error(`pair #${i} differs: got ${got}, want ${want}\na=${JSON.stringify(a)}\nb=${JSON.stringify(b)}`)
    })
  })
})
