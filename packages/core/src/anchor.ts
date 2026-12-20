/*
 * Locating a model-supplied anchor in a document: unique / ambiguous / fuzzy / not found.
 *
 * Offsets are JavaScript string offsets (UTF-16 code units) throughout; the same
 * semantics are used when the edit is applied, so the module is self-consistent.
 * Callers in other languages must convert their offsets accordingly.
 */
import { similarityRatio } from './sequence-matcher.js'

/** Non-overlapping occurrence count (like Python `str.count`): 'aa' occurs once in 'aaa'. */
export function countOccurrences(content: string, anchor: string): number {
  if (!anchor) return 0
  return content.split(anchor).length - 1
}

/**
 * The position of `text` if it occurs at exactly one position, counting overlapping
 * occurrences ('aa' has two positions in 'aaa'); otherwise null.
 */
export function isUniqueAt(content: string, text: string): number | null {
  if (!text) return null
  const first = content.indexOf(text)
  if (first < 0) return null
  return content.lastIndexOf(text) === first ? first : null
}

export interface FuzzyHit {
  text: string
  offset: number
  ratio: number
}

/**
 * Sliding window as long as the anchor, stepping a quarter of the anchor length (at least 1).
 * A later window replaces the best one only with a strictly higher ratio, so ties keep the leftmost.
 *
 * The coarse step can leave the best window a few characters off the real text, and a typo that
 * drops or adds a character makes the real text shorter or longer than the anchor. Accepting such a
 * window would cut into neighbouring text, so a hit is then aligned (see alignHit).
 */
export function fuzzyFindAnchor(content: string, anchor: string, threshold = 0.92): FuzzyHit | null {
  const n = content.length
  const m = anchor.length
  if (m === 0 || n < m) return null
  const step = Math.max(1, Math.floor(m / 4))
  let best: FuzzyHit | null = null
  for (let i = 0; i + m <= n; i += step) {
    const window = content.slice(i, i + m)
    const ratio = similarityRatio(anchor, window)
    if (ratio >= threshold && (best === null || ratio > best.ratio)) {
      best = { text: window, offset: i, ratio }
    }
  }
  return best === null ? null : alignHit(content, anchor, best.offset, step)
}

interface Score {
  matched: number
  gap: number
}

/**
 * Align a coarse hit to the text it stands for. A span is better when more anchor characters match,
 * then when its length is closer to the anchor's (so a substituted last character stays inside the
 * span instead of being left behind). Steps:
 * 1. move the start one character at a time within one coarse step, keeping the length;
 * 2. move either end by one character while that is strictly better (a missing or extra character);
 * 3. drop whitespace at an edge where the anchor has none: it belongs to the neighbouring text.
 */
function alignHit(content: string, anchor: string, offset: number, step: number): FuzzyHit {
  const m = anchor.length
  const score = (s: number, e: number): Score => {
    const w = e - s
    return { matched: Math.round((similarityRatio(anchor, content.slice(s, e)) * (m + w)) / 2), gap: Math.abs(w - m) }
  }
  let start = offset
  let end = offset + m
  let current = score(start, end)
  const tryRange = (s: number, e: number): boolean => {
    if (s < 0 || e > content.length || e <= s) return false
    const next = score(s, e)
    if (next.matched < current.matched || (next.matched === current.matched && next.gap >= current.gap)) return false
    start = s
    end = e
    current = next
    return true
  }
  for (let s = Math.max(0, offset - step + 1); s < offset + step; s++) tryRange(s, s + m)
  for (let moves = 0; moves < m; moves++) {
    if (!(tryRange(start, end + 1) || tryRange(start, end - 1) || tryRange(start - 1, end) || tryRange(start + 1, end))) break
  }
  if (!/^\s/.test(anchor)) while (start < end && /\s/.test(content[start]!)) start++
  if (!/\s$/.test(anchor)) while (end > start && /\s/.test(content[end - 1]!)) end--
  const text = content.slice(start, end)
  return { text, offset: start, ratio: similarityRatio(anchor, text) }
}

export interface AnchorResult {
  kind: 'unique' | 'ambiguous' | 'fuzzy' | 'not_found'
  offset?: number
  text?: string
  count?: number
}

/**
 * unique → offset and text; present more than once (overlaps included) → ambiguous with count;
 * absent but a window scores ≥ threshold → fuzzy with the window's own text; otherwise not_found.
 */
export function locateAnchor(content: string, anchor: string, threshold = 0.92): AnchorResult {
  const at = isUniqueAt(content, anchor)
  if (at !== null) return { kind: 'unique', offset: at, text: anchor }
  if (anchor && content.indexOf(anchor) >= 0) {
    return { kind: 'ambiguous', count: Math.max(countOccurrences(content, anchor), 2) }
  }
  const fuzzy = fuzzyFindAnchor(content, anchor, threshold)
  if (fuzzy) return { kind: 'fuzzy', offset: fuzzy.offset, text: fuzzy.text }
  return { kind: 'not_found' }
}
