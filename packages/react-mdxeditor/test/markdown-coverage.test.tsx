/**
 * Locating survey over markdown constructs: each construct is used as its own replace anchor, and
 * (1) it must be located and (2) the old block must be hidden.
 *
 * Some constructs do not load into MDXEditor as written (bare `<` is JSX to MDX). A host escapes those
 * before loading; such cases give the escaped `editorInput` and the raw markdown `anchor` separately.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { $getRoot } from 'lexical'
import { materializeDiffs } from '../src/materialize.js'
import { installJsdomPolyfills, mount, revision, unmountAll } from './mount.js'

beforeAll(() => installJsdomPolyfills())
afterEach(async () => {
  await unmountAll()
})

interface Case {
  name: string
  /** The construct as written in the markdown file. */
  block: string
  /** What the editor loads, when it differs from `block`. */
  editorInput?: string
  /** Anchor text; defaults to `block`. */
  anchor?: string
}

const CASES: Case[] = [
  { name: 'ATX heading', block: '## Chapter 2 Deployment' },
  { name: 'Setext heading', block: 'Chapter 2 Deployment\n====================', anchor: 'Chapter 2 Deployment' },
  { name: 'plain paragraph', block: 'The site is in Springfield; duration 300 days.' },
  { name: 'bullet item', block: '- Request for proposals and clarifications' },
  { name: 'ordered item', block: '1. Request for proposals and clarifications' },
  { name: 'nested list item', block: '- Level one\n  - Level two entry', anchor: 'Level two entry' },
  { name: 'task list item', block: '- [ ] Finish the safety briefing' },
  { name: 'block quote', block: '> This plan follows the current standards.' },
  { name: 'nested quote', block: '> > A second-level quote.' },
  { name: 'thematic break', block: '---' },
  { name: 'thematic break (asterisks)', block: '***' },
  { name: 'fenced code block', block: '```text\n┌──┐\n│Hi│\n└──┘\n```' },
  { name: 'mermaid fence', block: '```mermaid\nflowchart TB\n  A-->B\n```' },
  { name: 'one-line fence (math)', block: '```math\nE = mc^2\n```' },
  { name: 'indented code block', block: '    const a = 1\n    const b = 2' },
  { name: 'table', block: '| Role | Count |\n| --- | --- |\n| Lead | 1 |' },
  { name: 'block image', block: '![Figure 4-1 Team structure](fig01.png)' },
  { name: 'HTML block', block: '<div class="note">Read this first</div>' },
  {
    name: 'HTML comment',
    block: '<!-- Internal note: to be completed -->',
    editorInput: '\\<!-- Internal note: to be completed -->',
  },
  { name: 'footnote definition', block: '[^1]: See page 12 of the brief.' },
  { name: 'paragraph with bold', block: '**Safety checks** first: tag every work-at-height area.' },
  { name: 'paragraph with inline code', block: 'Encode as `UTF-8`, never Latin-1.' },
  { name: 'paragraph with a link', block: 'See [the specification](http://x/spec) section 3.' },
  { name: 'paragraph with an inline image', block: 'As ![sketch](fig01.png) shows, the pipe runs east.' },
  { name: 'paragraph with inline math', block: 'Use $E = mc^2$ for the energy.' },
  { name: 'paragraph with strikethrough', block: 'The old plan ~~is void~~, use this one.' },
  {
    name: 'paragraph with an autolink',
    block: 'See <http://example.com/spec> for details.',
    editorInput: 'See \\<http://example.com/spec> for details.',
  },
  {
    name: 'paragraph with an angle-bracket placeholder',
    block: 'Fill in <Company name> and sign.',
    editorInput: 'Fill in \\<Company name> and sign.',
  },
  { name: 'paragraph with a hard break', block: 'First line  \nSecond line' },
  { name: 'paragraph with an escape', block: 'The rate is 5\\* the base, before tax.' },
  { name: 'paragraph with inline HTML', block: 'First line<br />second line notes.' },
  { name: 'paragraph with full-width punctuation', block: '（一）General rule: follow「the standard」;' },
  { name: 'paragraph with emoji', block: 'Status ✅ done, risk ⚠️ medium.' },
]

/**
 * Known gaps, each with its reason:
 * - Link reference definitions (`[spec]: http://…`): MDXEditor has no import visitor for mdast `definition`,
 *   so the rich-text view drops the document from that line on. Not a locating problem.
 */
const KNOWN_GAPS = ['link reference definition']

describe('markdown construct locating survey', () => {
  for (const c of CASES) {
    it(`${c.name}: located and the old block is hidden`, async () => {
      const md = `Leading paragraph.\n\n${c.block}\n\nTrailing paragraph.`
      const loaded = `Leading paragraph.\n\n${c.editorInput ?? c.block}\n\nTrailing paragraph.`
      const { editor } = await mount(loaded)
      const anchorText = c.anchor ?? c.block
      const r = materializeDiffs(editor, [revision({ id: 'mc1', anchorText, newText: 'Rewritten content' })], md.length)
      expect(r.failed, `${c.name}: not located, no card would be drawn`).toEqual([])
      const hidden =
        editor.getEditorState().read(() => $getRoot().getChildren().some((n) => n.getType() === 'rl-replaced-block')) ||
        editor.getRootElement()?.querySelector('.rl-del-block') != null
      expect(hidden, `${c.name}: the old block is not hidden`).toBe(true)
    })
  }

  it('the known-gaps list has not grown', () => {
    expect(KNOWN_GAPS).toEqual(['link reference definition'])
  })
})
