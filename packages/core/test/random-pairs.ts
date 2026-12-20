// Deterministic generator for the SequenceMatcher differential test.
// Fixture `fixtures/ratio-reference.json` records ratios produced from exactly this sequence.
export const SEED = 20261219
export const ALPHABET = 'ab中文 \n|-'
export const MAX_LENGTH = 400
export const PAIR_COUNT = 2000

function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

export function randomPairs(): [string, string][] {
  const next = mulberry32(SEED)
  const chars = [...ALPHABET]
  const str = (): string => {
    const len = Math.floor(next() * (MAX_LENGTH + 1))
    let s = ''
    for (let i = 0; i < len; i++) s += chars[Math.floor(next() * chars.length)]
    return s
  }
  const out: [string, string][] = []
  for (let i = 0; i < PAIR_COUNT; i++) {
    const a = str()
    const b = str()
    out.push([a, b])
  }
  return out
}
