/**
 * Escape Markdown that MDX would parse as JSX, strikethrough or math.
 * Saving reverses those escapes but keeps HTML void elements self-closing.
 */
import { Lexer, Marked } from 'marked'
import { matchInlineMathAt } from './markdown-math.js'

/**
 * Load-time normalisation: `<br>` → `<br />`, self-close void tags, escape bare `<` that MDXEditor
 * cannot render, escape unbalanced HTML groups, escape single `~`, and escape literal `*` / `_`
 * inside HTML table cells.
 */
export function normalizeForMdx(md: string): string {
  return escapeHtmlCellDelimiters(escapeSingleTilde(
    escapeUnbalancedHtml(escapeBareLt(normalizeVoidTags(md.replace(/<br\s*\/?>/gi, '<br />')))),
  ))
}

const htmlCellMarkdown = new Marked({
  extensions: [{
    name: 'inlineMath',
    level: 'inline',
    start: (src) => src.indexOf('$'),
    tokenizer(src) {
      const hit = matchInlineMathAt(src)
      if (hit) return { type: 'inlineMath', raw: hit.raw }
    },
  }],
})

/**
 * Each HTML table cell is formatted on its own, so a literal `*` or `_` must not pair with one in
 * another cell (e.g. `7*24` in one cell and `a*b` in the next). Only delimiters the lexer reads as
 * text are escaped; formatting, code, math, links and attributes stay. The escapes are kept on save:
 * removing them would let the cells pair again on the next load.
 */
function escapeHtmlCellDelimiters(md: string): string {
  if (!/<t[dh]\b/.test(md) || !/[*_]/.test(md)) return md
  const masked = maskNonProse(md)
  const cells: Array<{ tag: HtmlTag; cursor: number; body: string }> = []
  const escapes: number[] = []
  for (const tag of scanHtmlTags(masked)) {
    if (tag.escaped || !tag.attrsOk || (tag.name !== 'td' && tag.name !== 'th')) continue
    if (!tag.closing && !tag.selfClosing) {
      cells.push({ tag, cursor: tag.gtIndex + 1, body: '' })
    } else if (tag.closing && cells.at(-1)?.tag.name === tag.name) {
      const cell = cells.pop()!
      const body = cell.body + md.slice(cell.cursor, tag.start)
      let offset = cell.tag.gtIndex + 1
      for (const token of Lexer.lexInline(body, htmlCellMarkdown.defaults)) {
        if (token.type === 'text') {
          for (const match of token.raw.matchAll(/\\[\s\S]|[*_]/g)) {
            if (match[0].length === 1) escapes.push(offset + match.index)
          }
        }
        offset += token.raw.length
      }

      // Nested cells are handled on their own; mask them so the outer cell does not pair across them.
      const parent = cells.at(-1)
      if (parent) {
        parent.body += md.slice(parent.cursor, cell.tag.start) + ' '.repeat(tag.gtIndex + 1 - cell.tag.start)
        parent.cursor = tag.gtIndex + 1
      }
    }
  }
  let out = md
  for (const at of escapes.sort((a, b) => b - a)) out = out.slice(0, at) + '\\' + out.slice(at)
  return out
}

/**
 * Escape a bare `<` to `\<` unless MDXEditor can render what it opens. MDX reads any `<` as the
 * start of JSX, so `pipe <1500mm` fails to parse, and a tag name MDXEditor has no visitor for
 * (`<MSG>`) makes the whole document fail. Kept as is:
 * - a renderable tag name (see MDX_RENDERABLE_TAGS), e.g. `<u>`, `</b>`, `<br />`, `<img … />`;
 * - `<` followed by whitespace or the end of the line (MDX reads it as text);
 * - `<` opening a link destination `](<…>)`.
 * Autolinks `<https://…>` are escaped too: autolinks are disabled under MDX and break the document.
 * An already escaped `\<` (odd number of backslashes) is not escaped again. Code fences, inline code,
 * front matter and `$$` blocks are skipped (see mapProseSegments).
 */
export function escapeBareLt(md: string): string {
  return mapProseSegments(md, (seg) =>
    seg.replace(BARE_LT_RE, (m, slashes: string, offset: number, whole: string) =>
      // An odd number of backslashes means the `<` is already escaped.
      slashes.length % 2 === 1 || keepsBareLt(whole.slice(offset + slashes.length), whole.slice(0, offset))
        ? m
        : `${slashes}\\<`,
    ),
  )
}

const BARE_LT_RE = /(\\*)</g

/**
 * Tag names MDXEditor renders (lower case, exact match): its exported `htmlTags` plus `img`, which
 * has a dedicated visitor. Copied rather than imported so this module does not pull in the editor.
 */
export const MDX_RENDERABLE_TAGS: ReadonlySet<string> = new Set([
  'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio', 'b', 'base', 'bdi', 'bdo', 'blockquote', 'body',
  'br', 'button', 'canvas', 'caption', 'cite', 'code', 'col', 'colgroup', 'data', 'datalist', 'dd', 'del',
  'details', 'dfn', 'dialog', 'div', 'dl', 'dt', 'em', 'embed', 'fieldset', 'figcaption', 'figure', 'footer',
  'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'i', 'iframe', 'img',
  'input', 'ins', 'kbd', 'label', 'legend', 'li', 'link', 'main', 'map', 'mark', 'meta', 'meter', 'nav',
  'noscript', 'object', 'ol', 'optgroup', 'option', 'output', 'p', 'param', 'picture', 'pre', 'progress', 'q',
  'rp', 'rt', 'ruby', 's', 'samp', 'script', 'section', 'select', 'small', 'source', 'span', 'strong', 'style',
  'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'time',
  'title', 'tr', 'track', 'u', 'ul', 'var', 'video', 'wbr',
])

const TAG_NAME_AT_LT_RE = /^<\/?([A-Za-z][A-Za-z0-9.:-]*)(?=[\s/>]|$)/

const DEST_OPEN_BEFORE_LT_RE = /\]\([ \t]*$/

/** Whether a `<` (at the start of `rest`, after `before`) may stay bare. Shared by escape and unescape. */
function keepsBareLt(rest: string, before: string): boolean {
  // A link destination in angle brackets: `](<path with spaces>)`.
  if (DEST_OPEN_BEFORE_LT_RE.test(before)) return true
  const next = rest[1]
  // End of line or whitespace after `<`: MDX reads it as text.
  if (next === undefined || /\s/.test(next)) return true
  const name = TAG_NAME_AT_LT_RE.exec(rest)?.[1]
  return name !== undefined && MDX_RENDERABLE_TAGS.has(name)
}

/** Save-time reverse of escapeBareLt, with the same rules and skipped regions; also see recoverCommentClose. */
export function unescapeBareLt(md: string): string {
  return recoverCommentClose(
    mapProseSegments(md, (seg) =>
      seg.replace(BARE_LT_RE, (m, slashes: string, offset: number, whole: string) =>
        slashes.length % 2 === 1 &&
        !keepsBareLt(whole.slice(offset + slashes.length), whole.slice(0, offset))
          ? `${slashes.slice(1)}<`
          : m,
      ),
    ),
  )
}

/**
 * HTML void elements. MDX treats `<img src="x">` as an open tag waiting for `</img>` and fails;
 * normalizeVoidTags adds the self-closing slash instead of escaping (escaping would hide every image).
 */
const VOID_TAGS: ReadonlySet<string> = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])

/** One scanned HTML tag. Positions index the original text (the mask has the same length). */
interface HtmlTag {
  /** Index of `<` (not counting leading backslashes). */
  start: number
  /** Index of the closing `>`; equals `start` when unterminated. */
  gtIndex: number
  /** A quote in the attributes never closes, so no `>` is found before the end of the file. */
  unterminated: boolean
  /** An odd number of backslashes precedes `<`: already literal text for MDX. */
  escaped: boolean
  /** `</x>` form. */
  closing: boolean
  /** `<x />` form. */
  selfClosing: boolean
  name: string
  /** Whether the attribute string is valid MDX-JSX (see MDX_ATTRS_RE). */
  attrsOk: boolean
}

/** Tag name as MDX-JSX reads it (`_` and `$` are name characters). Deliberately wider than TAG_NAME_AT_LT_RE. */
const TAG_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$.:-]*/

/**
 * Attribute strings MDX-JSX accepts: `name`, `name="v"` or `name='v'`. Stricter than MDX on purpose
 * (no `{expressions}`): HTML fragments never need them, and erring strict only escapes one more
 * fragment. Rejects `colspan=2` (unquoted value), which makes MDX fail.
 */
const MDX_ATTRS_RE = /^(?:\s+[A-Za-z_$][A-Za-z0-9_$.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*\s*$/

const PROSE_MARK = ' '

/**
 * A mask with the same length as `md`: prose characters kept, code, inline code, front matter and
 * `$$` blocks replaced by spaces. Derived from mapProseSegments so both agree on what is prose.
 * HTML balance spans lines and blank lines, so tags are scanned on the whole masked text.
 */
function maskNonProse(md: string): string {
  const flags = mapProseSegments(md, (seg) => PROSE_MARK.repeat(seg.length))
  const out: string[] = new Array(md.length)
  for (let i = 0; i < md.length; i++) out[i] = flags[i] === PROSE_MARK ? md[i] : ' '
  return out.join('')
}

/** Scan every HTML tag in the masked text. A `>` inside a quoted attribute value does not end the tag. */
function scanHtmlTags(masked: string): HtmlTag[] {
  const tags: HtmlTag[] = []
  for (let i = masked.indexOf('<'); i !== -1; i = masked.indexOf('<', i + 1)) {
    let slashes = 0
    while (i - slashes - 1 >= 0 && masked[i - slashes - 1] === '\\') slashes++
    let j = i + 1
    const closing = masked[j] === '/'
    if (closing) j++
    const name = TAG_NAME_RE.exec(masked.slice(j))?.[0]
    if (name === undefined) continue
    j += name.length
    let quote: string | null = null
    let gt = -1
    for (let k = j; k < masked.length; k++) {
      const c = masked[k]
      if (quote !== null) {
        if (c === quote) quote = null
      } else if (c === '"' || c === "'") {
        quote = c
      } else if (c === '>') {
        gt = k
        break
      }
    }
    if (gt === -1) {
      // Unclosed quote up to the end of the file: MDX fails here too, so record a broken token.
      tags.push({
        start: i,
        gtIndex: i,
        unterminated: true,
        escaped: slashes % 2 === 1,
        closing,
        selfClosing: false,
        name,
        attrsOk: false,
      })
      continue
    }
    const raw = masked.slice(j, gt)
    const selfClosing = /\/\s*$/.test(raw)
    const attrs = selfClosing ? raw.replace(/\/\s*$/, '') : raw
    tags.push({
      start: i,
      gtIndex: gt,
      unterminated: false,
      escaped: slashes % 2 === 1,
      closing,
      selfClosing,
      name,
      // A closing tag can have neither attributes nor a self-closing slash.
      attrsOk: (!closing || (attrs.trim() === '' && !selfClosing)) && MDX_ATTRS_RE.test(attrs),
    })
    i = gt
  }
  return tags
}

/** Tags from an empty stack back to an empty stack, e.g. a whole `<table>…</table>`. */
interface TagGroup {
  tags: HtmlTag[]
  /** Something in the group MDX cannot parse: unbalanced, invalid attributes, or an open void element. */
  broken: boolean
}

/**
 * Split tags into groups by a tag stack and flag the groups MDX cannot parse. Groups are isolated so
 * one broken table is escaped while the good ones still render. A closing tag that does not match
 * the top searches down the stack (HTML-style recovery) instead of blocking the rest of the document.
 */
function groupHtmlTags(tags: HtmlTag[]): TagGroup[] {
  const groups: TagGroup[] = []
  const stack: HtmlTag[] = []
  let current: HtmlTag[] = []
  let broken = false
  for (const t of tags) {
    current.push(t)
    if (!t.attrsOk) broken = true
    if (t.unterminated) {
      // Half a tag takes no part in nesting; marking the group broken is enough.
    } else if (t.closing) {
      let at = -1
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].name === t.name) {
          at = k
          break
        }
      }
      if (at === -1) broken = true
      else {
        if (at !== stack.length - 1) broken = true
        stack.length = at
      }
    } else if (!t.selfClosing) {
      // A void element still open here could not be self-closed by normalizeVoidTags (invalid attributes).
      if (VOID_TAGS.has(t.name)) broken = true
      else stack.push(t)
    }
    if (stack.length === 0 && current.length > 0) {
      groups.push({ tags: current, broken })
      current = []
      broken = false
    }
  }
  if (current.length > 0) groups.push({ tags: current, broken: true })
  return groups
}

/** `<img src="a.png">` → `<img src="a.png" />`. One-way; tags with invalid attributes are left to escapeUnbalancedHtml. */
function normalizeVoidTags(md: string): string {
  const targets = scanHtmlTags(maskNonProse(md)).filter(
    (t) => !t.escaped && !t.closing && !t.selfClosing && t.attrsOk && VOID_TAGS.has(t.name),
  )
  if (targets.length === 0) return md
  let out = md
  for (let i = targets.length - 1; i >= 0; i--) {
    const at = targets[i].gtIndex
    out = `${out.slice(0, at)}${/\s$/.test(out.slice(0, at)) ? '/' : ' /'}${out.slice(at)}`
  }
  return out
}

/**
 * Escape whole groups of HTML that MDX cannot parse (e.g. a table row missing a `<td>`), so they
 * show as literal text instead of the whole document failing. Reversed on save by
 * unescapeUnbalancedHtml. Runs after escapeBareLt, which escapes upper-case tags first and leaves
 * the lower-case orphans for this step.
 */
export function escapeUnbalancedHtml(md: string): string {
  const tags = scanHtmlTags(maskNonProse(md)).filter((t) => !t.escaped)
  if (tags.length === 0) return md
  const bad = groupHtmlTags(tags).filter((g) => g.broken)
  if (bad.length === 0) return md
  const offsets = bad.flatMap((g) => g.tags.map((t) => t.start))
  let out = md
  for (let i = offsets.length - 1; i >= 0; i--) out = `${out.slice(0, offsets[i])}\\${out.slice(offsets[i])}`
  return out
}

/**
 * Save-time reverse of escapeUnbalancedHtml, using the same balance analysis. Within one block
 * (separated by blank lines) a run of escaped tags is restored only if, read as real tags, it is
 * still broken, and:
 * - several tags: at least one closing tag is among them;
 * - a single tag: its syntax itself is invalid (`\<img src\=x>`). A valid lone `\<u>` is literal
 *   text the user typed and stays escaped.
 * Known limit: a lone, valid but unclosed tag (`<div>`) cannot be told apart from typed text.
 */
export function unescapeUnbalancedHtml(md: string): string {
  const masked = maskNonProse(md)
  const escaped = scanHtmlTags(masked).filter((t) => t.escaped)
  if (escaped.length === 0) return md
  // Spans to restore: [leading backslash, after `>`).
  const spans: Array<[number, number]> = []
  for (const [from, to] of blockRanges(masked)) {
    const group = escaped.filter((t) => t.start >= from && t.start < to)
    if (group.length === 0) continue
    // Restore renderable names only; names escapeBareLt escaped belong to unescapeBareLt. The balance
    // check below still looks at the whole group (mixed case `<TD>a</td>` needs the upper-case tags).
    const claimable = group.filter((t) => MDX_RENDERABLE_TAGS.has(t.name))
    if (claimable.length === 0) continue
    // A single tag only when its syntax is invalid; several tags only with a closing tag.
    if (group.length === 1 ? group[0].attrsOk : !group.some((t) => t.closing)) continue
    if (!groupHtmlTags(group).some((g) => g.broken)) continue
    for (const t of claimable) {
      // An unterminated tag's body runs up to the next tag, so serializer escapes in it are restored too.
      const next = group[group.indexOf(t) + 1]
      spans.push([t.start - 1, t.unterminated ? (next?.start ?? to + 1) - 1 : t.gtIndex + 1])
    }
  }
  if (spans.length === 0) return md
  let out = md
  for (let i = spans.length - 1; i >= 0; i--) {
    const [from, to] = spans[i]
    out = out.slice(0, from) + md.slice(from + 1, to).replace(TAG_BODY_ESCAPE_RE, '$1') + out.slice(to)
  }
  return out
}

/**
 * Markdown escapes the serializer adds inside an escaped tag (`colspan=2` saves as `colspan\=2`).
 * Removed only inside the restored tag spans, never in prose.
 */
const TAG_BODY_ESCAPE_RE = /\\([^\p{L}\p{N}\s])/gu

/** Blocks separated by blank lines, as [start, end) ranges. */
function blockRanges(masked: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  const re = /\n[ \t]*\n/g
  let start = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(masked)) !== null) {
    ranges.push([start, m.index])
    start = m.index + m[0].length
    re.lastIndex = start
  }
  ranges.push([start, masked.length])
  return ranges
}

/**
 * Escape single `~`. MDXEditor enables GFM single-tilde strikethrough, so `1.8~2.0m and 27.6~27.8m`
 * pairs into strikethrough and saves as `~~`. Only runs of exactly one `~` are escaped; `~~x~~` and
 * `~~~` fences are untouched, and an already escaped `\~` is not escaped again.
 */
export function escapeSingleTilde(md: string): string {
  return mapProseSegments(md, (seg) =>
    seg.replace(/(\\*)(~+)/g, (m, slashes: string, tildes: string) =>
      tildes.length !== 1 || slashes.length % 2 === 1 ? m : `${slashes}\\~`,
    ),
  )
}

/**
 * Save-time reverse of escapeSingleTilde. Unlike unescapeBareLt it also removes `\~` the serializer
 * adds to every `~`, which renders the same and would otherwise spread through the file.
 */
export function unescapeSingleTilde(md: string): string {
  return mapProseSegments(md, (seg) =>
    seg.replace(/(\\+)(~+)/g, (m, slashes: string, tildes: string) =>
      tildes.length === 1 && slashes.length % 2 === 1 ? `${slashes.slice(1)}~` : m,
    ),
  )
}

/**
 * The serializer escapes a line-leading `-`, turning a comment's closing line `-->` into `\-->`.
 * Restore exactly that sequence at line start; other `\-` stay.
 */
export function recoverCommentClose(md: string): string {
  return md.replace(/^([ \t]*)\\(-->)/gm, '$1$2')
}

/**
 * Escape every `$` that does not start inline math (see matchInlineMathAt), so MDX's math extension
 * does not read "costs $100 and $200" as math. Must run after mathToFence. Not part of toEditorMarkdown
 * by default; reversed by unescapeNonMathDollar.
 */
export function escapeNonMathDollar(md: string): string {
  if (!md.includes('$')) return md
  return mapProseSegments(md, (seg) => {
    let out = ''
    let i = 0
    while (i < seg.length) {
      if (seg[i] === '\\') {
        out += seg.slice(i, i + 2)
        i += 2
        continue
      }
      if (seg[i] === '$') {
        const hit = matchInlineMathAt(seg.slice(i))
        if (hit) {
          out += hit.raw
          i += hit.raw.length
          continue
        }
        out += '\\$'
        i += 1
        continue
      }
      out += seg[i]
      i += 1
    }
    return out
  })
}

/** Save-time reverse of escapeNonMathDollar, also removing `\$` added by the serializer. */
export function unescapeNonMathDollar(md: string): string {
  return mapProseSegments(md, (seg) =>
    seg.replace(/(\\+)\$/g, (m, slashes: string) => (slashes.length % 2 === 1 ? `${slashes.slice(1)}$` : m)),
  )
}

/**
 * Apply `fn` to prose only, line by line, skipping front matter, code fences, `$$` math blocks and
 * inline code. Escape and unescape share it so they skip the same regions. Indented blocks are prose:
 * MDX disables indented code.
 */
export function mapProseSegments(md: string, fn: (seg: string) => string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let i = 0
  // Front matter.
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) {
      out.push(...lines.slice(0, end + 1))
      i = end + 1
    }
  }
  let inFence = false
  let inMath = false
  for (; i < lines.length; i++) {
    const line = lines[i]
    if (!inMath && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      out.push(line)
      continue
    }
    if (!inFence && line.trim() === '$$') {
      inMath = !inMath
      out.push(line)
      continue
    }
    if (inFence || inMath) {
      out.push(line)
      continue
    }

    out.push(
      line
        .split(/(`+[^`]*`+)/g)
        .map((part, idx) => (idx % 2 === 1 ? part : fn(part)))
        .join(''),
    )
  }
  return out.join('\n')
}

/** Export options matching common markdown style: `-` bullets and rules, one-space list indent. */
export const MDX_TO_MARKDOWN_OPTIONS = { bullet: '-', rule: '-', listItemIndent: 'one' } as const

/**
 * `$$` math blocks → ```math fences for the editor (and `$$…$$` on one line → ```math inline);
 * fenceToMath reverses it on save. Code fences are left alone.
 */
export function mathToFence(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let inFence = false
  let inMath = false
  for (const line of lines) {
    if (!inMath && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      out.push(line)
      continue
    }
    if (!inFence && line.trim() === '$$') {
      out.push(inMath ? '```' : '```math')
      inMath = !inMath
      continue
    }

    // `$$…$$` on one line.
    if (!inFence && !inMath) {
      const sameLine = /^\s*\$\$(.+?)\$\$\s*$/.exec(line)
      if (sameLine) {
        out.push('```math inline', sameLine[1], '```')
        continue
      }
    }
    out.push(line)
  }
  return out.join('\n')
}

/** Save-time reverse of mathToFence. */
export function fenceToMath(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let inFence = false
  let inMath = false
  let inInlineMath = false
  let inlineBuf: string[] = []
  for (const line of lines) {
    if (!inMath && !inFence && line.trim() === '```math inline') {
      inInlineMath = true
      inlineBuf = []
      continue
    }
    if (inInlineMath) {
      if (line.trim() === '```') {
        out.push(`$$${inlineBuf.join('\n')}$$`)
        inInlineMath = false
        inlineBuf = []
      } else {
        inlineBuf.push(line)
      }
      continue
    }
    if (!inMath && !inFence && line.trim() === '```math') {
      out.push('$$')
      inMath = true
      continue
    }
    if (inMath && line.trim() === '```') {
      out.push('$$')
      inMath = false
      continue
    }
    if (!inMath && /^\s*(```|~~~)/.test(line)) inFence = !inFence
    out.push(line)
  }
  return out.join('\n')
}

/** Prepare markdown for MDXEditor. */
export function toEditorMarkdown(md: string): string {
  return mathToFence(normalizeForMdx(md))
}

/** Reverse toEditorMarkdown on save, in the opposite order. */
export function fromEditorMarkdown(md: string): string {
  return unescapeSingleTilde(unescapeBareLt(unescapeUnbalancedHtml(fenceToMath(md))))
}

/**
 * MDXEditor's export has no trailing newline: restore the loaded content's, so an untouched document
 * exports byte-for-byte and is not reported as changed.
 */
export function exportLike(md: string, loaded: string): string {
  const out = fromEditorMarkdown(md).replace(/\n+$/, '')
  const tail = /\n+$/.exec(loaded)?.[0] ?? ''
  return out + tail
}
