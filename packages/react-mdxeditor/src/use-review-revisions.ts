/**
 * Load saved content before registering the review context and drawing annotations.
 * Compare revisions and marks by value so refetching them preserves the focused card.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { MDXEditorMethods } from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import type { Mark, Revision } from '@editnod/core'
import { setReviewContext } from './context.js'
import { defaultLabels, type ReviewLabels } from './labels.js'
import { materializeDiffs, materializeMarks } from './materialize.js'

export interface UseReviewRevisionsArgs {
  mdxRef: RefObject<MDXEditorMethods | null>
  /** The root editor handed over by reviewPlugin's `onEditor`. */
  editor: LexicalEditor | null
  /** The saved document content. */
  markdown: string
  /** Change it to replace the editor's whole content with `markdown`; its first value never replaces. */
  contentSeq: number
  revisions: readonly Revision[]
  /** Optional annotations. Marks alone leave the editor editable. */
  marks?: readonly Mark[]
  onAccept(id: string): void
  onReject(id: string): void
  /** Keep the identity stable (e.g. useCallback): a new function redraws the cards. */
  resolveImage?: (src: string) => Promise<string>
  /** Keep the identity stable (e.g. useMemo): a new object redraws the cards. */
  labels?: Partial<ReviewLabels>
  /** Show short plain-text replacements within a single sentence. Defaults to separate bands. */
  inlineReplacements?: boolean
  /** Preprocess markdown before it is loaded into the editor. Defaults to identity. */
  toEditorMarkdown?: (md: string) => string
}

export interface UseReviewRevisionsResult {
  /** Revisions whose anchor could not be placed; list them in the ReviewBar. */
  unplaced: ReadonlySet<string>
  /** Active annotations that have no visible range, including those hidden by revisions. */
  unplacedMarks: ReadonlySet<string>
  /** True while revisions are pending: the document should not be edited during review. */
  readOnly: boolean
  /** True while the hook itself is updating the editor; check it in MDXEditor's onChange. */
  shouldIgnoreChange(): boolean
}

const identity = (md: string): string => md

function sameSet(a: ReadonlySet<string>, b: readonly string[]): boolean {
  return a.size === b.length && b.every((id) => a.has(id))
}

export function useReviewRevisions(args: UseReviewRevisionsArgs): UseReviewRevisionsResult {
  const { mdxRef, editor, markdown, contentSeq, revisions, resolveImage, labels, inlineReplacements } = args
  const toEditorMarkdown = args.toEditorMarkdown ?? identity
  const ignoreRef = useRef(false)
  const seqRef = useRef(contentSeq)
  const callbacksRef = useRef({ onAccept: args.onAccept, onReject: args.onReject })
  callbacksRef.current = { onAccept: args.onAccept, onReject: args.onReject }
  const marks = args.marks?.filter(m => m.status === 'active') ?? []
  const marksKey = JSON.stringify(marks)
  const [unplacedMarks, setUnplacedMarks] = useState<ReadonlySet<string>>(() => new Set())
  const latestRef = useRef({ revisions, marks, markdown })
  latestRef.current = { revisions, marks, markdown }
  const [unplaced, setUnplaced] = useState<ReadonlySet<string>>(() => new Set())
  const mergedLabels = useMemo(() => ({ ...defaultLabels, ...labels }), [labels])
  const revisionsKey = JSON.stringify(revisions)

  const ignoreUntilNextMicrotask = (): void => {
    ignoreRef.current = true
    queueMicrotask(() => {
      ignoreRef.current = false
    })
  }

  const materialize = useCallback(() => {
    if (!editor) return
    ignoreUntilNextMicrotask()
    const { revisions: current, markdown: content } = latestRef.current
    const result = materializeDiffs(editor, current, content.length)
    const active = latestRef.current.marks
    const placed = active.length ? materializeMarks(editor, active, content.length).hit : []
    const hidden = active.filter(m => !placed.includes(m.id)).map(m => m.id)
    setUnplacedMarks(prev => sameSet(prev, hidden) ? prev : new Set(hidden))
    setUnplaced((prev) => (sameSet(prev, result.failed) ? prev : new Set(result.failed)))
  }, [editor])
  const materializeRef = useRef(materialize)
  materializeRef.current = materialize

  useEffect(() => {
    if (seqRef.current === contentSeq) return
    const methods = mdxRef.current
    if (!methods) return
    seqRef.current = contentSeq
    ignoreUntilNextMicrotask()
    methods.setMarkdown(toEditorMarkdown(markdown))
    // Reload only on a new contentSeq. A normal keystroke also changes markdown.
  }, [contentSeq])

  useEffect(() => {
    if (!editor) return
    setReviewContext(editor, {
      onAccept: (id) => callbacksRef.current.onAccept(id),
      onReject: (id) => callbacksRef.current.onReject(id),
      resolveImage,
      labels: mergedLabels,
      inlineReplacements,
      rematerialize: () => materializeRef.current(),
    })
    return () => setReviewContext(editor, null)
  }, [editor, resolveImage, mergedLabels, inlineReplacements])

  useEffect(() => {
    materialize()
  }, [materialize, contentSeq, markdown.length, revisionsKey, marksKey, mergedLabels, resolveImage, inlineReplacements])

  const shouldIgnoreChange = useCallback(() => ignoreRef.current, [])
  return { unplaced, unplacedMarks, readOnly: revisions.length > 0, shouldIgnoreChange }
}
