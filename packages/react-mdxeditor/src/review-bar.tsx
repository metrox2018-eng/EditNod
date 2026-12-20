/**
 * Review bar: pending count, previous / next navigation, accept all / reject all. Revisions that could
 * not be placed in the document are listed here and can still be accepted or rejected.
 *
 * Navigation cycles through placed revisions in document order (charOffset ascending). With nothing
 * focused, next goes to the first and previous to the last.
 */
import React, { useState } from 'react'
import type { LexicalEditor } from 'lexical'
import type { Mark, Revision } from '@editnod/core'
import { focusRevision } from './focus.js'
import { defaultLabels, type ReviewLabels } from './labels.js'

export interface ReviewBarProps {
  revisions: readonly Revision[]
  /** Ids that could not be placed in the document (from useReviewRevisions). */
  unplaced: ReadonlySet<string>
  /** Disables accept and reject while the host is applying a previous action. */
  busy: boolean
  /** The root editor; navigation is disabled until it is available. */
  editor: LexicalEditor | null
  onAccept(ids: string[]): void
  onReject(ids: string[]): void
  /** Set together to let a host synchronize navigation with its own review UI. */
  focusedId?: string | null
  onFocusRevision?(id: string): void
  labels?: Partial<ReviewLabels>
}

function ChevronUp(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m18 15-6-6-6 6" />
    </svg>
  )
}

function ChevronDown(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

export function ReviewBar({ revisions, unplaced, busy, editor, onAccept, onReject, labels, focusedId: controlledId, onFocusRevision }: ReviewBarProps): React.JSX.Element | null {
  const [localId, setLocalId] = useState<string | null>(null)
  const focusedId = controlledId === undefined ? localId : controlledId
  if (revisions.length === 0) return null
  const text = { ...defaultLabels, ...labels }
  const ids = revisions.map((r) => r.id)
  const loose = revisions.filter((r) => unplaced.has(r.id))
  const order = revisions.filter((r) => !unplaced.has(r.id)).sort((a, b) => a.charOffset - b.charOffset)
  const idx = focusedId === null ? -1 : order.findIndex((r) => r.id === focusedId)
  const rootEl = editor?.getRootElement() ?? null
  const navigate = (dir: 1 | -1): void => {
    const next = idx === -1 ? (dir === 1 ? 0 : order.length - 1) : (idx + dir + order.length) % order.length
    const id = order[next].id
    if (controlledId === undefined) setLocalId(id)
    if (onFocusRevision) onFocusRevision(id)
    else if (rootEl) focusRevision(rootEl, id)
  }
  return (
    <section className="rl-review-bar" aria-label={text.region}>
      <div className="rl-review-bar-head">
        <span className="rl-review-bar-count">{text.pending(revisions.length)}</span>
        <span className="rl-review-bar-hint">{text.readOnlyHint}</span>
        {order.length > 0 && (
          <span className="rl-review-nav">
            <button type="button" className="rl-review-nav-btn" title={text.previous} aria-label={text.previous} disabled={!rootEl && !onFocusRevision} onClick={() => navigate(-1)}>
              <ChevronUp />
            </button>
            <span className="rl-review-nav-pos" data-testid="review-nav-pos">
              {idx === -1 ? '–' : idx + 1}/{order.length}
            </span>
            <button type="button" className="rl-review-nav-btn" title={text.next} aria-label={text.next} disabled={!rootEl && !onFocusRevision} onClick={() => navigate(1)}>
              <ChevronDown />
            </button>
          </span>
        )}
        <button type="button" className="rl-btn primary" disabled={busy} onClick={() => onAccept(ids)}>{text.acceptAll}</button>
        <button type="button" className="rl-btn" disabled={busy} onClick={() => onReject(ids)}>{text.rejectAll}</button>
      </div>
      {loose.length > 0 && (
        <ul className="rl-review-bar-loose">
          {loose.map((r) => (
            <li key={r.id}>
              <div className="rl-loose-text">
                <del>{r.anchorText}</del>
                <ins>{r.newText}</ins>
                {r.reason !== '' && <small>{r.reason}</small>}
              </div>
              <button type="button" className="rl-btn primary" disabled={busy} onClick={() => onAccept([r.id])}>{text.accept}</button>
              <button type="button" className="rl-btn" disabled={busy} onClick={() => onReject([r.id])}>{text.reject}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export interface MarkReviewBarProps {
  marks: readonly Mark[]
  unplaced: ReadonlySet<string>
  focusedId: string | null
  busy: boolean
  onFocusMark(id: string): void
  onDismissAll(): void
  labels?: Partial<Pick<ReviewLabels, 'previous' | 'next' | 'region'> & { count(n: number): string; dismissAll: string }>
}

/** Navigate visible annotations in document order. Dismissal also covers sidebar-only marks. */
export function MarkReviewBar({ marks, unplaced, focusedId, onFocusMark, busy, onDismissAll, labels }: MarkReviewBarProps) {
  const active = marks.filter(m => m.status === 'active')
  if (!active.length) return null
  const order = active.filter(m => !unplaced.has(m.id)).sort((a, b) => a.charOffset - b.charOffset)
  const index = order.findIndex(m => m.id === focusedId)
  const move = (delta: number) => {
    const start = index < 0 && delta < 0 ? 0 : index
    onFocusMark(order[(start + delta + order.length) % order.length].id)
  }
  return (
    <section className="rl-review-bar rl-mark-bar" aria-label={labels?.region ?? 'Marks'}>
      <div className="rl-review-bar-head">
        <span className="rl-review-bar-count">{labels?.count?.(active.length) ?? `${active.length} mark${active.length === 1 ? '' : 's'}`}</span>
        {order.length > 0 && (
          <span className="rl-review-nav">
            <button type="button" className="rl-review-nav-btn" aria-label={labels?.previous ?? 'Previous mark'} onClick={() => move(-1)}><ChevronUp /></button>
            <span className="rl-review-nav-pos">{index < 0 ? '–' : index + 1}/{order.length}</span>
            <button type="button" className="rl-review-nav-btn" aria-label={labels?.next ?? 'Next mark'} onClick={() => move(1)}><ChevronDown /></button>
          </span>
        )}
        <button type="button" className="rl-btn" disabled={busy} onClick={onDismissAll}>{labels?.dismissAll ?? 'Dismiss all'}</button>
      </div>
    </section>
  )
}
