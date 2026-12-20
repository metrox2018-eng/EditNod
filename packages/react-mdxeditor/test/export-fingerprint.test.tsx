// Review nodes are view-only: exporting markdown with them present must equal the export without them.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { $createRangeSelection, $getRoot, $isElementNode, $isTextNode, HISTORIC_TAG, type LexicalEditor, type LexicalNode, type TextNode } from 'lexical'
import { $wrapSelectionInMarkNode } from '@lexical/mark'
import { ChangeSegNode, NewBlockNode } from '../src/nodes.js'
import { installJsdomPolyfills, mount, unmountAll } from './mount.js'

beforeAll(() => installJsdomPolyfills())
afterEach(async () => {
  await unmountAll()
})

/** Wrap [0, len) of the first text descendant of block[blockIdx] in a ChangeSegNode, outside history. */
function wrapFirstChars(editor: LexicalEditor, blockIdx: number, len: number): void {
  editor.update(
    () => {
      const block = $getRoot().getChildren()[blockIdx]
      if (!$isElementNode(block)) throw new Error(`block[${blockIdx}] is not an element`)
      const textNode = block.getFirstDescendant<TextNode>()
      if (!textNode) throw new Error(`block[${blockIdx}] has no text`)
      const sel = $createRangeSelection()
      sel.anchor.set(textNode.getKey(), 0, 'text')
      sel.focus.set(textNode.getKey(), len, 'text')
      $wrapSelectionInMarkNode(sel, false, 'x1', (ids) => new ChangeSegNode(ids))
    },
    { discrete: true, tag: HISTORIC_TAG },
  )
}

describe('export is unchanged by review nodes', () => {
  it('text wrapped in a ChangeSegNode exports byte-for-byte like the baseline', async () => {
    const { methods, editor } = await mount()
    const baseline = methods.getMarkdown()
    wrapFirstChars(editor, 1, 4)
    expect(methods.getMarkdown()).toBe(baseline)
  })

  it('a NewBlockNode exports nothing', async () => {
    const { methods, editor } = await mount()
    const baseline = methods.getMarkdown()
    editor.update(
      () => {
        // Insert before the first block: MDXEditor appends an empty paragraph after a trailing decorator,
        // which would be an unrelated change to the export.
        $getRoot().getChildren()[0].insertBefore(new NewBlockNode('d1', 'old', 'new'))
      },
      { discrete: true, tag: HISTORIC_TAG },
    )
    expect(methods.getMarkdown()).toBe(baseline)
  })

  it('a ChangeSegNode splitting a bold run still exports like the baseline', async () => {
    const { methods, editor } = await mount('# Chapter 1\n\nThe site is in **bold sample text** Springfield.')
    const baseline = methods.getMarkdown()
    editor.update(
      () => {
        const block = $getRoot().getChildren()[1]
        const findBold = (node: LexicalNode): TextNode | null => {
          if ($isTextNode(node) && node.hasFormat('bold')) return node
          if ($isElementNode(node)) {
            for (const child of node.getChildren()) {
              const found = findBold(child)
              if (found) return found
            }
          }
          return null
        }
        const bold = findBold(block)
        if (!bold) throw new Error('no bold text in block[1]')
        const sel = $createRangeSelection()
        sel.anchor.set(bold.getKey(), 0, 'text')
        sel.focus.set(bold.getKey(), 2, 'text')
        $wrapSelectionInMarkNode(sel, false, 'gfmt', (ids) => new ChangeSegNode(ids))
      },
      { discrete: true, tag: HISTORIC_TAG },
    )
    expect(methods.getMarkdown()).toBe(baseline)
  })
})
