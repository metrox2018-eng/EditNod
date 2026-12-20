import { $getRoot, $getSelection, $isRangeSelection, $isTextNode } from 'lexical'
import { act } from 'react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { Mark, Revision } from '@editnod/core'
import { materializeDiffs, materializeMarks, wipeReview } from '../src/index.js'
import { installJsdomPolyfills, mount, unmountAll } from './mount.js'

beforeAll(installJsdomPolyfills)
afterEach(unmountAll)
const mark: Mark = {
  docKey: 'doc', id: 'one', scanId: 'scan', status: 'active', severity: 'warn', category: 'Time',
  description: 'Check duration.', anchorText: '30 days', anchorLength: 7, charOffset: 40, baseVersion: '1',
}

it('draws severity and identity without changing markdown, even with adjacent formatting', async () => {
  const { editor, root, methods } = await mount('Check **30 days** and 5 minutes.')
  const before = methods.getMarkdown()
  await act(async () => {
    const result = materializeMarks(editor, [mark, { ...mark, id: 'two', anchorText: '5 minutes', severity: 'error' }], before.length)
    expect(result.hit).toHaveLength(2)
  })
  expect(root.querySelector('.rl-mark-warn[data-mark-id="one"]')?.textContent).toBe('30 days')
  expect(root.querySelector('.rl-mark-error')?.textContent).toBe('5 minutes')
  expect(methods.getMarkdown()).toBe(before)
  await act(async () => wipeReview(editor))
  expect(root.querySelector('.rl-mark')).toBeNull()
  expect(methods.getMarkdown()).toBe(before)
})

it('yields to a pending replacement, skips cross-block ranges and redraws only active marks', async () => {
  const { editor, root, methods } = await mount('Check 30 days.\n\nRead me.')
  const before = methods.getMarkdown()
  const revision: Revision = { ...mark, id: 'edit', op: 'replace', newText: '90 days', reason: '', createdAt: '' }
  await act(async () => {
    materializeDiffs(editor, [revision], before.length)
    const result = materializeMarks(editor, [mark, { ...mark, id: 'cross', anchorText: before }], before.length)
    expect(result.yielded).toEqual(['one'])
    expect(result.crossBlock).toEqual(['cross'])
  })
  expect(root.querySelector('.rl-mark')).toBeNull()
  await act(async () => {
    materializeDiffs(editor, [], before.length)
    materializeMarks(editor, [mark, { ...mark, id: 'ignored', anchorText: 'Read me', status: 'dismissed' }], before.length)
  })
  expect(root.querySelectorAll('.rl-mark')).toHaveLength(1)
  expect(methods.getMarkdown()).toBe(before)
})

it.each([0, 1])('preserves a text caret in paragraph %i when wrapping splits text nodes', async index => {
  const { editor, methods } = await mount('Edit this.\n\nCheck 30 days before sending.')
  const line = index ? 'Check 30 days before sending.' : 'Edit this.'
  await act(async () => {
    editor.update(() => {
      const node = $getRoot().getAllTextNodes()[index]
      node.select(line.length - 1, line.length - 1)
    }, { discrete: true })
    editor.getEditorState().read(() => {
      const sel = $getSelection()
      expect($isRangeSelection(sel) && sel.anchor.offset).toBe(line.length - 1)
    })
    materializeMarks(editor, [mark], methods.getMarkdown().length)
    editor.getEditorState().read(() => {
      const sel = $getSelection()
      if (!$isRangeSelection(sel)) throw new Error('Missing caret')
      const node = sel.anchor.getNode()
      if (!$isTextNode(node)) throw new Error('Expected text caret')
      expect(node.getTextContent().slice(sel.anchor.offset)).toBe('.')
      expect(node.getTopLevelElement()?.getTextContent()).toBe(line)
    })
  })
})

it('leaves overlapping marks in the sidebar until the visible one is dismissed', async () => {
  const { editor, root, methods } = await mount('Check 30 days before sending.')
  const before = methods.getMarkdown()
  const other = { ...mark, id: 'overlap', anchorText: 'days before' }
  await act(async () => {
    const result = materializeMarks(editor, [mark, other], before.length)
    expect(result.yielded).toEqual(['overlap'])
  })
  expect(root.querySelectorAll('.rl-mark')).toHaveLength(1)
  await act(async () => { materializeMarks(editor, [other], before.length) })
  expect(root.querySelector('.rl-mark')?.textContent).toBe('days before')
  expect(methods.getMarkdown()).toBe(before)
})
