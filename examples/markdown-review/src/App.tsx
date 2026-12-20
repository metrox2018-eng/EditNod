import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  MDXEditor,
  codeBlockPlugin,
  codeMirrorPlugin,
  headingsPlugin,
  imagePlugin,
  linkPlugin,
  linkDialogPlugin,
  toolbarPlugin,
  listsPlugin,
  markdownShortcutPlugin,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
  type MDXEditorMethods,
} from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import { createMarkRangesTool, createProposeTool, type Mark, type MarkRangesTool, type ProposeTool, type Revision } from '@editnod/core'
import { focusMark, MarkReviewBar, ReviewBar, reviewPlugin, useReviewRevisions } from '@editnod/react-mdxeditor'
import sample from './sample.md?raw'
import { DemoStore, MemoryDoc } from './memory-doc.js'
import { exportLike, toEditorMarkdown } from './mdx-md.js'
import { BrandMark, Icon } from './graphics.js'
import { EditorToolbar } from './EditorToolbar.js'
import { Conversation, type Turn, type Decision } from './Conversation.js'
import type { MarkAction } from './MarkCards.js'
import { DEMO_DOC, markPrompt, scanRequest, preparePrompt, prompts, runStep, type Prompt } from './script.js'

interface Session {
  doc: MemoryDoc
  store: DemoStore
  tool: ProposeTool
  markTool: MarkRangesTool
  id: number
}

function newSession(id = 0): Session {
  const doc = new MemoryDoc(DEMO_DOC, sample)
  const store = new DemoStore(doc)
  const resolveDocKey = (document: string) => {
    if (document !== DEMO_DOC) throw new Error(`unknown document: ${document}`)
    return document
  }
  const tool = createProposeTool(store, { resolveDocKey })
  const markTool = createMarkRangesTool(store, { resolveDocKey })
  return { doc, store, tool, markTool, id }
}

type View = 'editor' | 'original' | 'markdown'

export function App({ startInReview = false, startInMarks = false }: { startInReview?: boolean; startInMarks?: boolean }): React.JSX.Element {
  const [session, setSession] = useState(newSession)
  const [markdown, setMarkdown] = useState(sample)
  const [contentSeq, setContentSeq] = useState(0)
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [marks, setMarks] = useState<Mark[]>([])
  const [turns, setTurns] = useState<Turn[]>([])
  const [selection, setSelection] = useState<{ id: string; fromDocument: boolean } | null>(null)
  const latest = turns.at(-1)
  const focusedId = selection?.id ?? null
  const [view, setView] = useState<View>('editor')
  const [assistant, setAssistant] = useState(true)
  const pending = revisions.length > 0
  const reviewing = pending && view === 'editor'
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const processing = useRef(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const saveSeq = useRef(0)
  const [editor, setEditor] = useState<LexicalEditor | null>(null)
  const mdxRef = useRef<MDXEditorMethods>(null)
  const pane = useRef<HTMLDivElement>(null)
  const sidebar = useRef<HTMLDivElement>(null)
  const savedScroll = useRef(0)
  const markdownRef = useRef(markdown)
  markdownRef.current = markdown

  useEffect(() => {
    const sync = () => {
      setRevisions(session.store.list(DEMO_DOC))
      setMarks(session.store.listMarks(DEMO_DOC))
    }
    sync()
    return session.store.subscribe(sync)
  }, [session])

  // Reload the editor only when the saved content actually changed (an accept, not a reject).
  const reload = useCallback(async (s: Session) => {
    const { content } = await s.doc.read(DEMO_DOC)
    if (content === markdownRef.current) return
    setMarkdown(content)
    setContentSeq((n) => n + 1)
  }, [])

  const decide = useCallback(async (action: 'accept' | 'reject', ids: string[]) => {
    if (processing.current) return
    processing.current = true
    savedScroll.current = pane.current?.scrollTop ?? 0
    setBusy(true)
    setActionError(null)
    setView('editor')
    try {
      const updates: Record<string, Decision> = {}
      if (action === 'accept') {
        const { accepted, drifted } = await session.store.accept(DEMO_DOC, ids)
        for (const id of accepted) updates[id] = 'accepted'
        for (const id of drifted) updates[id] = 'outdated'
      } else {
        await session.store.reject(DEMO_DOC, ids)
        for (const id of ids) updates[id] = 'rejected'
      }
      setTurns(history => history.map((turn, index) => index === history.length - 1
        ? { ...turn, decisions: { ...turn.decisions, ...updates } } : turn))
      const remaining = session.store.list(DEMO_DOC)
      setSelection(current => {
        if (current && remaining.some(r => r.id === current.id)) return current
        return remaining.length ? { id: remaining[0].id, fromDocument: false } : null
      })
      await reload(session)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      processing.current = false
      setBusy(false)
    }
  }, [session, reload])

  const { unplaced, unplacedMarks, shouldIgnoreChange } = useReviewRevisions({
    mdxRef,
    editor,
    markdown,
    contentSeq,
    marks: view === 'editor' ? marks : [],
    revisions: reviewing ? revisions : [],
    inlineReplacements: true,
    onAccept: (id) => void decide('accept', [id]),
    onReject: (id) => void decide('reject', [id]),
    toEditorMarkdown,
  })

  const readOnly = pending || view !== 'editor'

  // Only the last queued edit can update the UI. Reset invalidates all earlier saves.
  const onChange = useCallback(async (md: string, initialMarkdownNormalize: boolean) => {
    // Loading the document may normalize list markers before the first user edit.
    if (initialMarkdownNormalize || shouldIgnoreChange() || readOnly || busy) return
    const content = exportLike(md, markdownRef.current)
    const seq = ++saveSeq.current
    setSaving(true)
    setSaveError(null)
    try {
      await session.store.save(DEMO_DOC, content)
      if (seq === saveSeq.current) setMarkdown(content)
    } catch (error) {
      if (seq === saveSeq.current) setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      if (seq === saveSeq.current) setSaving(false)
    }
  }, [session, shouldIgnoreChange, readOnly, busy])

  const request = async (preset: Prompt) => {
    if (processing.current || saving || pending || saveError) return
    processing.current = true
    setView('editor')
    setBusy(true)
    setActionError(null)
    const prompt = preparePrompt(preset, markdown)
    const receipts: string[] = []
    const scan: Turn['scan'] = preset === markPrompt ? { args: scanRequest(markdown) } : undefined
    try {
      if (scan?.args.marks.length) {
        receipts.push(await session.markTool.execute(scan.args))
        const known = new Set(marks.map(m => m.scanId))
        scan.id = session.store.listMarks(DEMO_DOC).find(m => !known.has(m.scanId))?.scanId
      }
      for (const step of prompt.steps) receipts.push(await runStep(session.tool, step))
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      // Keep the initial order and wording even when subsequent decisions shift the anchors.
      const edits = session.store.list(DEMO_DOC).sort((a, b) => a.charOffset - b.charOffset)
      setTurns(history => [...history, { prompt, scan, receipts, edits, decisions: {} }])
      const id = scan ? session.store.listMarks(DEMO_DOC).find(m => m.scanId === scan.id && m.status === 'active')?.id : edits[0]?.id
      setSelection(id ? { id, fromDocument: false } : null)
      processing.current = false
      setBusy(false)
    }
  }

  const handleMark = async (action: MarkAction | 'dismissAll', id?: string) => {
    if (processing.current || saving || saveError || (action === 'propose' && pending)) return
    processing.current = true
    setActionError(null)
    setBusy(true)
    try {
      if (action === 'propose' && id) {
        const edit = await session.store.applyMark(DEMO_DOC, id)
        const prompt = { ...markPrompt, request: `Propose an edit for “${edit.reason}”.` }
        setTurns(history => [...history, { prompt, receipts: [], edits: [edit], decisions: {} }])
        setView('editor')
        setSelection({ id: edit.id, fromDocument: false })
      } else {
        if (action === 'dismissAll') await session.store.dismissMarks(DEMO_DOC)
        else if (action === 'delete' && id) await session.store.deleteMark(DEMO_DOC, id)
        else if (id) await session.store.dismissMark(DEMO_DOC, id)
        if (action === 'dismissAll' || id === focusedId) {
          const next = session.store.listMarks(DEMO_DOC).find(m => m.status === 'active')
          setSelection(next ? { id: next.id, fromDocument: false } : null)
        }
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      processing.current = false
      setBusy(false)
    }
  }

  const preview = useRef(startInReview || startInMarks)
  useEffect(() => {
    if (!preview.current) return
    preview.current = false
    void request(startInMarks ? markPrompt : prompts[0])
  }, [])

  const jump = (id: string) => {
    setAssistant(true)
    setView('editor')
    setSelection({ id, fromDocument: false })
  }

  const reset = useCallback(() => {
    savedScroll.current = 0
    saveSeq.current += 1
    setSaving(false)
    setSaveError(null)
    setSession(previous => newSession(previous.id + 1))
    setMarkdown(sample)
    setContentSeq((n) => n + 1)
    setTurns([])
    setSelection(null)
    setActionError(null)
    setAssistant(true)
    setView('editor')
  }, [])

  const plugins = useMemo(() => [
    headingsPlugin(),
    listsPlugin(),
    quotePlugin(),
    thematicBreakPlugin(),
    tablePlugin(),
    imagePlugin(),
    linkPlugin(),
    linkDialogPlugin(),
    toolbarPlugin({ toolbarContents: () => <EditorToolbar /> }),
    codeBlockPlugin({ defaultCodeBlockLanguage: 'text' }),
    codeMirrorPlugin({ codeBlockLanguages: { '': 'Plain', text: 'Text', bash: 'Bash', math: 'Math' } }),
    markdownShortcutPlugin(),
    reviewPlugin({ onEditor: setEditor }),
  ], [])

  // Lexical replaces the document on accept. Restore the viewport after its DOM commit.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (pane.current) pane.current.scrollTop = savedScroll.current
    })
    return () => cancelAnimationFrame(frame)
  }, [contentSeq])

  useEffect(() => {
    if (selection && assistant) {
      sidebar.current?.querySelector('.demo-suggestion.selected')?.scrollIntoView({ block: 'nearest' })
    }
  }, [selection, assistant])

  useEffect(() => {
    const root = editor?.getRootElement()
    if (root && view === 'editor') focusMark(root, focusedId, !selection?.fromDocument && !root.contains(document.activeElement))
  }, [editor, view, marks, focusedId, selection, contentSeq])

  // Lexical recreates the decorators after each decision. Reconnect them by stable revision ID.
  useEffect(() => {
    if (!reviewing || !latest) return
    const frame = requestAnimationFrame(() => {
      const container = pane.current
      if (!container) return
      const cards = [...container.querySelectorAll<HTMLElement>('.rl-new-block')]
      cards.forEach(card => {
        const id = card.dataset.diffId
        const index = latest.edits.findIndex(edit => edit.id === id)
        if (index < 0) return
        card.dataset.number = String(index + 1)
        card.classList.toggle('focused', id === focusedId)
      })
      if (selection?.fromDocument || !cards.some(card => card.dataset.diffId === focusedId)) return
      const target = cards.find(card => card.dataset.diffId === focusedId)
      target?.scrollIntoView({ block: 'nearest' })
      // Keep the surrounding suggestions visible when the whole group fits.
      if (cards.length > 1) {
        const height = cards[cards.length - 1].getBoundingClientRect().bottom - cards[0].getBoundingClientRect().top
        const padding = getComputedStyle(container)
        if (height + parseFloat(padding.scrollPaddingTop) + parseFloat(padding.scrollPaddingBottom) <= container.clientHeight) {
          cards[0].scrollIntoView({ block: 'nearest' })
          cards[cards.length - 1].scrollIntoView({ block: 'nearest' })
        }
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [reviewing, latest, selection, focusedId, editor, marks])

  const selectCard = (event: React.SyntheticEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element) || event.target.closest('button')) return
    const id = event.target.closest<HTMLElement>('.rl-mark')?.dataset.markId
      ?? event.target.closest<HTMLElement>('.rl-new-block')?.dataset.diffId
    if (id) {
      setAssistant(true)
      setSelection({ id, fromDocument: true })
    }
  }

  const words = markdown.split(/\s+/).filter(token => /[\p{L}\p{N}]/u.test(token)).length
  return (
    <div className={`demo${assistant ? '' : ' demo-wide'}`}>
      <header className="demo-header">
        <BrandMark />
        <h1>EditNod</h1>
        <div className="demo-file"><Icon name="file" />{DEMO_DOC}</div>
        <button className="demo-reset" type="button" onClick={reset} disabled={busy} aria-label="Reset demo">
          <Icon name="reset" /><span>Reset demo</span>
        </button>
        <button className="demo-toggle" type="button" onClick={() => setAssistant(!assistant)}
          aria-label="AI assistant" aria-pressed={assistant}>
          <Icon name="panel" /><span>Assistant</span>
        </button>
      </header>
      <section className="demo-doc" aria-label={DEMO_DOC}>
        <div className="demo-doc-head">
          <div className="demo-tabs" role="group" aria-label="Document view">
            <button type="button" aria-pressed={view === 'editor'} onClick={() => setView('editor')}>
              <Icon name="edit" />{pending ? 'Review' : 'Editor'}
            </button>
            {pending && (
              <button type="button" aria-pressed={view === 'original'} onClick={() => setView('original')}>
                Original
              </button>
            )}
            <button type="button" aria-pressed={view === 'markdown'} disabled={!!saveError || saving}
              onClick={() => setView('markdown')}>
              <Icon name="source" />Markdown
            </button>
          </div>
          <span className="demo-mode">
            <Icon name={readOnly ? 'lock' : 'check'} />
            {readOnly ? 'Read-only' : saveError ? 'Save failed' : saving ? 'Saving…' : 'Saved in memory'}
          </span>
        </div>
        {actionError && <p role="alert" className="demo-error">{actionError}</p>}
        {saveError !== null && (
          <p role="alert" className="demo-error">
            Could not save your changes. {saveError} Edit the document to retry or reset the demo.
          </p>
        )}
        {view === 'editor' && !pending && (
          <MarkReviewBar marks={marks} unplaced={unplacedMarks} focusedId={focusedId} onFocusMark={jump}
            busy={busy || saving || !!saveError} onDismissAll={() => void handleMark('dismissAll')} />
        )}
        {reviewing && (
          <ReviewBar revisions={revisions} unplaced={unplaced} busy={busy} editor={editor}
            focusedId={focusedId} onFocusRevision={jump}
            labels={{ pending: (n) => `${n} pending` }}
            onAccept={(ids) => void decide('accept', ids)}
            onReject={(ids) => void decide('reject', ids)} />
        )}
        {view === 'markdown' && <pre className="demo-source" tabIndex={0}>{markdown}</pre>}
        <div className="demo-editor" hidden={view === 'markdown'} ref={pane} data-readonly={readOnly} onClick={selectCard} onFocus={selectCard}>
          <MDXEditor
            ref={mdxRef}
            markdown={toEditorMarkdown(sample)}
            onChange={onChange}
            readOnly={readOnly}
            contentEditableClassName="rl-review-root"
            plugins={plugins}
          />
        </div>
        <footer className="demo-status">
          <span>{words} words</span>
          <span>{pending ? `${revisions.length} pending ${revisions.length === 1 ? 'edit' : 'edits'}` : 'No pending edits'}</span>
          <span>Markdown</span>
        </footer>
      </section>
      <div className="demo-sidebar" hidden={!assistant} ref={sidebar}>
        <Conversation key={session.id} turns={turns} marks={marks} unplacedMarks={unplacedMarks} onMark={handleMark} markdown={markdown} pending={pending} focusedId={focusedId}
          disabled={saving || !!saveError || busy} onRequest={request} onJump={jump} onDecide={decide} />
      </div>
    </div>
  )
}
