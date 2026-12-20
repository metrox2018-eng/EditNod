/**
 * Locate a revision's anchor (markdown source text) among the editor's blocks (rendered text).
 * Matching tries the raw anchor, then the anchor with markdown markup stripped. `charOffset` is a
 * source offset and cannot be used in rendered text; it only breaks ties as a position ratio.
 */

/** Strip markdown markup so the text matches what Lexical shows for a block. */
export function stripMdSyntax(text: string): string {
  // Protect code spans: their content is shown verbatim and must not lose underscores or list markers.
  const codes: string[] = []
  let s = text.replace(/`([^`]*)`/g, (_m, c: string) => {
    codes.push(c)
    return `\x00${codes.length - 1}\x00`
  })
  // Keep image syntax whole: `![alt](src)` is how an image block is addressed. Must run before the link rule.
  const images: string[] = []
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, (m: string) => {
    images.push(m)
    return `\x01${images.length - 1}\x01`
  })
  s = s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
  // Strip every level of quote markers: `> > text` is one quote block whose text is "text".
  for (let prev = ''; prev !== s; ) {
    prev = s
    s = s.replace(/^[ \t]*>[ \t]?/gm, '')
  }
  s = s
    // List markers, including task checkboxes.
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    // Tags only: `<` followed by an ASCII letter. Placeholders like `<Company name>` and autolinks stay.
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, '')
  // Unescape last: after emphasis rules (so `\*x\*` is not italic) and before code spans are restored.
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>~|<>])/g, '$1')
  s = s.replace(/\x01(\d+)\x01/g, (_m, i: string) => images[Number(i)])
  return s.replace(/\x00(\d+)\x00/g, (_m, i: string) => codes[Number(i)])
}

/** `---`, `***` and `___` are one horizontal rule node; all three fold to THEMATIC_BREAK_TEXT. */
const THEMATIC_BREAK_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/

export const THEMATIC_BREAK_TEXT = '---'

const TABLE_CELL_SEPARATOR = '\x1f'
const TABLE_ROW_SEPARATOR = '\x1e'

function normalizeTableCell(text: string): string {
  return stripMdSyntax(text).replace(/\s+/g, ' ').trim()
}

/**
 * Stable text for locating tables: cells and rows joined by control characters that never occur in prose.
 * Table nodes (from their mdast cells) and markdown anchors both go through this, so padding and
 * alignment rows do not matter.
 */
export function canonicalTableRows(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) => row.map(normalizeTableCell).join(TABLE_CELL_SEPARATOR))
    .join(TABLE_ROW_SEPARATOR)
}

function markdownTableRow(line: string): string[] | null {
  const cells: string[] = []
  let cell = ''
  let sawPipe = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cell += '|'
      i += 1
    } else if (ch === '|') {
      cells.push(cell)
      cell = ''
      sawPipe = true
    } else {
      cell += ch
    }
  }
  cells.push(cell)
  if (!sawPipe) return null
  if (cells[0]?.trim() === '') cells.shift()
  if (cells[cells.length - 1]?.trim() === '') cells.pop()
  return cells.length > 0 ? cells.map(normalizeTableCell) : null
}

/** `| --- | :-: |` alignment row. GFM needs only one hyphen, and narrow columns often have one or two. */
function isAlignmentRow(cells: readonly string[]): boolean {
  return cells.every((cell) => /^:?-+:?$/.test(cell.replace(/\s/g, '')))
}

/** Markdown table lines (optionally with header and alignment rows) to the same text as a table node. */
function canonicalMarkdownTable(text: string): string | null {
  const rows: string[][] = []
  for (const line of text.split('\n').filter((item) => item.trim())) {
    const cells = markdownTableRow(line.trim())
    if (!cells) return null
    if (isAlignmentRow(cells)) continue
    rows.push(cells)
  }
  return rows.length > 0 ? canonicalTableRows(rows) : null
}

/**
 * Anchor text as lines already folded to block-text scale, shared by cross-block locating and extent:
 * - consecutive table rows fold into one canonical table string (a table is one block);
 * - a fenced block folds into its code (a code block node's text is its code);
 * - a thematic break folds to `---`;
 * - other lines have markdown stripped.
 * Insert-shaped anchors ("last table row + next heading") depend on this: compared raw, they never match.
 */
export function anchorLines(anchorText: string): string[] {
  const raw = anchorText.split('\n')
  const wholeStripped = stripMdSyntax(anchorText).split('\n')
  // Stripping keeps the line count except for a code span across lines; then strip line by line so lines stay aligned.
  const plain = wholeStripped.length === raw.length ? wholeStripped : raw.map((line) => stripMdSyntax(line))
  const out: string[] = []
  let rows: string[][] = []
  const flushRows = (): void => {
    if (rows.length > 0) {
      out.push(canonicalTableRows(rows))
      rows = []
    }
  }
  let fence: string | null = null
  let code: string[] = []
  const flushCode = (): void => {
    const body = code.join('\n').trim()
    code = []
    if (body) out.push(body)
  }
  raw.forEach((line, i) => {
    const trimmed = line.trim()
    if (fence !== null) {
      if (trimmed.startsWith(fence)) {
        flushCode()
        fence = null
      } else {
        code.push(line)
      }
      return
    }
    const opening = /^(`{3,}|~{3,})/.exec(trimmed)
    if (opening) {
      flushRows()
      fence = opening[1]
      return
    }
    if (THEMATIC_BREAK_RE.test(trimmed)) {
      flushRows()
      out.push(THEMATIC_BREAK_TEXT)
      return
    }
    const cells = trimmed.startsWith('|') ? markdownTableRow(trimmed) : null
    if (cells) {
      if (!isAlignmentRow(cells)) rows.push(cells)
      return
    }
    flushRows()
    const text = (plain[i] ?? '').trim()
    if (text) out.push(text)
  })
  // Truncated anchor with an unclosed fence: keep the code received so far.
  flushCode()
  flushRows()
  return out
}

export interface AnchorHit { blockIndex: number; start: number; end: number }

function hitsInBlocks(blockTexts: string[], needle: string): AnchorHit[] {
  const hits: AnchorHit[] = []
  if (!needle) return hits
  blockTexts.forEach((t, i) => {
    let from = 0
    for (;;) {
      const at = t.indexOf(needle, from)
      if (at === -1) break
      hits.push({ blockIndex: i, start: at, end: at + needle.length })
      from = at + 1
    }
  })
  return hits
}

/**
 * Find the block an anchor starts in. Returns a precise hit for a single-block match, or
 * `{ crossBlock, blockIndex }` for an anchor spanning several blocks (its extent comes from `crossBlockExtent`).
 * Several hits are resolved by the ratio `charOffsetHint / fileLength`.
 */
export function locateAnchor(
  blockTexts: string[],
  anchorText: string,
  charOffsetHint: number,
  fileLength: number,
): AnchorHit | { crossBlock: true; blockIndex: number } | null {
  const plainAnchor = stripMdSyntax(anchorText).trim()
  const tableAnchor = canonicalMarkdownTable(anchorText)
  const lines = anchorLines(anchorText)
  // An anchor that is one fenced block folds to its (possibly multi-line) code and is exempt from the
  // single-line rule below. Judge by the anchor starting with a fence: a one-line fence folds to one line.
  const folded = lines.length === 1 ? lines[0] : null
  const isFenceAnchor = /^(`{3,}|~{3,})/.test(anchorText.trim())
  const codeAnchor = folded && isFenceAnchor ? folded : null
  // Other single-line anchors also try their folded form last, e.g. `***` folds to `---`.
  const tailFolded = folded && !isFenceAnchor && folded !== plainAnchor ? folded : null
  const candidates = [
    ...(codeAnchor ? [codeAnchor] : []),
    anchorText.trim(),
    plainAnchor,
    ...(tableAnchor ? [tableAnchor] : []),
    ...(tailFolded ? [tailFolded] : []),
  ]
  // The cross-block head is the first line, which is block-sized. The first paragraph joined into one
  // line is not: it never occurs in a single block. A soft-wrapped block still matches by substring.
  const head = lines[0] ?? ''
  for (const needle of [...candidates, plainAnchor.replace(/\n/g, ' ')]) {
    if (needle !== codeAnchor && needle !== tailFolded && needle.includes('\n')) continue
    const hits = hitsInBlocks(blockTexts, needle)
    if (hits.length === 1) return hits[0]
    if (hits.length > 1) {
      const ratio = fileLength > 0 ? charOffsetHint / fileLength : 0
      return hits.reduce((best, h) =>
        Math.abs(h.blockIndex / blockTexts.length - ratio) < Math.abs(best.blockIndex / blockTexts.length - ratio) ? h : best,
      )
    }
  }
  if (lines.length > 1) {
    // Cross-block: locate the first block by the head line.
    const ratio = fileLength > 0 ? charOffsetHint / fileLength : 0
    const first = hitsInBlocks(blockTexts, head)
    if (first.length > 0) {
      const best = first.reduce((b, h) =>
        Math.abs(h.blockIndex / blockTexts.length - ratio) < Math.abs(b.blockIndex / blockTexts.length - ratio) ? h : b,
      )
      return { crossBlock: true, blockIndex: best.blockIndex }
    }
    // Last resort: the first 20 characters of the head.
    const idx = blockTexts.findIndex((t) => t.includes(head.slice(0, 20)))
    if (idx >= 0) return { crossBlock: true, blockIndex: idx }
  }
  return null
}

/**
 * How many blocks, from `startIndex`, a cross-block anchor covers. Deliberately conservative: only a
 * run of blocks equal to consecutive anchor lines counts, and the first mismatch stops it. Covering too
 * much would hide text that is not being replaced. A soft-wrapped block matches several anchor lines
 * joined by spaces. Empty blocks are skipped without consuming a line. Always at least 1.
 */
export function crossBlockExtent(blockTexts: string[], anchorText: string, startIndex: number): number {
  const lines = anchorLines(anchorText)
  if (lines.length === 0) return 1
  let li = 0
  let bi = startIndex
  while (li < lines.length && bi < blockTexts.length) {
    const block = (blockTexts[bi] ?? '').trim()
    if (!block) {
      bi += 1
      continue
    }
    if (block === lines[li]) {
      li += 1
      bi += 1
      continue
    }
    let joined = lines[li]
    let k = li + 1
    let matched = false
    while (k < lines.length && joined.length <= block.length) {
      joined += ' ' + lines[k]
      if (joined === block) {
        li = k + 1
        bi += 1
        matched = true
        break
      }
      k += 1
    }
    if (!matched) break
  }
  return Math.max(1, bi - startIndex)
}
