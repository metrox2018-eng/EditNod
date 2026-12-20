/*
 * Similarity ratio of two strings, compatible value-for-value with
 * `new SequenceMatcher(null, a, b).ratio()` from difflib.js 0.2.4.
 *
 * Ported to TypeScript from difflib.js 0.2.4 by Xueqiao Xu (qiao), itself a
 * port of Python 2.7.2 difflib. Only SequenceMatcher.ratio() and the parts it
 * needs are retained (b2j chaining with the "autojunk" popularity heuristic,
 * findLongestMatch, matching-block recursion). Licensed under the Python
 * Software Foundation License; see THIRD_PARTY_NOTICES.
 *
 * Elements are UTF-16 code units, exactly as in the JavaScript original.
 */

/** Index of each element of `b` to its positions, minus "popular" elements (autojunk). */
function chainB(b: string): Map<string, number[]> {
  const b2j = new Map<string, number[]>()
  for (let i = 0; i < b.length; i++) {
    const elt = b[i]
    let indices = b2j.get(elt)
    if (!indices) b2j.set(elt, (indices = []))
    indices.push(i)
  }
  const n = b.length
  if (n >= 200) {
    const ntest = Math.floor(n / 100) + 1
    for (const [elt, idxs] of b2j) if (idxs.length > ntest) b2j.delete(elt)
  }
  return b2j
}

function findLongestMatch(
  a: string, b: string, b2j: Map<string, number[]>,
  alo: number, ahi: number, blo: number, bhi: number,
): [number, number, number] {
  let besti = alo
  let bestj = blo
  let bestsize = 0
  let j2len = new Map<number, number>()
  for (let i = alo; i < ahi; i++) {
    const newj2len = new Map<number, number>()
    for (const j of b2j.get(a[i]) ?? []) {
      if (j < blo) continue
      if (j >= bhi) break
      const k = (j2len.get(j - 1) ?? 0) + 1
      newj2len.set(j, k)
      if (k > bestsize) {
        besti = i - k + 1
        bestj = j - k + 1
        bestsize = k
      }
    }
    j2len = newj2len
  }
  // No isjunk function is used, so every element counts as non-junk here:
  // the match may grow across popular elements that were left out of b2j.
  while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) {
    besti--
    bestj--
    bestsize++
  }
  while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) {
    bestsize++
  }
  return [besti, bestj, bestsize]
}

/** Ratcliff/Obershelp similarity in [0, 1]: 2 * matches / (a.length + b.length); 1 for two empty strings. */
export function similarityRatio(a: string, b: string): number {
  const b2j = chainB(b)
  let matches = 0
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]]
  while (queue.length > 0) {
    const [alo, ahi, blo, bhi] = queue.pop()!
    const [i, j, k] = findLongestMatch(a, b, b2j, alo, ahi, blo, bhi)
    if (k === 0) continue
    matches += k
    if (alo < i && blo < j) queue.push([alo, i, blo, j])
    if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi])
  }
  const length = a.length + b.length
  return length ? (2.0 * matches) / length : 1.0
}
