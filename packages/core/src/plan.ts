
import type { DiffOp } from './types.js'

export type { DiffOp }

/** Apply a single edit at a UTF-16 offset. Inserts keep the anchor text. */
export function applyOp(content: string, offset: number, anchorLen: number, newText: string, op: DiffOp): string {
  if (op === 'replace') return content.slice(0, offset) + newText + content.slice(offset + anchorLen)
  if (op === 'insert_after') return content.slice(0, offset + anchorLen) + newText + content.slice(offset + anchorLen)
  if (op === 'insert_before') return content.slice(0, offset) + newText + content.slice(offset)
  throw new Error(`unknown diff op: ${String(op)}`)
}

/** The part of an edit that actually changes, after stripping the common prefix and suffix. */
export interface EffectiveEdit {
  pos: number
  oldFrag: string
  newFrag: string
}

/**
 * Inserts keep the anchor. For replacements strip the common prefix and suffix.
 * Example: '- man-day' → '- work-day' gives { pos: 2, oldFrag: 'man', newFrag: 'work' }.
 * Used to recognise the same change proposed again with a differently wrapped anchor.
 */
export function effectiveEdit(anchor: string, newText: string, op: DiffOp = 'replace'): EffectiveEdit {
  if (op === 'insert_after') return { pos: anchor.length, oldFrag: '', newFrag: newText }
  if (op === 'insert_before') return { pos: 0, oldFrag: '', newFrag: newText }
  const preMax = Math.min(anchor.length, newText.length)
  let pre = 0
  while (pre < preMax && anchor[pre] === newText[pre]) pre++
  const sufMax = Math.min(anchor.length - pre, newText.length - pre)
  let suf = 0
  while (suf < sufMax && anchor[anchor.length - 1 - suf] === newText[newText.length - 1 - suf]) suf++
  return {
    pos: pre,
    oldFrag: anchor.slice(pre, anchor.length - suf),
    newFrag: newText.slice(pre, newText.length - suf),
  }
}

/** Content-only comparison; positions are ignored. Use sameEffectiveEditAt to decide supersession. */
export function sameEffectiveEdit(a: EffectiveEdit, b: EffectiveEdit): boolean {
  return a.oldFrag === b.oldFrag && a.newFrag === b.newFrag
}

/**
 * Whether two edits make the same change at the same absolute position
 * (each edit's charOffset plus its local prefix length).
 */
export function sameEffectiveEditAt(a: EffectiveEdit, aOffset: number, b: EffectiveEdit, bOffset: number): boolean {
  return aOffset + a.pos === bOffset + b.pos && a.oldFrag === b.oldFrag && a.newFrag === b.newFrag
}

/** The fields of a pending edit that planning needs. */
export interface DiffLite {
  id: string
  charOffset: number
  anchorLength: number
  anchorText: string
  newText: string
  op: DiffOp
  createdAt: string
}

/** The original range an edit consumes and the net change in length it causes. */
export interface EditZone {
  start: number
  end: number
  delta: number
}

/**
 * - replace:       [offset, offset+anchorLength), delta newLen - anchorLength
 * - insert_after:  point at offset+anchorLength, delta newLen
 * - insert_before: point at offset, delta newLen
 * Returns null for an unknown op; planFileBatch treats that member as drifted.
 */
export function editZone(op: DiffOp, charOffset: number, anchorLength: number, newLen: number): EditZone | null {
  if (op === 'replace') return { start: charOffset, end: charOffset + anchorLength, delta: newLen - anchorLength }
  if (op === 'insert_after') {
    const p = charOffset + anchorLength
    return { start: p, end: p, delta: newLen }
  }
  if (op === 'insert_before') return { start: charOffset, end: charOffset, delta: newLen }
  return null
}

type ZoneClass = 'before' | 'after' | 'overlap'

/** Classify [o2, e2) against an edit zone: entirely before, entirely after, or overlapping. */
function classify(o2: number, e2: number, zoneStart: number, zoneEnd: number): ZoneClass {
  if (e2 <= zoneStart) return 'before'
  if (o2 >= zoneEnd) return 'after'
  return 'overlap'
}

/**
 * After an edit is applied, shift other pending edits that lie after its zone by delta;
 * edits overlapping the zone drift (their anchor was overwritten or split).
 */
export function shiftAfterAccept(
  others: DiffLite[],
  zoneStart: number,
  zoneEnd: number,
  delta: number,
): { shifted: { id: string; charOffset: number }[]; drifted: string[] } {
  const shifted: { id: string; charOffset: number }[] = []
  const drifted: string[] = []
  for (const d of others) {
    const o2 = d.charOffset
    const e2 = d.charOffset + d.anchorLength
    const kind = classify(o2, e2, zoneStart, zoneEnd)
    if (kind === 'before') continue
    if (kind === 'after') shifted.push({ id: d.id, charOffset: o2 + delta })
    else drifted.push(d.id)
  }
  return { shifted, drifted }
}

/**
 * Rebuild the final content in one left-to-right pass over accepted members, each expressed as
 * (emitPos, consumeLen, text) in original coordinates. At equal emitPos inserts (consumeLen 0) come
 * first. Overlaps are removed earlier; emitPos < cursor indicates a bug and throws.
 */
function rebuildContent(content: string, accepted: DiffLite[]): string {
  const rebuild = accepted.map((m) => {
    if (m.op === 'replace') return { emitPos: m.charOffset, consumeLen: m.anchorLength, text: m.newText }
    if (m.op === 'insert_before') return { emitPos: m.charOffset, consumeLen: 0, text: m.newText }
    return { emitPos: m.charOffset + m.anchorLength, consumeLen: 0, text: m.newText }
  })
  rebuild.sort((a, b) => (a.emitPos !== b.emitPos ? a.emitPos - b.emitPos : a.consumeLen - b.consumeLen))

  let cursor = 0
  const out: string[] = []
  for (const { emitPos, consumeLen, text } of rebuild) {
    if (emitPos > cursor) {
      out.push(content.slice(cursor, emitPos))
      cursor = emitPos
    } else if (emitPos < cursor) {
      throw new Error(`edit emitPos ${emitPos} < cursor ${cursor}: overlap leaked into rebuild`)
    }
    out.push(text)
    cursor += consumeLen
  }
  out.push(content.slice(cursor))
  return out.join('')
}

/**
 * Plan a batch of edits on one document:
 * 1. re-check each anchor against the original content (mismatch or unknown op → drifted);
 * 2. greedily accept in document order (charOffset, then createdAt, then id), dropping edits that
 *    overlap an accepted edit or repeat an insertion at the same point (→ drifted);
 * 3. rebuild the content once.
 * `zones` are the original ranges of accepted edits, for shifting pending edits outside the batch.
 */
export function planFileBatch(
  content: string,
  members: DiffLite[],
): { newContent: string; ok: string[]; drifted: string[]; zones: { start: number; end: number }[] } {
  const drifted: string[] = []
  const valid: { m: DiffLite; zone: EditZone }[] = []

  for (const m of members) {
    const zone = editZone(m.op, m.charOffset, m.anchorLength, m.newText.length)
    if (!zone) {
      drifted.push(m.id)
      continue
    }
    const actual = content.slice(m.charOffset, m.charOffset + m.anchorLength)
    if (actual !== m.anchorText) {
      drifted.push(m.id)
      continue
    }
    valid.push({ m, zone })
  }

  valid.sort((x, y) => {
    if (x.m.charOffset !== y.m.charOffset) return x.m.charOffset - y.m.charOffset
    if (x.m.createdAt !== y.m.createdAt) return x.m.createdAt < y.m.createdAt ? -1 : 1
    return x.m.id < y.m.id ? -1 : x.m.id > y.m.id ? 1 : 0
  })

  const accepted: { m: DiffLite; zone: EditZone; edit: EffectiveEdit }[] = []
  const ok: string[] = []
  for (const { m, zone } of valid) {
    const o2 = m.charOffset
    const e2 = m.charOffset + m.anchorLength
    const edit = effectiveEdit(m.anchorText, m.newText, m.op)
    // An insertion at an anchor boundary has no overlapping range.
    const conflict = accepted.some(({ zone: z, m: other, edit: prior }) =>
      classify(o2, e2, z.start, z.end) === 'overlap' ||
      (edit.oldFrag === '' && sameEffectiveEditAt(edit, o2, prior, other.charOffset)),
    )
    if (conflict) {
      drifted.push(m.id)
    } else {
      accepted.push({ m, zone, edit })
      ok.push(m.id)
    }
  }

  const newContent = rebuildContent(
    content,
    accepted.map(({ m }) => m),
  )
  const zones = accepted.map(({ zone }) => ({ start: zone.start, end: zone.end }))
  return { newContent, ok, drifted, zones }
}

// Normalize insertions once so review, batch writes and offset updates use the same text.

/** A line starting with `|` is treated as a Markdown table row. */
const TABLE_ROW_RE = /^\s*\|/

function trailingNewlines(s: string): number {
  let n = 0
  while (n < s.length && s[s.length - 1 - n] === '\n') n++
  return n
}

function leadingNewlines(s: string): number {
  let n = 0
  while (n < s.length && s[n] === '\n') n++
  return n
}

function lastNonBlankLine(s: string): string {
  const lines = s.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trim()) return lines[i]
  return ''
}

function firstNonBlankLine(s: string): string {
  for (const l of s.split('\n')) if (l.trim()) return l
  return ''
}

/** Newlines wanted at a seam: 1 between two table rows (2 would split the table), otherwise 2. */
function wantNewlines(left: string, right: string): number {
  return TABLE_ROW_RE.test(left) && TABLE_ROW_RE.test(right) ? 1 : 2
}

/** Add only the missing newlines on each side of an insert; replace is returned unchanged. No padding at the start or end of the file. */
export function padInsertBoundary(
  content: string,
  op: DiffOp,
  charOffset: number,
  anchorLength: number,
  newText: string,
): string {
  if (op === 'replace') return newText
  const p = op === 'insert_after' ? charOffset + anchorLength : charOffset
  const left = content.slice(0, p)
  const right = content.slice(p)
  let out = newText
  if (left.length > 0) {
    const want = wantNewlines(lastNonBlankLine(left), firstNonBlankLine(newText))
    const have = trailingNewlines(left) + leadingNewlines(out)
    out = '\n'.repeat(Math.max(0, want - have)) + out
  }
  if (right.length > 0) {
    const want = wantNewlines(lastNonBlankLine(newText), firstNonBlankLine(right))
    const have = trailingNewlines(out) + leadingNewlines(right)
    out += '\n'.repeat(Math.max(0, want - have))
  }
  return out
}

/**
 * Remove an anchor the model copied into an insert (insert_after: leading copy; insert_before:
 * trailing copy). Lines are compared after trimEnd. If only whitespace would remain, newText is
 * returned unchanged. replace is never touched.
 */
export function stripEchoedAnchor(anchorText: string, newText: string, op: DiffOp): string {
  if (op === 'replace') return newText
  const norm = (s: string): string => s.split('\n').map((l) => l.trimEnd()).join('\n')
  const a = norm(anchorText).trim()
  if (!a) return newText
  const n = norm(newText)
  if (op === 'insert_after') {
    const head = n.trimStart()
    if (!head.startsWith(a)) return newText
    const rest = head.slice(a.length).replace(/^[ \t]*\n+/, '')
    return rest.trim() ? rest : newText
  }
  const tail = n.trimEnd()
  if (!tail.endsWith(a)) return newText
  const rest = tail.slice(0, tail.length - a.length).replace(/\n+[ \t]*$/, '')
  return rest.trim() ? rest : newText
}

/** Normalise insert newText at proposal time: strip an echoed anchor first, then pad the boundaries. */
export function normalizeInsertNewText(
  content: string,
  op: DiffOp,
  charOffset: number,
  anchorLength: number,
  anchorText: string,
  newText: string,
): string {
  if (op === 'replace') return newText
  return padInsertBoundary(content, op, charOffset, anchorLength, stripEchoedAnchor(anchorText, newText, op))
}
