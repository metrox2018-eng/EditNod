/**
 * Inline math delimiter rule, following markdown-it-katex: try to read one `$…$` at the start of `src`.
 * - no whitespace right after the opening `$` (`$ 100$` is not math);
 * - no whitespace right before the closing `$` (`$100 $` is not math);
 * - no digit right after the closing `$` (so "costs $100 and $200" is not math).
 * Returns null when `src` does not start with inline math.
 */
export function matchInlineMathAt(src: string): { raw: string; tex: string } | null {
  if (!src.startsWith('$') || src.startsWith('$$')) return null
  const m = /^\$((?:\\[\s\S]|[^\\$\n])+?)\$/.exec(src)
  if (!m) return null
  const tex = m[1]
  if (/^\s/.test(tex) || /\s$/.test(tex)) return null
  const after = src.charAt(m[0].length)
  if (after >= '0' && after <= '9') return null
  return { raw: m[0], tex }
}
