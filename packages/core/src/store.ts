import { isUniqueAt, locateAnchor } from './anchor.js'
import { locateMark, markContext, matchesMarkContext, validateScan, type Mark, type MarkContext, type MarkInput } from './marks.js'
import { EditNodError } from './errors.js'
import {
  editZone,
  effectiveEdit,
  normalizeInsertNewText,
  planFileBatch,
  sameEffectiveEditAt,
  shiftAfterAccept,
  type DiffLite,
  type EffectiveEdit,
} from './plan.js'
import type { AcceptOutcome, DocumentSource, ProposeInput, Revision } from './types.js'

type Listener = (docKey: string) => void
type Zone = { start: number; end: number; delta: number }

export interface RevisionStoreOptions {
  generateId?: () => string
  now?: () => Date
  /** Receives subscriber failures independently of store operations. Defaults to console.error. */
  onListenerError?: (error: unknown, docKey: string) => void
}

function lite(r: Revision): DiffLite {
  return { id: r.id, charOffset: r.charOffset, anchorLength: r.anchorLength, anchorText: r.anchorText, newText: r.newText, op: r.op, createdAt: r.createdAt }
}

function repeatsEdit(r: Revision, offset: number, edit: EffectiveEdit): boolean {
  // Adjacent anchors can describe the same insertion at their shared boundary.
  const position = offset + edit.pos
  if (position < r.charOffset || position > r.charOffset + r.anchorLength) return false
  return sameEffectiveEditAt(edit, offset, effectiveEdit(r.anchorText, r.newText, r.op), r.charOffset)
}

function zoneOf(r: Revision): Zone {
  const zone = editZone(r.op, r.charOffset, r.anchorLength, r.newText.length)
  if (zone === null) throw new Error(`unreachable: editZone returned null for validated op=${r.op}`)
  return zone
}

/** Shift pending revisions outside an accepted batch; each zone is applied to the original offsets and the shifts are summed. */
function reconcileOutside(others: DiffLite[], zones: Zone[]): { shifted: Map<string, number>; drifted: Set<string> } {
  const drifted = new Set<string>()
  const deltaSum = new Map<string, number>()
  for (const z of zones) {
    const out = shiftAfterAccept(others, z.start, z.end, z.delta)
    for (const id of out.drifted) drifted.add(id)
    for (const s of out.shifted) {
      const orig = others.find((o) => o.id === s.id)!.charOffset
      deltaSum.set(s.id, (deltaSum.get(s.id) ?? 0) + (s.charOffset - orig))
    }
  }
  const shifted = new Map<string, number>()
  for (const o of others) {
    if (!drifted.has(o.id)) shifted.set(o.id, o.charOffset + (deltaSum.get(o.id) ?? 0))
  }
  return { shifted, drifted }
}

function missing(): EditNodError {
  return new EditNodError('revision_missing', 'revision_missing: some revisions no longer exist; refresh the list and retry.')
}

/**
 * Pending revisions, kept in memory per document key.
 * Operations on one key run one at a time; different keys run independently.
 */
export class RevisionStore {
  private readonly marks = new Map<string, Mark[]>()
  private readonly contexts = new WeakMap<Mark, MarkContext>()
  private readonly byDoc = new Map<string, Revision[]>()
  private readonly listeners = new Set<Listener>()
  private readonly locks = new Map<string, Promise<void>>()
  private readonly generateId: () => string
  private readonly now: () => Date
  private readonly onListenerError: NonNullable<RevisionStoreOptions['onListenerError']>

  constructor(private readonly source: DocumentSource, options: RevisionStoreOptions = {}) {
    this.generateId = options.generateId ?? (() => globalThis.crypto.randomUUID())
    this.now = options.now ?? (() => new Date())
    this.onListenerError = options.onListenerError ?? (error => console.error('EditNod subscriber failed', error))
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  list(docKey: string): Revision[] {
    return (this.byDoc.get(docKey) ?? []).map(r => ({ ...r }))
  }

  /** Queue a host operation alongside revisions. Do not await another operation on this key inside work. */
  protected serial<T>(docKey: string, work: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(docKey) ?? Promise.resolve()
    const next = prev.then(work)
    const tail = next.then(() => undefined, () => undefined)
    this.locks.set(docKey, tail)
    void tail.then(() => {
      if (this.locks.get(docKey) === tail) this.locks.delete(docKey)
    })
    return next
  }

  private set(docKey: string, revisions: Revision[]): void {
    if (revisions.length === 0) this.byDoc.delete(docKey)
    else this.byDoc.set(docKey, revisions)
    this.notify(docKey)
  }

  private notify(docKey: string): void {
    for (const listener of this.listeners) void this.notifyListener(listener, docKey)
  }

  // A failed notification cannot undo a commit or block other listeners.
  private async notifyListener(listener: Listener, docKey: string): Promise<void> {
    try {
      await listener(docKey)
    } catch (error) {
      try {
        await this.onListenerError(error, docKey)
      } catch (reportError) {
        console.error('EditNod subscriber error handler failed', reportError)
      }
    }
  }

  listMarks(docKey: string): Mark[] {
    return (this.marks.get(docKey) ?? []).map(m => ({ ...m }))
      .sort((a, b) => (a.charOffset < 0 ? Infinity : a.charOffset) - (b.charOffset < 0 ? Infinity : b.charOffset))
  }

  markRanges(docKey: string, inputs: readonly MarkInput[], scanTopic?: string): Promise<Mark[]> {
    return this.serial(docKey, async () => {
      validateScan(inputs, scanTopic)
      const { content, version } = await this.source.read(docKey)
      const scanId = this.generateId()
      const added: Mark[] = inputs.map(input => ({
        id: this.generateId(), docKey, scanId, scanTopic, baseVersion: version,
        category: input.category, description: input.description, suggestion: input.suggestion,
        severity: input.severity ?? 'info', ...locateMark(input, content),
      }))
      this.updateMarks(docKey, content, version, version, [])
      for (const mark of added) {
        if (mark.status === 'active') this.contexts.set(mark, markContext(content, mark.charOffset, mark.anchorLength))
      }
      this.marks.set(docKey, [...(this.marks.get(docKey) ?? []), ...added])
      this.notify(docKey)
      return added.map(m => ({ ...m }))
    })
  }

  dismissMark(docKey: string, id: string): Promise<void> {
    return this.dismissWhere(docKey, m => m.id === id)
  }

  /** Dismiss all active marks, optionally scoped to one scan. */
  dismissMarks(docKey: string, scanId?: string): Promise<void> {
    return this.dismissWhere(docKey, m => scanId === undefined || m.scanId === scanId)
  }

  private dismissWhere(docKey: string, matches: (m: Mark) => boolean): Promise<void> {
    return this.serial(docKey, async () => {
      const marks = this.marks.get(docKey)
      if (!marks) return
      for (const m of marks) {
        if (m.status !== 'active' || !matches(m)) continue
        m.status = 'dismissed'
        this.contexts.delete(m)
      }
      this.notify(docKey)
    })
  }

  deleteMark(docKey: string, id: string): Promise<void> {
    return this.serial(docKey, async () => {
      const remaining = (this.marks.get(docKey) ?? []).filter(m => m.id !== id)
      if (remaining.length) this.marks.set(docKey, remaining)
      else this.marks.delete(docKey)
      this.notify(docKey)
    })
  }

  /** A single serialized transition from annotation to pending replacement. Never writes. */
  applyMark(docKey: string, id: string): Promise<Revision> {
    return this.serial(docKey, async () => {
      const mark = this.marks.get(docKey)?.find(m => m.id === id)
      if (!mark || mark.status !== 'active' || !mark.suggestion) {
        throw new EditNodError('mark_unavailable', 'Choose an active mark with a suggestion.')
      }
      const { content, version } = await this.source.read(docKey)
      const { charOffset, anchorText, anchorLength } = mark
      if (mark.baseVersion !== version || isUniqueAt(content, anchorText) !== charOffset) {
        this.updateMarks(docKey, content, version, version, [])
        this.notify(docKey)
        throw new EditNodError('version_conflict', 'The document has changed. Scan it again.')
      }
      const pending = this.list(docKey)
      const edit = effectiveEdit(anchorText, mark.suggestion)
      if (pending.some(r => (r.charOffset < charOffset + anchorLength && r.charOffset + r.anchorLength > charOffset)
        || repeatsEdit(r, charOffset, edit))) {
        throw new EditNodError('mark_unavailable', 'Review the overlapping edit first.')
      }
      const revision: Revision = {
        id: this.generateId(), docKey, charOffset, anchorText, anchorLength, op: 'replace',
        newText: mark.suggestion, reason: mark.category, createdAt: this.now().toISOString(), baseVersion: version,
      }
      this.contexts.delete(mark)
      mark.status = 'applied'
      mark.appliedRevisionId = revision.id
      this.set(docKey, [...pending, revision])
      return { ...revision }
    })
  }

  /** After a host save, require both a unique quote and its original context. Call inside serial(). */
  protected reconcileMarks(docKey: string, content: string, previous: string, version: string): void {
    if (this.updateMarks(docKey, content, previous, version)) this.notify(docKey)
  }

  private updateMarks(docKey: string, content: string, previous: string, version: string, zones?: Zone[]): boolean {
    const active = this.marks.get(docKey)?.filter(m => m.status === 'active')
    if (!active?.length) return false
    for (const m of active) {
      const offset = isUniqueAt(content, m.anchorText)
      let expected = m.charOffset
      for (const z of zones ?? []) {
        if (z.end <= m.charOffset) expected += z.delta
        else if (z.start < m.charOffset + m.anchorLength) {
          expected = -1
          break
        }
      }
      const original = this.contexts.get(m)
      const current = offset === null ? null : markContext(content, offset, m.anchorLength)
      const matches = zones ? offset === expected : original && current && matchesMarkContext(original, current, content)
      if (previous !== m.baseVersion || offset === null || !current || !matches) {
        this.contexts.delete(m)
        m.status = 'failed_anchor'
        m.failureReason = 'changed'
        m.charOffset = -1
      } else {
        m.charOffset = offset
        m.baseVersion = version
        // Known edits give exact positions. Keep the scan context across ordinary typing and undo.
        if (zones?.length) this.contexts.set(m, current)
      }
    }
    return true
  }

  /**
   * Locate the anchor and record a pending revision; the document is not written.
   * A replacement of the same range or a repeat of the same effective edit supersedes the older one.
   */
  propose(docKey: string, input: ProposeInput): Promise<{ revision: Revision; superseded: string[] }> {
    return this.serial(docKey, async () => {
      const op = input.op ?? 'replace'
      const { content, version } = await this.source.read(docKey)
      const located = locateAnchor(content, input.anchorText)
      if (located.kind === 'not_found') {
        throw new EditNodError('anchor_not_found', 'anchor_not_found: this text is not in the document. Read the document again and copy anchor_text from its current content.')
      }
      if (located.kind === 'ambiguous' || (located.kind === 'fuzzy' && isUniqueAt(content, located.text!) === null)) {
        const count = located.count ?? 2
        throw new EditNodError('anchor_ambiguous', `anchor_ambiguous: the anchor text occurs ${count} times; extend it until it is unique.`, { count })
      }
      const anchorText = located.text!
      const charOffset = located.offset!
      const anchorLength = anchorText.length
      const newText = normalizeInsertNewText(content, op, charOffset, anchorLength, anchorText, input.newText)

      const newEff = effectiveEdit(anchorText, newText, op)
      const superseded: string[] = []
      const kept = this.list(docKey).filter((old) => {
        const sameRange = op === 'replace' && old.op === 'replace'
          && old.charOffset === charOffset && old.anchorLength === anchorLength
        if (sameRange || repeatsEdit(old, charOffset, newEff)) {
          superseded.push(old.id)
          return false
        }
        return true
      })
      const revision: Revision = {
        id: this.generateId(),
        docKey,
        anchorText,
        newText,
        charOffset,
        anchorLength,
        reason: input.reason ?? '',
        op,
        createdAt: this.now().toISOString(),
        baseVersion: version,
      }
      this.set(docKey, [...kept, revision])
      return { revision: { ...revision }, superseded }
    })
  }

  /**
   * Apply the chosen revisions in one write. A revision whose base version is no longer current,
   * or whose anchor no longer matches, drifts: it is removed and reported, and its edit is not written.
   * Pending revisions outside the batch shift with the write, or drift if an accepted edit covered them.
   */
  accept(docKey: string, ids: readonly string[]): Promise<AcceptOutcome> {
    return this.serial(docKey, async () => {
      if (ids.length === 0) return { accepted: [], drifted: [], version: null }
      const all = this.list(docKey)
      const chosen = all.filter((r) => ids.includes(r.id))
      if (chosen.length !== new Set(ids).size) throw missing()
      const { content, version } = await this.source.read(docKey)
      const stale = chosen.filter((r) => r.baseVersion !== version).map((r) => r.id)
      const current = chosen.filter((r) => r.baseVersion === version)
      const plan = planFileBatch(content, current.map(lite))

      let newVersion: string | null = null
      if (plan.ok.length > 0) newVersion = await this.source.write(docKey, plan.newContent, version)

      const byId = new Map(all.map((r) => [r.id, r]))
      const zones = plan.ok.map((id) => zoneOf(byId.get(id)!))
      const outside = all.filter((r) => !ids.includes(r.id))
      const { shifted, drifted: outsideDrifted } = reconcileOutside(outside.map(lite), zones)
      const remaining = outside
        .filter((r) => !outsideDrifted.has(r.id))
        .map((r) => ({
          ...r,
          charOffset: shifted.get(r.id) ?? r.charOffset,
          baseVersion: newVersion !== null && r.baseVersion === version ? newVersion : r.baseVersion,
        }))
      this.updateMarks(docKey, plan.newContent, version, newVersion ?? version, zones)
      this.set(docKey, remaining)
      return { accepted: plan.ok, drifted: [...stale, ...plan.drifted, ...outsideDrifted], version: newVersion }
    })
  }

  /** Remove revisions without touching the document. */
  reject(docKey: string, ids: readonly string[]): Promise<void> {
    return this.serial(docKey, async () => {
      const all = this.list(docKey)
      if (!ids.every((id) => all.some((r) => r.id === id))) throw missing()
      this.set(docKey, all.filter((r) => !ids.includes(r.id)))
    })
  }

  /** Discard every mark and revision of a document, e.g. after it was deleted. */
  drop(docKey: string): Promise<void> {
    return this.serial(docKey, async () => {
      if (this.marks.delete(docKey) || this.byDoc.has(docKey)) this.set(docKey, [])
    })
  }
}
