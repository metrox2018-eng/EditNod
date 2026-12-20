/**
 * Mount a real MDXEditor in jsdom with the review plugin and hand back the root Lexical editor.
 * Test files still need `// @vitest-environment jsdom` (set globally in vitest.config.ts),
 * call `installJsdomPolyfills()` in `beforeAll` and `unmountAll()` in `afterEach`.
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  MDXEditor,
  codeBlockPlugin,
  codeMirrorPlugin,
  headingsPlugin,
  imagePlugin,
  linkPlugin,
  listsPlugin,
  markdownShortcutPlugin,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
  type MDXEditorMethods,
  type RealmPlugin,
} from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import { reviewPlugin } from '../src/plugin.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** jsdom lacks a few layout APIs that MDXEditor calls from listeners. */
export function installJsdomPolyfills(): void {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver
  }
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = (() => []) as unknown as typeof Range.prototype.getClientRects
    Range.prototype.getBoundingClientRect = (() => ({
      x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}),
    })) as unknown as typeof Range.prototype.getBoundingClientRect
  }
  if (!window.matchMedia) {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })) as unknown as typeof window.matchMedia
  }
}

/** Default document: a heading, a paragraph with "duration 30 days", and a last paragraph with "work at height". */
export const DEFAULT_MD = '# Chapter 1\n\nThe site is in Springfield; duration 30 days.\n\nSafety focus: work at height.'

/** The plugin set used by every test mount. */
export function basePlugins(onEditor: (e: LexicalEditor) => void): RealmPlugin[] {
  return [
    headingsPlugin(),
    listsPlugin(),
    quotePlugin(),
    thematicBreakPlugin(),
    tablePlugin(),
    imagePlugin(),
    linkPlugin(),
    codeBlockPlugin({ defaultCodeBlockLanguage: 'text' }),
    codeMirrorPlugin({ codeBlockLanguages: { '': 'Plain', text: 'Text', math: 'Math', mermaid: 'Mermaid' } }),
    markdownShortcutPlugin(),
    reviewPlugin({ onEditor }),
  ]
}

export interface Mounted {
  editor: LexicalEditor
  methods: MDXEditorMethods
  root: HTMLElement
  unmount(): Promise<void>
}

const mounted = new Set<Mounted>()

export async function mount(markdown: string = DEFAULT_MD): Promise<Mounted> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const ref = React.createRef<MDXEditorMethods>()
  let editor: LexicalEditor | null = null
  const reactRoot: Root = createRoot(host)
  await act(async () => {
    reactRoot.render(
      <MDXEditor
        ref={ref}
        markdown={markdown}
        onError={() => {}}
        contentEditableClassName="rl-review-root"
        plugins={basePlugins((e) => { editor = e })}
      />,
    )
    await new Promise((r) => setTimeout(r, 30))
  })
  if (!editor || !ref.current) throw new Error('reviewPlugin did not hand over the root editor')
  const m: Mounted = {
    editor,
    methods: ref.current,
    root: host,
    async unmount() {
      if (!mounted.delete(m)) return
      await act(async () => reactRoot.unmount())
      host.remove()
    },
  }
  mounted.add(m)
  return m
}

export async function unmountAll(): Promise<void> {
  for (const m of [...mounted]) await m.unmount()
  document.body.innerHTML = ''
}

export function revision(over: Partial<import('@editnod/core').Revision> = {}): import('@editnod/core').Revision {
  const anchorText = over.anchorText ?? 'duration 30 days'
  return {
    id: 'd1',
    docKey: 'a.md',
    anchorText,
    newText: 'duration 45 days',
    charOffset: 0,
    anchorLength: anchorText.length,
    reason: '',
    op: 'replace',
    createdAt: '2026-01-01T00:00:00.000Z',
    baseVersion: '1',
    ...over,
  }
}
