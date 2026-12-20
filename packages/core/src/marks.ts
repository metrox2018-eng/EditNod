import { isUniqueAt, locateAnchor } from './anchor.js'

export type MarkSeverity = 'info' | 'warn' | 'error'
export type MarkStatus = 'active' | 'dismissed' | 'applied' | 'failed_anchor'

export interface MarkInput {
  anchorText: string
  severity?: MarkSeverity
  category: string
  description: string
  /** Literal replacement text. Without a suggestion this is a note only. */
  suggestion?: string
}

/** Applied means converted to a revision, independently of its subsequent review decision. */
export interface Mark extends MarkInput {
  id: string
  docKey: string
  scanId: string
  scanTopic?: string
  severity: MarkSeverity
  status: MarkStatus
  failureReason?: 'ambiguous' | 'not_found' | 'changed'
  appliedRevisionId?: string
  baseVersion: string
  /** UTF-16 offset, or -1 for an unresolved anchor. */
  charOffset: number
  anchorLength: number
}

export function validateScan(inputs: readonly MarkInput[], topic?: string): void {
  if (topic !== undefined && typeof topic !== 'string') throw new TypeError('scan_topic must be a string')
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 10) throw new TypeError('Expected 1–10 marks')
  for (const input of inputs) {
    if (!input || typeof input.anchorText !== 'string' || input.anchorText.trim().length < 2 || input.anchorText.length > 200) {
      throw new TypeError('Expected 2–200 characters of anchor text')
    }
    for (const key of ['category', 'description', 'suggestion'] as const) {
      if (key === 'suggestion' && input[key] === undefined) continue
      if (typeof input[key] !== 'string' || !input[key].trim()) throw new TypeError(key + ' must be a non-empty string')
    }
    if (input.severity !== undefined && !['info', 'warn', 'error'].includes(input.severity)) {
      throw new TypeError('Expected severity info, warn or error')
    }
  }
}

export function locateMark(input: MarkInput, content: string): Pick<Mark, 'anchorText' | 'anchorLength' | 'charOffset' | 'status' | 'failureReason'> {
  const hit = locateAnchor(content, input.anchorText)
  const anchorText = hit.text ?? input.anchorText
  const at = isUniqueAt(content, anchorText)
  if (at === null) {
    return { anchorText, anchorLength: anchorText.length, charOffset: -1, status: 'failed_anchor',
      failureReason: hit.kind === 'not_found' ? 'not_found' : 'ambiguous' }
  }
  return { anchorText, anchorLength: anchorText.length, charOffset: at, status: 'active' }
}

/** A preceding label distinguishes identical lines that move between sections. */
export interface MarkContext {
  before: string
  after: string
  previousLine: string
}

function previousLine(content: string, lineStart: number): string {
  let end = lineStart
  while (end > 0 && /\s/.test(content[end - 1])) end--
  return end ? content.slice(content.lastIndexOf('\n', end - 1) + 1, end) : ''
}

export function markContext(content: string, offset: number, length: number): MarkContext {
  const end = offset + length
  const lineStart = offset === 0 ? 0 : content.lastIndexOf('\n', offset - 1) + 1
  const lineEnd = content.indexOf('\n', end)
  return {
    before: content.slice(lineStart, offset),
    after: content.slice(end, lineEnd < 0 ? content.length : lineEnd),
    previousLine: previousLine(content, lineStart),
  }
}

/** A host save supplies no edit ranges. Invalidate the mark if its context no longer matches. */
export function matchesMarkContext(original: MarkContext, current: MarkContext, content: string): boolean {
  const { before, after, previousLine } = original
  const wholeLine = !before && !after
  if (previousLine && previousLine !== current.previousLine) {
    // A heading or field label scopes the quote. A surviving line elsewhere also signals a move.
    const label = /^\s*#{1,6}\s|[:：]$/.test(previousLine)
    if (wholeLine || label || content.includes(previousLine)) return false
  }
  if (wholeLine) return !current.before && !current.after
  if (!current.before.endsWith(before) || !current.after.startsWith(after)) return false
  // A new prefix can shift the passage, but a repeated prefix can indicate a different field.
  return !before || current.before === before || isUniqueAt(content, before) !== null
}
