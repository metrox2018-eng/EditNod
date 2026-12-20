// Materialising is a pure view projection: every update skips history and wiping restores the export exactly.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { $getRoot, $nodesOfType, CAN_UNDO_COMMAND, COMMAND_PRIORITY_LOW } from 'lexical'
import type { LexicalEditor, NodeKey } from 'lexical'
import { $isReplacedBlockNode, BLOCK_REPLACED_MARK, ChangeSegNode, NewBlockNode } from '../src/nodes.js'
import { materializeDiffs, wipeReview } from '../src/materialize.js'
import { installJsdomPolyfills, mount, revision as mkDiff, unmountAll } from './mount.js'

beforeAll(() => installJsdomPolyfills())
afterEach(async () => {
  await unmountAll()
})

describe('materializeDiffs', () => {
  it('a single-block hit marks the old block and inserts a NewBlockNode', async () => {
    const { editor } = await mount()
    const r = materializeDiffs(editor, [mkDiff({})], 100)
    expect(r.card).toEqual(['d1'])
    editor.getEditorState().read(() => {
      expect($nodesOfType(NewBlockNode).length).toBe(1)
      const segs = $nodesOfType(ChangeSegNode)
      expect(segs.length).toBeGreaterThan(0)
      // The sentinel is what lets CSS hide the host block; without it the old text shows twice.
      expect(segs.every((n) => n.getIDs().includes(BLOCK_REPLACED_MARK))).toBe(true)
    })
  })

  it('an edit inside a list item puts the card after the whole list, never inside the ListNode', async () => {
    const { editor } = await mount('- Adapt to context: item one\n- Practical focus: tools are a means, not the goal')
    const r = materializeDiffs(editor, [mkDiff({ anchorText: 'tools are a means, not the goal', newText: 'tools are not the goal' })], 100)
    expect(r.card).toEqual(['d1'])
    expect(r.failed).toEqual([])
    editor.getEditorState().read(() => {
      const blocks = $nodesOfType(NewBlockNode)
      expect(blocks.length).toBe(1)
      expect(blocks[0].getParent()?.getType()).toBe('root')
    })
  })

  it('new text with line breaks still produces one card', async () => {
    const { editor } = await mount()
    const r = materializeDiffs(editor, [mkDiff({ id: 'd2', newText: 'two\n\nparagraphs' })], 100)
    expect(r.card).toEqual(['d2'])
    editor.getEditorState().read(() => expect($nodesOfType(NewBlockNode).length).toBe(1))
  })

  it('a failed anchor is reported and adds no nodes', async () => {
    const { editor } = await mount()
    const r = materializeDiffs(editor, [mkDiff({ id: 'd3', anchorText: 'not there XYZ' })], 100)
    expect(r.failed).toEqual(['d3'])
    editor.getEditorState().read(() => {
      expect($nodesOfType(ChangeSegNode).length).toBe(0)
      expect($nodesOfType(NewBlockNode).length).toBe(0)
    })
  })

  it('wipeReview leaves nothing behind and the export equals the baseline', async () => {
    const { methods, editor } = await mount()
    const baseline = methods.getMarkdown()
    materializeDiffs(editor, [mkDiff({}), mkDiff({ id: 'd2', newText: 'two\n\nparagraphs' })], 100)
    wipeReview(editor)
    editor.getEditorState().read(() => {
      expect($nodesOfType(ChangeSegNode).length).toBe(0)
      expect($nodesOfType(NewBlockNode).length).toBe(0)
    })
    expect(methods.getMarkdown()).toBe(baseline)
  })

  it('materialising and wiping do not touch the undo stack', async () => {
    const { editor } = await mount()
    let canUndo = false
    editor.registerCommand(
      CAN_UNDO_COMMAND,
      (v: boolean) => {
        canUndo = v
        return false
      },
      COMMAND_PRIORITY_LOW,
    )
    materializeDiffs(editor, [mkDiff({})], 100)
    wipeReview(editor)
    await new Promise((r) => setTimeout(r, 0))
    expect(canUndo).toBe(false)
  })

  it('a card on the last block keeps the export unchanged', async () => {
    const { methods, editor } = await mount()
    const baseline = methods.getMarkdown()
    const r = materializeDiffs(editor, [mkDiff({ id: 'd4', anchorText: 'work at height', newText: 'work at\nheight, with permits' })], 100)
    expect(r.card).toEqual(['d4'])
    editor.getEditorState().read(() => {
      expect($nodesOfType(NewBlockNode).length).toBe(1)
      const children = $getRoot().getChildren()
      expect(children[children.length - 1]?.getType()).not.toBe(NewBlockNode.getType())
    })
    expect(methods.getMarkdown()).toBe(baseline)
  })

  // An insert keeps its anchor: the anchor is a position, not text to delete.
  it('insert_after: the anchor is not marked, the card follows it, and the old band is empty', async () => {
    const { editor } = await mount('First paragraph.\n\nSecond paragraph.')
    const r = materializeDiffs(editor, [mkDiff({ id: 'di1', op: 'insert_after', anchorText: 'First paragraph.', newText: 'An added paragraph.' })], 100)
    expect(r.card).toEqual(['di1'])
    editor.getEditorState().read(() => {
      expect($nodesOfType(ChangeSegNode).length).toBe(0)
      const cards = $nodesOfType(NewBlockNode)
      expect(cards.length).toBe(1)
      expect(cards[0].exportJSON().oldText).toBe('')
      const kinds = $getRoot().getChildren().map((n) => (n.getType() === NewBlockNode.getType() ? 'CARD' : n.getTextContent()))
      expect(kinds.slice(0, 3)).toEqual(['First paragraph.', 'CARD', 'Second paragraph.'])
    })
  })

  it('insert_before: the card precedes the anchor', async () => {
    const { editor } = await mount('First paragraph.\n\nSecond paragraph.')
    const r = materializeDiffs(editor, [mkDiff({ id: 'di2', op: 'insert_before', anchorText: 'Second paragraph.', newText: 'A paragraph placed before.' })], 100)
    expect(r.card).toEqual(['di2'])
    editor.getEditorState().read(() => {
      expect($nodesOfType(ChangeSegNode).length).toBe(0)
      const kinds = $getRoot().getChildren().map((n) => (n.getType() === NewBlockNode.getType() ? 'CARD' : n.getTextContent()))
      expect(kinds.slice(0, 3)).toEqual(['First paragraph.', 'CARD', 'Second paragraph.'])
    })
  })

  it('replace still marks the anchor and shows the old text in the old band', async () => {
    const { editor } = await mount('First paragraph.\n\nSecond paragraph.')
    const r = materializeDiffs(editor, [mkDiff({ id: 'dr1', anchorText: 'First paragraph.', newText: 'A rewritten paragraph.' })], 100)
    expect(r.card).toEqual(['dr1'])
    editor.getEditorState().read(() => {
      const segs = $nodesOfType(ChangeSegNode)
      expect(segs.length).toBeGreaterThan(0)
      expect(segs.every((n) => n.getIDs().includes(BLOCK_REPLACED_MARK))).toBe(true)
      expect($nodesOfType(NewBlockNode)[0].exportJSON().oldText).toBe('First paragraph.')
    })
  })

  it('a fenced code block used whole as the anchor produces a card', async () => {
    const { editor } = await mount('Tooling overview:\n\n```text\n┌────────┐\n│ Portal │\n└────────┘\n```\n\nWhy each tool was chosen:')
    const anchor = '```text\n┌────────┐\n│ Portal │\n└────────┘\n```'
    const r = materializeDiffs(editor, [mkDiff({ id: 'dc1', anchorText: anchor, newText: '```mermaid\ngraph TD\n  A-->B\n```' })], 200)
    expect(r.failed).toEqual([])
    expect(r.card).toEqual(['dc1'])
    editor.getEditorState().read(() => expect($nodesOfType(NewBlockNode).length).toBe(1))
  })

  it('a paragraph plus code block anchor puts the card after the code block', async () => {
    const { editor } = await mount('Three escalation levels:\n\n```mermaid\ngraph TD\n  L1-->L2\n```\n\nLast paragraph.')
    const anchor = 'Three escalation levels:\n\n```mermaid\ngraph TD\n  L1-->L2\n```'
    const r = materializeDiffs(editor, [mkDiff({ id: 'dc2', anchorText: anchor, newText: '```mermaid\ngraph LR\n  L1-->L2\n```' })], 200)
    expect(r.failed).toEqual([])
    expect(r.card).toEqual(['dc2'])
    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren()
      const cardAt = children.findIndex((n) => n.getType() === NewBlockNode.getType())
      // The replaced code block now sits inside a ReplacedBlockNode host; find its top-level position.
      const codeAt = children.findIndex((n) => n.getType() === 'codeblock' || ($isReplacedBlockNode(n) && n.getChildren().some((c) => c.getType() === 'codeblock')))
      expect(codeAt).toBeGreaterThanOrEqual(0)
      expect(cardAt).toBe(codeAt + 1)
    })
  })
})

function assertNoNestedChangeSeg(segs: ChangeSegNode[]): void {
  for (const seg of segs) {
    let p = seg.getParent()
    while (p) {
      expect(p instanceof ChangeSegNode).toBe(false)
      p = p.getParent()
    }
  }
}

// Locating runs on a frozen snapshot, then the tree is written in descending document order,
// so earlier insertions cannot shift the frozen positions of later revisions.
describe('batch materialisation keeps positions stable', () => {
  it('two edits in one block mark the block once (no nesting) and each gets its own card', async () => {
    const { methods, editor } = await mount('AAA-BBB-CCC')
    const baseline = methods.getMarkdown()
    const d1 = mkDiff({ id: 'd1', anchorText: 'AAA', newText: 'XXXXXXXXXX' })
    const d2 = mkDiff({ id: 'd2', anchorText: 'CCC', newText: 'YYY' })
    const r = materializeDiffs(editor, [d1, d2], 100)
    expect(r.failed).toEqual([])
    expect([...r.card].sort()).toEqual(['d1', 'd2'])
    editor.getEditorState().read(() => {
      assertNoNestedChangeSeg($nodesOfType(ChangeSegNode))
      expect($nodesOfType(NewBlockNode).length).toBe(2)
    })
    wipeReview(editor)
    expect(methods.getMarkdown()).toBe(baseline)
  })

  it('edits in several blocks are written in descending order so frozen indexes stay valid', async () => {
    const { editor } = await mount()
    const d1 = mkDiff({ id: 'd1', anchorText: 'duration 30 days', newText: 'duration 45 days\n\nin two phases' })
    const d2 = mkDiff({ id: 'd2', anchorText: 'work at height', newText: 'work at height under a permit' })
    const r = materializeDiffs(editor, [d1, d2], 100)
    expect([...r.card].sort()).toEqual(['d1', 'd2'])
    expect(r.failed).toEqual([])
    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren()
      expect(children.find((c) => c.getTextContent().startsWith('The site is in'))?.getTextContent()).toBe('The site is in Springfield; duration 30 days.')
      expect(children.some((c) => c.getTextContent().includes('Safety focus'))).toBe(true)
      const nb = $nodesOfType(NewBlockNode)
      expect(nb.length).toBe(2)
      expect(new Set(nb.map((n) => n.getPreviousSibling()?.getKey())).size).toBe(2)
    })
  })

  it('an anchor crossing a bold/plain boundary materialises and wipes back to the baseline', async () => {
    const { methods, editor } = await mount('Lead **bold run**trail')
    const baseline = methods.getMarkdown()
    const r = materializeDiffs(editor, [mkDiff({ id: 'd6', anchorText: 'runtr', newText: 'run tr' })], 100)
    expect(r.card).toEqual(['d6'])
    expect(r.failed).toEqual([])
    wipeReview(editor)
    editor.getEditorState().read(() => expect($nodesOfType(ChangeSegNode).length).toBe(0))
    expect(methods.getMarkdown()).toBe(baseline)
  })
})

// Structured blocks (table, code, image) have no text nodes, so they are hidden by wrapping them in a block host.
describe('old structured blocks are hidden', () => {
  /** Mirrors the two CSS hiding rules: a top-level host with the sentinel class, or containing it. */
  const willBeHidden = (editor: LexicalEditor, key: NodeKey): boolean => {
    const root = editor.getRootElement()
    let host: HTMLElement | null = editor.getElementByKey(key)
    while (host && host.parentElement && host.parentElement !== root) host = host.parentElement
    if (!host) return false
    return host.classList.contains('rl-del-block') || host.querySelector('.rl-del-block') !== null
  }

  const keyOfType = (editor: LexicalEditor, type: string): NodeKey =>
    editor.getEditorState().read(() => {
      const n = $getRoot().getChildren().find((c) => c.getType() === type)
      if (!n) throw new Error(`no ${type} block in the document`)
      return n.getKey()
    })

  const TABLE = '| Role | Count |\n| --- | --- |\n| Lead | 1 |'

  it('replacing a whole mermaid fence hides the old diagram', async () => {
    const { editor } = await mount('Architecture:\n\n```mermaid\nflowchart TB\n  A-->B\n```\n\nLast paragraph.')
    const codeKey = keyOfType(editor, 'codeblock')
    const r = materializeDiffs(editor, [mkDiff({ id: 'cm1', anchorText: '```mermaid\nflowchart TB\n  A-->B\n```', newText: '```mermaid\nflowchart LR\n  A-->C\n```' })], 200)
    expect(r.failed).toEqual([])
    expect(willBeHidden(editor, codeKey)).toBe(true)
  })

  it('replacing a whole table hides the old table', async () => {
    const { editor } = await mount(`Staffing:\n\n${TABLE}\n\nLast paragraph.`)
    const tableKey = keyOfType(editor, 'table')
    const r = materializeDiffs(editor, [mkDiff({ id: 'ct1', anchorText: TABLE, newText: '| Role | Count |\n| --- | --- |\n| Lead | 2 |' })], 200)
    expect(r.failed).toEqual([])
    expect(willBeHidden(editor, tableKey)).toBe(true)
  })

  it('replacing a whole image locates it and hides the old image', async () => {
    const img = '![Figure 4-1 Team structure](./assets/fig07.png)'
    const { editor } = await mount(`The structure:\n\n${img}\n\nResponsibilities are as follows:`)
    const imgKey = editor.getEditorState().read(() => $getRoot().getChildren()[1].getKey())
    const r = materializeDiffs(editor, [mkDiff({ id: 'cg1', anchorText: img, newText: '![Figure 4-1 Project team structure](./assets/fig07b.png)' })], 200)
    expect(r.failed).toEqual([])
    expect(willBeHidden(editor, imgKey)).toBe(true)
  })

  // Accepting would replace only that row, so hiding the whole table would mislead.
  it('an anchor covering one table row does not hide the table', async () => {
    const { editor } = await mount('Staffing:\n\n| Role | Count |\n| --- | --- |\n| Lead | 1 |\n| Member | 3 |\n\nLast paragraph.')
    const tableKey = keyOfType(editor, 'table')
    const r = materializeDiffs(editor, [mkDiff({ id: 'cr1', anchorText: '| Member | 3 |', newText: '| Member | 5 |' })], 200)
    expect(r.failed).toEqual([])
    expect(willBeHidden(editor, tableKey)).toBe(false)
  })

  it('control: a plain paragraph is still hidden', async () => {
    const { editor } = await mount('Architecture:\n\nThe site is in Springfield.\n\nLast paragraph.')
    const pKey = editor.getEditorState().read(() => $getRoot().getChildren()[1].getKey())
    materializeDiffs(editor, [mkDiff({ id: 'cp1', anchorText: 'The site is in Springfield.', newText: 'The site is in north Springfield.' })], 200)
    expect(willBeHidden(editor, pKey)).toBe(true)
  })

  it('insert_after on a table does not hide the table', async () => {
    const { editor } = await mount(`Staffing:\n\n${TABLE}\n\nLast paragraph.`)
    const tableKey = keyOfType(editor, 'table')
    const r = materializeDiffs(editor, [mkDiff({ id: 'ci1', op: 'insert_after', anchorText: TABLE, newText: 'A note under the table.' })], 200)
    expect(r.failed).toEqual([])
    expect(willBeHidden(editor, tableKey)).toBe(false)
  })

  it('wipeReview restores structured blocks and the export equals the original', async () => {
    const { editor, methods } = await mount(`Staffing:\n\n${TABLE}\n\nLast paragraph.`)
    const baseline = methods.getMarkdown()
    materializeDiffs(editor, [mkDiff({ id: 'cw1', anchorText: TABLE, newText: '| Role | Count |\n| --- | --- |\n| Lead | 2 |' })], 200)
    wipeReview(editor)
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().map((n) => n.getType())).toEqual(['paragraph', 'table', 'paragraph'])
    })
    expect(methods.getMarkdown()).toBe(baseline)
  })
})
