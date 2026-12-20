import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import React, { act, useMemo, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MDXEditor, diffSourcePlugin, realmPlugin, viewMode$, type MDXEditorMethods, type RealmPlugin, type ViewMode } from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import type { Revision } from '@editnod/core'
import { useReviewRevisions } from '../src/use-review-revisions.js'
import { materializeDiffs } from '../src/materialize.js'
import { basePlugins, installJsdomPolyfills, revision } from './mount.js'

// Records whether the hook reported "ignore changes" at the moment it materialized.
const ignoreLog = vi.hoisted(() => ({ probe: null as null | (() => boolean), seen: [] as string[] }))

vi.mock('../src/materialize.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/materialize.js')>()
  return {
    ...actual,
    materializeDiffs: vi.fn((...a: Parameters<typeof actual.materializeDiffs>) => {
      ignoreLog.seen.push(`materialize:${ignoreLog.probe?.()}`)
      return actual.materializeDiffs(...a)
    }),
  }
})

beforeAll(() => installJsdomPolyfills())

interface Probe {
  setMarkdown: string[]
  userEdits: number
  unplaced: ReadonlySet<string>
  readOnly: boolean
  editor: LexicalEditor | null
  methods: MDXEditorMethods | null
  setViewMode?: (mode: ViewMode) => void
}

interface HostProps {
  markdown: string
  contentSeq: number
  revisions: readonly Revision[]
  probe: Probe
  /** Withhold the editor from the hook to simulate a host that has not received it yet. */
  inlineReplacements?: boolean
  holdEditor?: boolean
  onAccept?: (id: string) => void
}

function Host({ markdown, contentSeq, revisions, probe, holdEditor, onAccept, inlineReplacements }: HostProps): React.JSX.Element {
  const mdxRef = useRef<MDXEditorMethods>(null)
  const [editor, setEditor] = useState<LexicalEditor | null>(null)
  const [plugins] = useState<RealmPlugin[]>(() => [
    ...basePlugins((e) => setEditor(e)),
    diffSourcePlugin({ viewMode: 'rich-text' }),
    realmPlugin({
      init(realm) {
        probe.setViewMode = (mode) => realm.pub(viewMode$, mode)
      },
    })(),
  ])
  // Count setMarkdown calls made by the hook.
  const spyRef = useMemo(
    () => ({
      get current(): MDXEditorMethods | null {
        const m = mdxRef.current
        if (!m) return null
        return {
          ...m,
          setMarkdown: (md: string) => {
            probe.setMarkdown.push(md)
            ignoreLog.seen.push(`setMarkdown:${ignoreLog.probe?.()}`)
            m.setMarkdown(md)
          },
        }
      },
    }),
    [probe],
  )
  const review = useReviewRevisions({
    mdxRef: spyRef,
    editor: holdEditor ? null : editor,
    markdown,
    contentSeq,
    revisions,
    inlineReplacements,
    // New callbacks on every render on purpose.
    onAccept: (id) => onAccept?.(id),
    onReject: () => {},
  })
  ignoreLog.probe = review.shouldIgnoreChange
  probe.unplaced = review.unplaced
  probe.readOnly = review.readOnly
  probe.editor = editor
  probe.methods = mdxRef.current
  return (
    <MDXEditor
      ref={mdxRef}
      markdown={markdown}
      readOnly={review.readOnly}
      onChange={() => {
        if (!review.shouldIgnoreChange()) probe.userEdits++
      }}
      onError={() => {}}
      contentEditableClassName="rl-review-root"
      plugins={plugins}
    />
  )
}

let root: Root | null = null
let host: HTMLElement | null = null

function newProbe(): Probe {
  return { setMarkdown: [], userEdits: 0, unplaced: new Set(), readOnly: false, editor: null, methods: null }
}

async function render(props: HostProps): Promise<void> {
  if (!host) {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  }
  await act(async () => {
    root!.render(<Host {...props} />)
    await new Promise((r) => setTimeout(r, 30))
  })
}

const cards = (): string[] => [...host!.querySelectorAll('.rl-new-block')].map((e) => e.getAttribute('data-diff-id') ?? '')

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  host?.remove()
  root = null
  host = null
  vi.mocked(materializeDiffs).mockClear()
  ignoreLog.probe = null
  ignoreLog.seen = []
})

const DOC = 'The site is in Springfield; duration 30 days.\n\nSafety focus: work at height.'

describe('useReviewRevisions', () => {
  it('materializes revisions and reports unplaced ids', async () => {
    const probe = newProbe()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision({ id: 'ok' }), revision({ id: 'lost', anchorText: 'not in the document' })] })
    expect(cards()).toEqual(['ok'])
    expect([...probe.unplaced]).toEqual(['lost'])
  })

  it('materializes once the editor becomes available', async () => {
    const probe = newProbe()
    const props = { markdown: DOC, contentSeq: 1, probe, revisions: [revision()] }
    await render({ ...props, holdEditor: true })
    expect(cards()).toEqual([])
    await render(props)
    expect(cards()).toEqual(['d1'])
  })

  it('does not replace content on first mount', async () => {
    const probe = newProbe()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision()] })
    expect(probe.setMarkdown).toEqual([])
  })

  it('replaces content before materializing on contentSeq change', async () => {
    const probe = newProbe()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision()] })
    const next = 'A completely new first paragraph.\n\nAnother paragraph.'
    await render({ markdown: next, contentSeq: 2, probe, revisions: [revision({ id: 'n1', anchorText: 'Another paragraph.', newText: 'A changed paragraph.' })] })
    expect(probe.setMarkdown).toEqual([next])
    expect(cards()).toEqual(['n1'])
    expect([...probe.unplaced]).toEqual([])
    expect(probe.methods!.getMarkdown()).toContain('A completely new first paragraph.')
  })

  it('unchanged content after reload does not replace', async () => {
    const probe = newProbe()
    const two = [revision({ id: 'a' }), revision({ id: 'b', anchorText: 'work at height', newText: 'work at height with a permit' })]
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: two })
    expect(cards().sort()).toEqual(['a', 'b'])
    // The host rejected 'a' and reloaded: same content, same contentSeq, one revision left.
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [two[1]] })
    expect(probe.setMarkdown).toEqual([])
    expect(cards()).toEqual(['b'])
  })

  // MDXEditor fires onChange whenever the exported markdown changes; the host must not count the
  // hook's own updates as user edits. Asserted at the moment of each update, then a real edit counts.
  it('ignores editor onChange during replace and materialize', async () => {
    const probe = newProbe()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision()] })
    await render({ markdown: 'New text.\n\nMore new text.', contentSeq: 2, probe, revisions: [revision({ id: 'n', anchorText: 'More new text.' })] })
    await render({ markdown: 'New text.\n\nMore new text.', contentSeq: 2, probe, revisions: [] })
    expect(ignoreLog.seen).toEqual(['materialize:true', 'setMarkdown:true', 'materialize:true', 'materialize:true'])
    expect(probe.userEdits).toBe(0)
    expect(ignoreLog.probe!()).toBe(false)
    await act(async () => {
      probe.methods!.insertMarkdown('typed by the user')
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(probe.userEdits).toBeGreaterThan(0)
  })

  it('equal revisions and new callbacks do not rematerialize', async () => {
    const probe = newProbe()
    const revs = [revision()]
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: revs })
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: revs.map((r) => ({ ...r })) })
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: revs.map((r) => ({ ...r })) })
    expect(vi.mocked(materializeDiffs)).toHaveBeenCalledTimes(1)
  })

  it('card buttons call the latest onAccept', async () => {
    const probe = newProbe()
    const first = vi.fn()
    const second = vi.fn()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision()], onAccept: first })
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision()], onAccept: second })
    await act(async () => host!.querySelector<HTMLButtonElement>('.rl-rv-btn.acc')!.click())
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith('d1')
  })

  it('rematerializes after switching back to rich text', async () => {
    const probe = newProbe()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision(), revision({ id: 'b', anchorText: 'work at height', newText: 'work at height with a permit' })] })
    const before = probe.methods!.getMarkdown()
    const calls = vi.mocked(materializeDiffs).mock.calls.length
    await act(async () => {
      probe.setViewMode!('source')
      await new Promise((r) => setTimeout(r, 30))
    })
    await act(async () => {
      probe.setViewMode!('rich-text')
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(vi.mocked(materializeDiffs).mock.calls.length).toBe(calls + 1)
    expect(cards().sort()).toEqual(['b', 'd1'])
    expect(probe.methods!.getMarkdown()).toBe(before)
  })

  it('readOnly is true only while revisions exist', async () => {
    const probe = newProbe()
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [revision()] })
    expect(probe.readOnly).toBe(true)
    await render({ markdown: DOC, contentSeq: 1, probe, revisions: [] })
    expect(probe.readOnly).toBe(false)
  })
})

it('shows short replacements in context on request without changing the saved Markdown', async () => {
  const probe = newProbe()
  const markdown = 'You can restore a earlier version.'
  const props = { probe, markdown, contentSeq: 0, revisions: [
    revision({ anchorText: markdown, newText: 'You can restore an earlier version.' }),
  ] }
  await render(props)
  expect(host!.querySelector('.rl-nb-band.del')).toBeTruthy()
  await render({ ...props, inlineReplacements: true })
  const line = host!.querySelector('.rl-nb-inline')!
  expect(line).toBeTruthy()
  expect(line.querySelector('del')?.textContent).toBe('a')
  expect(line.querySelector('ins')?.textContent).toBe('an')
  expect(line.textContent?.match(/earlier version/g)).toHaveLength(1)
  expect(probe.methods!.getMarkdown()).toBe(markdown)
  await render(props)
  expect(host!.querySelector('.rl-nb-inline')).toBeNull()
})

it.each([
  ['Sync runs every 5 minutes.', 'Sync runs every 1 minute.', '5 minutes', '1 minute'],
  ['Our team respond to questions.', 'Our team responds to questions.', 'respond', 'responds'],
  ['Keep **30** days.', 'Keep **90** days.', null, null],
  ['The first example.', 'An entirely different sentence.', null, null],
])('keeps the right granularity for %s', async (markdown, newText, oldPart, newPart) => {
  const probe = newProbe()
  await render({ probe, markdown, contentSeq: 0, inlineReplacements: true,
    revisions: [revision({ anchorText: markdown, newText })] })
  if (oldPart === null) {
    expect(host!.querySelector('.rl-nb-inline')).toBeNull()
    expect(host!.querySelector('.rl-nb-band.add')).toBeTruthy()
  } else {
    expect(host!.querySelector('.rl-nb-inline del')?.textContent).toBe(oldPart)
    expect(host!.querySelector('.rl-nb-inline ins')?.textContent).toBe(newPart)
  }
})
