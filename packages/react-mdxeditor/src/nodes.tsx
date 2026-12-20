/** Review nodes. All are view-only: the export visitors in plugin.ts keep the markdown export unchanged. */
import {
  $applyNodeReplacement,
  DecoratorNode,
  ElementNode,
  type EditorConfig,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedElementNode,
  type SerializedLexicalNode,
  type Spread,
} from 'lexical'
import type { MarkSeverity } from '@editnod/core'
import { MarkNode, type SerializedMarkNode } from '@lexical/mark'
import React, { useEffect, useState } from 'react'
import { getReviewContext } from './context.js'
import { defaultLabels, type ReviewLabels } from './labels.js'

/** Sentinel id: the wrapped text covers its whole block, so the host block is hidden by CSS. */
export const BLOCK_REPLACED_MARK = 'rl-block-replaced'

/**
 * Marks the text of a block that a revision replaces. With the sentinel id it gets `.rl-del-block`,
 * and CSS `:has()` hides the host block; the old text is shown in the card instead.
 * The wrapped text is the document's own text and exports unchanged.
 */
export class ChangeSegNode extends MarkNode {
  static getType(): string {
    return 'rl-change-seg'
  }

  static clone(node: ChangeSegNode): ChangeSegNode {
    return new ChangeSegNode(node.getIDs(), node.__key)
  }

  constructor(ids: string[], key?: NodeKey) {
    super(ids, key)
  }

  getDiffId(): string {
    return this.getIDs()[0] ?? ''
  }

  createDOM(config: EditorConfig): HTMLElement {
    const el = super.createDOM(config)
    el.setAttribute('data-diff-id', this.getDiffId())
    if (this.getIDs().includes(BLOCK_REPLACED_MARK)) el.classList.add('rl-del-block')
    return el
  }

  exportJSON(): SerializedMarkNode {
    return { ...super.exportJSON(), type: 'rl-change-seg' }
  }

  static importJSON(json: SerializedMarkNode): ChangeSegNode {
    return new ChangeSegNode(json.ids).updateFromJSON(json) as ChangeSegNode
  }
}

type SerializedSeverityMark = Spread<{ severity: MarkSeverity }, SerializedMarkNode>

/** An annotation wraps ordinary editable text without adding markdown syntax. */
export class SeverityMarkNode extends MarkNode {
  __severity: MarkSeverity

  static getType(): string { return 'rl-severity-mark' }

  static clone(node: SeverityMarkNode): SeverityMarkNode {
    return new SeverityMarkNode(node.getIDs(), node.__severity, node.__key)
  }

  constructor(ids: string[], severity: MarkSeverity, key?: NodeKey) {
    super(ids, key)
    this.__severity = severity
  }

  createDOM(config: EditorConfig): HTMLElement {
    const el = super.createDOM(config)
    el.classList.add('rl-mark', 'rl-mark-' + this.__severity)
    el.dataset.markId = this.getIDs()[0]
    return el
  }

  exportJSON(): SerializedSeverityMark {
    return { ...super.exportJSON(), type: SeverityMarkNode.getType(), severity: this.__severity }
  }

  static importJSON(json: SerializedSeverityMark): SeverityMarkNode {
    return new SeverityMarkNode(json.ids, json.severity).updateFromJSON(json)
  }
}

type SerializedReplacedBlock = Spread<{ diffId: string }, SerializedElementNode>

/**
 * Block-level host for a replaced structured block. Tables, code blocks and images are decorator
 * nodes without text, so they cannot be wrapped in a ChangeSegNode. The block is moved into this host,
 * which carries `.rl-del-block` itself. The block is only re-parented, never changed, and the export
 * visitor emits its children; wipeReview moves it back.
 */
export class ReplacedBlockNode extends ElementNode {
  __diffId: string

  static getType(): string {
    return 'rl-replaced-block'
  }

  static clone(n: ReplacedBlockNode): ReplacedBlockNode {
    return new ReplacedBlockNode(n.__diffId, n.__key)
  }

  constructor(diffId: string, key?: NodeKey) {
    super(key)
    this.__diffId = diffId
  }

  getDiffId(): string {
    return this.getLatest().__diffId
  }

  createDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = 'rl-del-block'
    el.setAttribute('data-diff-id', this.__diffId)
    return el
  }

  updateDOM(): boolean {
    return false
  }

  isInline(): boolean {
    return false
  }

  /** An empty host has no meaning: once unwrapped it must disappear. */
  canBeEmpty(): boolean {
    return false
  }

  exportJSON(): SerializedReplacedBlock {
    return { ...super.exportJSON(), type: 'rl-replaced-block', diffId: this.__diffId }
  }

  static importJSON(json: SerializedReplacedBlock): ReplacedBlockNode {
    return new ReplacedBlockNode(json.diffId).updateFromJSON(json) as ReplacedBlockNode
  }
}

/** Heading level from leading `#` (0 when not a heading). */
function headingLevel(line: string): number {
  const m = /^\s*(#{1,6})\s/.exec(line)
  return m ? m[1].length : 0
}

const IMAGE_RE = /!\[([^\]]*)\]\(([^)]*)\)/g

type ImageResolver = (src: string) => Promise<string>

/** A scheme (http:, data:, ...), a protocol-relative `//host` or a backslash path: not relative to the document. */
const ABSOLUTE_SRC_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\)/i

/**
 * An image inside a card. Its src is relative to the markdown file, so it goes through the host's
 * resolver. Without one, or when it fails, a relative src is used as is; an absolute URL is shown as
 * text and not loaded, because a proposal comes from a model and merely showing the card must not
 * fetch a URL the model chose. A host that wants remote images returns them from `resolveImage`.
 */
function BandImage({ src, alt, resolve }: { src: string; alt: string; resolve?: ImageResolver }): React.JSX.Element {
  const fallback = ABSOLUTE_SRC_RE.test(src.trim()) ? '' : src
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    if (!resolve) {
      setUrl(fallback)
      return
    }
    void resolve(src)
      .then((u) => {
        if (!cancelled) setUrl(u || fallback)
      })
      .catch(() => {
        if (!cancelled) setUrl(fallback)
      })
    return () => {
      cancelled = true
    }
  }, [src, fallback, resolve])
  if (url === null) return <span className="rl-nb-img-loading">{alt || src}</span>
  if (url === '') return <span className="rl-nb-img-blocked">{alt ? `${alt} (${src})` : src}</span>
  return <img className="rl-nb-img" src={url} alt={alt} />
}

/** Split out images from a line; the other pieces go to `rest`. Returns null when the line has no image. */
function renderWithImages(line: string, resolve: ImageResolver | undefined, rest: (chunk: string, key: number) => React.ReactNode): React.ReactNode {
  const out: React.ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  IMAGE_RE.lastIndex = 0
  while ((m = IMAGE_RE.exec(line)) !== null) {
    if (m.index > last) out.push(rest(line.slice(last, m.index), last))
    out.push(<BandImage key={m.index} src={m[2]} alt={m[1]} resolve={resolve} />)
    last = m.index + m[0].length
  }
  if (out.length === 0) return null
  if (last < line.length) out.push(rest(line.slice(last), last))
  return out
}

/** Old text only loses its line-leading markers; it is what goes away, so it stays plain (images excepted). */
function stripMarks(line: string): string {
  return line.replace(/^\s*#{1,6}\s+/, '').replace(/^\s*(?:[-*+]|\d+[.、])\s+/, '')
}

/**
 * Minimal inline markdown for new text: strip line markers, render images, `**bold**` and `` `code` ``
 * as elements, leave everything else as typed. Returns React elements: no innerHTML, so text from a
 * model cannot inject markup.
 */
function renderMdLine(line: string, resolve: ImageResolver | undefined): React.ReactNode {
  const stripped = line.replace(/^\s*#{1,6}\s+/, '').replace(/^\s*(?:[-*+]|\d+[.、])\s+/, '')
  if (!stripped) return '\u00a0'
  const out: React.ReactNode[] = []
  const re = /!\[([^\]]*)\]\(([^)]*)\)|\*\*(.+?)\*\*|`([^`]+)`/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped)) !== null) {
    if (m.index > last) out.push(stripped.slice(last, m.index))
    if (m[1] !== undefined) out.push(<BandImage key={m.index} src={m[2]} alt={m[1]} resolve={resolve} />)
    else if (m[3] !== undefined) out.push(<strong key={m.index}>{m[3]}</strong>)
    else out.push(<code key={m.index}>{m[4]}</code>)
    last = m.index + m[0].length
  }
  if (last < stripped.length) out.push(stripped.slice(last))
  return out
}

/**
 * Segments of a band: fenced code, tables and plain lines. Uses the same rules as `anchorLines` in
 * locate.ts (fences are ``` or ~~~; table rows start with `|`; alignment rows are dropped).
 */
type BandSeg = { kind: 'fence'; lang: string; code: string } | { kind: 'table'; rows: string[][] } | { kind: 'lines'; lines: string[] }

function isTableDelimiterRow(cells: readonly string[]): boolean {
  return cells.every((c) => /^:?-+:?$/.test(c.replace(/\s/g, '')))
}

/** Only lines starting with `|` are table rows; a sentence containing a pipe is not. */
function tableCells(line: string): string[] | null {
  const t = line.trim()
  if (!t.startsWith('|')) return null
  const cells = t.split('|').slice(1)
  if (cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop()
  return cells.length > 0 ? cells.map((c) => c.trim()) : null
}

export function splitBandSegments(text: string): BandSeg[] {
  const out: BandSeg[] = []
  let lines: string[] = []
  let rows: string[][] = []
  const flushLines = (): void => {
    if (lines.length > 0) out.push({ kind: 'lines', lines })
    lines = []
  }
  const flushRows = (): void => {
    if (rows.length > 0) out.push({ kind: 'table', rows })
    rows = []
  }
  let fence: string | null = null
  let lang = ''
  let code: string[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (fence !== null) {
      if (trimmed.startsWith(fence)) {
        out.push({ kind: 'fence', lang, code: code.join('\n') })
        fence = null
        code = []
      } else code.push(line)
      continue
    }
    const opening = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
    if (opening) {
      flushLines()
      flushRows()
      fence = opening[1]
      lang = opening[2].trim().split(/\s+/)[0] ?? ''
      continue
    }
    const cells = tableCells(line)
    if (cells) {
      flushLines()
      if (!isTableDelimiterRow(cells)) rows.push(cells)
      continue
    }
    flushRows()
    lines.push(line)
  }
  // Unclosed fence (truncated text): keep the code received so far.
  if (fence !== null && code.length > 0) out.push({ kind: 'fence', lang, code: code.join('\n') })
  flushRows()
  flushLines()
  return out
}

/** Drop blank lines at the start and end: an insert carries newlines that pad it against its neighbours. */
function trimBlankLines(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '')
}

/** One band's body. The sign goes on the band's first line only. */
function BandBody({ text, sign, lineClass, resolve }: { text: string; sign: string; lineClass: boolean; resolve?: ImageResolver }): React.JSX.Element {
  let first = true
  const takeSign = (): string => {
    if (!first) return ''
    first = false
    return sign
  }
  return (
    <>
      {splitBandSegments(trimBlankLines(text)).map((seg, i) => {
        if (seg.kind === 'fence') {
          return (
            <div className="rl-nb-line" key={i}>
              <span className="rl-nb-sign" aria-hidden="true">{takeSign()}</span>
              <span className="rl-nb-text">
                <pre className="rl-nb-code">{seg.code}</pre>
              </span>
            </div>
          )
        }
        if (seg.kind === 'table') {
          const [head, ...body] = seg.rows
          return (
            <div className="rl-nb-line" key={i}>
              <span className="rl-nb-sign" aria-hidden="true">{takeSign()}</span>
              <span className="rl-nb-text">
                <table className="rl-nb-table">
                  <thead>
                    <tr>{head.map((c, j) => <th key={j}>{renderMdLine(c, resolve)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {body.map((row, r) => (
                      <tr key={r}>{row.map((c, j) => <td key={j}>{renderMdLine(c, resolve)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </span>
            </div>
          )
        }
        return seg.lines.map((line, j) => (
          <div
            className={`rl-nb-line${lineClass && headingLevel(line) ? ` h${headingLevel(line)}` : ''}${lineClass && /^\s*(?:[-*+]|\d+[.、])\s/.test(line) ? ' li' : ''}`}
            key={`${i}-${j}`}
          >
            <span className="rl-nb-sign" aria-hidden="true">{takeSign()}</span>
            <span className="rl-nb-text">
              {lineClass
                ? renderMdLine(line, resolve)
                : (renderWithImages(line, resolve, (chunk, k) => <React.Fragment key={k}>{stripMarks(chunk)}</React.Fragment>) ?? stripMarks(line))}
            </span>
          </div>
        ))
      })}
    </>
  )
}

// Keep Markdown and substantial rewrites in the full two-band renderer. Compare complete
// words so "respond" → "responds" is legible even when only the final letter changes.
function inlineReplacement(before: string, after: string): React.JSX.Element | null {
  if (before.length > 1024 || after.length > 1024) return null
  const plain = /^[\p{L}\p{M}\p{N} ,.'’?!:;，。！？]+$/u
  if (!plain.test(before) || !plain.test(after) || stripMarks(before) !== before || stripMarks(after) !== after) return null
  const tokens = /[\p{L}\p{M}\p{N}]+|./gu
  const a = before.match(tokens)!
  const b = after.match(tokens)!
  let start = 0
  let endA = a.length
  let endB = b.length
  while (start < endA && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  if (start === 0 && endA === a.length) return null
  const removed = a.slice(start, endA).join('')
  const added = b.slice(start, endB).join('')
  const short = /^[\p{L}\p{M}\p{N}]+(?: [\p{L}\p{M}\p{N}]+){0,2}$/u
  if (!short.test(removed) || !short.test(added) || Math.max(removed.length, added.length) > 32) return null
  return (
    <div className="rl-nb-inline">
      {a.slice(0, start).join('')}
      <del>{removed}</del><span> → </span><ins>{added}</ins>
      {a.slice(endA).join('')}
    </div>
  )
}

function CheckIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function XIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export interface NewBlockProps {
  diffId: string
  oldText: string
  newText: string
  /** Root editor whose review context supplies handlers, labels and the image resolver. */
  editor?: LexicalEditor
  /** Overrides the context's labels. */
  labels?: ReviewLabels
  /** Overrides the context's image resolver. */
  resolveImage?: ImageResolver
}

/**
 * The review card: action row, then the old text in a removal band and the new text in an addition
 * band. Labels and the image resolver are read when rendering; accept and reject handlers are read at
 * click time, so a host can replace them without redrawing the cards. Without a context the buttons are disabled.
 */
export function NewBlock({ diffId, oldText, newText, editor, labels, resolveImage }: NewBlockProps): React.JSX.Element {
  const ctx = editor ? getReviewContext(editor) : null
  const text = labels ?? ctx?.labels ?? defaultLabels
  const resolve = resolveImage ?? ctx?.resolveImage
  const inline = ctx?.inlineReplacements && inlineReplacement(oldText, newText)
  // Blank lines of the old text do not go into the removal band; new text keeps them as paragraph breaks.
  const delText = oldText
    .split('\n')
    .filter((l) => l.trim())
    .join('\n')
  return (
    <div className="rl-new-block" data-diff-id={diffId} contentEditable={false}>
      <div className="rl-nb-actions">
        <button
          type="button"
          className="rl-rv-btn acc"
          title={text.acceptTitle ?? defaultLabels.acceptTitle}
          disabled={!ctx}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (editor ? getReviewContext(editor) : null)?.onAccept(diffId)}
        >
          <CheckIcon />
          {text.accept}
        </button>
        <button
          type="button"
          className="rl-rv-btn rej"
          title={text.rejectTitle ?? defaultLabels.rejectTitle}
          disabled={!ctx}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (editor ? getReviewContext(editor) : null)?.onReject(diffId)}
        >
          <XIcon />
          {text.reject}
        </button>
      </div>
      {inline || (
        <>
          {delText.length > 0 && (
            <div className="rl-nb-band del">
              <BandBody text={delText} sign="−" lineClass={false} resolve={resolve} />
            </div>
          )}
          <div className="rl-nb-band add">
            <BandBody text={newText} sign="+" lineClass resolve={resolve} />
          </div>
        </>
      )}
    </div>
  )
}

type SerializedNewBlock = Spread<{ diffId: string; oldText: string; newText: string }, SerializedLexicalNode>

/** The card node, inserted next to the block it replaces or is inserted beside. Exports nothing. */
export class NewBlockNode extends DecoratorNode<React.JSX.Element> {
  __diffId: string
  __oldText: string
  __newText: string

  static getType(): string {
    return 'rl-new-block'
  }

  static clone(n: NewBlockNode): NewBlockNode {
    return new NewBlockNode(n.__diffId, n.__oldText, n.__newText, n.__key)
  }

  constructor(diffId: string, oldText: string, newText: string, key?: NodeKey) {
    super(key)
    this.__diffId = diffId
    this.__oldText = oldText
    this.__newText = newText
  }

  getDiffId(): string {
    return this.getLatest().__diffId
  }

  isInline(): boolean {
    return false
  }

  isIsolated(): boolean {
    return true
  }

  createDOM(): HTMLElement {
    // The inner `.rl-new-block` is rendered by React later; this host marker is available synchronously.
    const el = document.createElement('div')
    el.className = 'rl-nb-host'
    el.setAttribute('data-diff-id', this.__diffId)
    return el
  }

  updateDOM(): boolean {
    return false
  }

  decorate(editor: LexicalEditor): React.JSX.Element {
    return <NewBlock diffId={this.__diffId} oldText={this.__oldText} newText={this.__newText} editor={editor} />
  }

  exportJSON(): SerializedNewBlock {
    return { type: 'rl-new-block', version: 1, diffId: this.__diffId, oldText: this.__oldText, newText: this.__newText }
  }

  static importJSON(j: SerializedNewBlock): NewBlockNode {
    return $applyNodeReplacement(new NewBlockNode(j.diffId, j.oldText, j.newText))
  }
}

export function $isChangeSegNode(node: LexicalNode | null | undefined): node is ChangeSegNode {
  return node instanceof ChangeSegNode
}
export function $isNewBlockNode(node: LexicalNode | null | undefined): node is NewBlockNode {
  return node instanceof NewBlockNode
}
export function $isReplacedBlockNode(node: LexicalNode | null | undefined): node is ReplacedBlockNode {
  return node instanceof ReplacedBlockNode
}
