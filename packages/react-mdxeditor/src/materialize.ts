/** Project revisions and marks onto the document without adding them to undo history. */
import { $isRangeSelection, $getSelection, $setSelection, $createRangeSelection, $isElementNode, $isTextNode, $getNodeByKey, $getRoot, $nodesOfType, HISTORIC_TAG, type LexicalEditor, type LexicalNode, type NodeKey, type PointType } from 'lexical'
import { $unwrapMarkNode, $wrapSelectionInMarkNode } from '@lexical/mark'
import { $isListItemNode, $isListNode } from '@lexical/list'
import { $isCodeBlockNode, $isImageNode, $isTableNode, type ImageNode } from '@mdxeditor/editor'
import { $isHorizontalRuleNode } from '@lexical/react/LexicalHorizontalRuleNode'
import type { Mark, Revision } from '@editnod/core'
import { anchorLines, canonicalTableRows, crossBlockExtent, locateAnchor, THEMATIC_BREAK_TEXT } from './locate.js'
import { $isReplacedBlockNode, BLOCK_REPLACED_MARK, ChangeSegNode, NewBlockNode, ReplacedBlockNode, SeverityMarkNode } from './nodes.js'

const HISTORIC = { discrete: true, tag: HISTORIC_TAG } as const

/**
 * Text offsets [start, end) inside a block to a range selection, accumulated across text nodes.
 * Takes the block node (which may be a list item) rather than a root index. Collapses to a caret when
 * start === end. Must run inside an editor update or read.
 */
export function $selectRangeInBlock(block: LexicalNode | null, start: number, end: number): ReturnType<typeof $createRangeSelection> | null {
  if (!$isElementNode(block) || start < 0 || end < start) return null
  type Point = { key: NodeKey; offset: number; type: 'text' | 'element' }
  const segments: { start: number; end: number; before: Point; after: Point; text: boolean }[] = []
  let length = 0
  const walk = (node: LexicalNode): void => {
    if ($isElementNode(node)) {
      const children = node.getChildren()
      children.forEach((child, i) => { walk(child); length += separatorSize(child, i, children.length) })
      return
    }
    const text = $isTextNode(node)
    const size = $isImageNode(node) ? imageReviewText(node).length : node.getTextContentSize()
    const parent = node.getParentOrThrow(), index = node.getIndexWithinParent()
    segments.push({ start: length, end: length + size, text,
      before: text ? { key: node.getKey(), offset: 0, type: 'text' } : { key: parent.getKey(), offset: index, type: 'element' },
      after: text ? { key: node.getKey(), offset: size, type: 'text' } : { key: parent.getKey(), offset: index + 1, type: 'element' },
    })
    length += size
  }
  walk(block)
  if (end > length) return null
  const pointAt = (offset: number): Point | null => {
    for (const segment of segments) {
      if (offset < segment.start || offset > segment.end) continue
      if (segment.text) return { ...segment.before, offset: offset - segment.start }
      if (offset === segment.start) return segment.before
      if (offset === segment.end) return segment.after
      return null // inside an image's markdown: not a caret position
    }
    return null
  }
  const a = pointAt(start), f = pointAt(end)
  if (!a || !f) return null
  if (start !== end && !segments.some(s => s.text && s.start < end && s.end > start)) return null
  // An image alone cannot be wrapped in a mark; structured blocks are hosted instead.
  const sel = $createRangeSelection()
  sel.anchor.set(a.key, a.offset, a.type)
  sel.focus.set(f.key, f.offset, f.type)
  return sel
}

/** Images are addressed by their markdown form with the src from the document, not the preview URL. */
export function imageReviewText(node: ImageNode): string {
  return `![${node.getAltText()}](${node.getSrc()})`
}

/**
 * Addressable blocks in document order: root children, except that lists expand to their leaf list
 * items (so a card can target one item) and replaced-block hosts expand to the block they hold.
 */
function addressableBlocks(): LexicalNode[] {
  const out: LexicalNode[] = []
  const walk = (node: LexicalNode): void => {
    if ($isReplacedBlockNode(node)) {
      for (const child of node.getChildren()) walk(child)
    } else if ($isListNode(node)) {
      for (const child of node.getChildren()) walk(child)
    } else if ($isListItemNode(node)) {
      const nested = node.getChildren().find($isListNode)
      if (nested) walk(nested)
      else out.push(node)
    } else {
      out.push(node)
    }
  }
  for (const child of $getRoot().getChildren()) walk(child)
  return out
}

type MdastTextNode = { type?: string; value?: unknown; alt?: unknown; children?: unknown }

function mdastText(node: unknown): string {
  if (Array.isArray(node)) return node.map(mdastText).join('')
  if (!node || typeof node !== 'object') return ''
  const item = node as MdastTextNode
  if (typeof item.value === 'string') return item.value
  if (item.type === 'image' && typeof item.alt === 'string') return item.alt
  return Array.isArray(item.children) ? item.children.map(mdastText).join('') : ''
}

/** Same separator between blocks as Lexical's ElementNode.getTextContent. */
function separatorSize(node: LexicalNode, index: number, count: number): number {
  return $isElementNode(node) && !node.isInline() && index < count - 1 ? 2 : 0
}

/** Block text with images counted in their markdown form, also inside links and formatting. */
function blockTextWithImages(node: LexicalNode): string {
  if ($isImageNode(node)) return imageReviewText(node)
  if (!$isElementNode(node)) return node.getTextContent()
  const children = node.getChildren()
  return children.map((child, i) => blockTextWithImages(child) + '\n'.repeat(separatorSize(child, i, children.length))).join('')
}

/** A Lexical point to the offset inside a block, on the same scale as selections and anchor matching. */
export function $reviewOffsetInBlock(block: LexicalNode, point: PointType): number | null {
  let node = point.getNode()
  const beforeChildren = (parent: LexicalNode, end: number): number => {
    if (!$isElementNode(parent)) return 0
    const children = parent.getChildren()
    return children.slice(0, end).reduce((sum, child, i) => sum + blockTextWithImages(child).length + separatorSize(child, i, children.length), 0)
  }
  let offset = point.type === 'text' ? point.offset : beforeChildren(node, point.offset)
  while (node.getKey() !== block.getKey()) {
    const parent = node.getParent()
    if (!parent) return null
    offset += beforeChildren(parent, node.getIndexWithinParent())
    node = parent
  }
  return offset
}

/**
 * The text an anchor is matched against. Decorator nodes have empty text content, so each kind gets
 * its own: tables use canonical rows, code blocks their code, horizontal rules `---`. The anchor side
 * folds the same way in `anchorLines`.
 */
function addressableBlockText(block: LexicalNode): string {
  if ($isHorizontalRuleNode(block)) return THEMATIC_BREAK_TEXT
  if ($isCodeBlockNode(block)) return block.getCode()
  if (!$isTableNode(block)) return blockTextWithImages(block)
  const rows = block.getMdastNode().children.map((row) => row.children.map((cell) => mdastText(cell)))
  return canonicalTableRows(rows)
}

/** Remove every review node and put hosted blocks back where they were. */
export function wipeReview(editor: LexicalEditor): void {
  editor.update(() => {
    for (const n of $nodesOfType(SeverityMarkNode)) $unwrapMarkNode(n)
    for (const n of $nodesOfType(ChangeSegNode)) $unwrapMarkNode(n)
    for (const n of $nodesOfType(NewBlockNode)) n.remove()
    for (const n of $nodesOfType(ReplacedBlockNode)) {
      for (const child of n.getChildren()) n.insertBefore(child)
      n.remove()
    }
  }, HISTORIC)
}

/** A located revision and the consecutive blocks it covers (1 for a single-block hit). */
type Located = { d: Revision; blockIndex: number; blockKey: NodeKey; blockKeys: NodeKey[] }

/**
 * Whether the anchor covers a whole structured block. A table is hidden only if the anchor contains the
 * whole table: an anchor covering one row replaces only that row, and hiding the table would mislead.
 */
function coversWholeBlock(anchorText: string, blockText: string): boolean {
  return blockText.length > 0 && anchorLines(anchorText).includes(blockText)
}

/**
 * Draw a card for every revision. The old block is hidden (a sentinel mark for text blocks, a host for
 * structured blocks) and the card shows old and new text together. Revisions whose anchor cannot be
 * located are returned in `failed`. `editor` must be the root editor; `contentLength` is the length of
 * the markdown source and breaks ties between several matches.
 */
export function materializeDiffs(
  editor: LexicalEditor,
  revisions: readonly Revision[],
  contentLength: number,
): { card: string[]; failed: string[] } {
  wipeReview(editor)
  const out = { card: [] as string[], failed: [] as string[] }
  editor.update(() => {
    // Locate everything on a frozen snapshot first; writing while locating would let earlier writes
    // shift later positions.
    const blocks = addressableBlocks()
    const blockTexts = blocks.map(addressableBlockText)
    const located: Located[] = []
    for (const d of revisions) {
      const hit = locateAnchor(blockTexts, d.anchorText, d.charOffset, contentLength)
      if (!hit) {
        out.failed.push(d.id)
        continue
      }
      const extent = 'crossBlock' in hit ? crossBlockExtent(blockTexts, d.anchorText, hit.blockIndex) : 1
      located.push({
        d,
        blockIndex: hit.blockIndex,
        blockKey: blocks[hit.blockIndex].getKey(),
        blockKeys: blocks.slice(hit.blockIndex, hit.blockIndex + extent).map((b) => b.getKey()),
      })
    }

    // Write in descending document order: an insertion only moves later siblings.
    located.sort((a, b) => b.blockIndex - a.blockIndex)

    // Mark each block once, even when several revisions hit it; a second wrap would nest marks.
    const wrapped = new Set<NodeKey>()
    for (const item of located) {
      // An insert keeps its anchor: do not hide it, and show no old text.
      const isInsert = item.d.op === 'insert_after' || item.d.op === 'insert_before'
      let lastKey: NodeKey | null = null
      for (const [offset, k] of item.blockKeys.entries()) {
        const b = $getNodeByKey(k)
        if (!b) continue
        lastKey = k
        if (isInsert || wrapped.has(k)) continue
        const size = addressableBlockText(b).length
        const sel = size > 0 ? $selectRangeInBlock(b, 0, size) : null
        if (sel) {
          $wrapSelectionInMarkNode(sel, false, item.d.id, () => new ChangeSegNode([item.d.id, BLOCK_REPLACED_MARK]))
        } else if (coversWholeBlock(item.d.anchorText, blockTexts[item.blockIndex + offset] ?? '') && !$isReplacedBlockNode(b.getParent())) {
          const holder = new ReplacedBlockNode(item.d.id)
          b.replace(holder)
          holder.append(b)
        }
        wrapped.add(k)
      }
      // Cards go at the top level (a decorator inside a ListNode would break the export): before the
      // first block for insert_before, otherwise after the last, where the new text will land.
      const newBlock = new NewBlockNode(item.d.id, isInsert ? '' : item.d.anchorText, item.d.newText)
      const before = item.d.op === 'insert_before'
      const anchorNode = $getNodeByKey(before ? item.blockKey : (lastKey ?? item.blockKey))
      const host = anchorNode?.getTopLevelElement() ?? anchorNode
      if (before) host?.insertBefore(newBlock)
      else host?.insertAfter(newBlock)
      out.card.push(item.d.id)
    }
  }, HISTORIC)
  return out
}

/** Draw active marks after revisions. Hidden and overlapping ranges remain available in the sidebar. */
export function materializeMarks(editor: LexicalEditor, marks: readonly Mark[], contentLength: number) {
  const out = { hit: [] as string[], missed: [] as string[], yielded: [] as string[], crossBlock: [] as string[] }
  editor.update(() => {
    for (const n of $nodesOfType(SeverityMarkNode)) $unwrapMarkNode(n)
    const blocks = addressableBlocks().filter(block => !(block instanceof NewBlockNode))
    const texts = blocks.map(addressableBlockText)
    const hidden = new Set($nodesOfType(ChangeSegNode).flatMap(n => n.getParentKeys()))
    const occupied = new Map<number, { start: number; end: number }[]>()
    for (const m of marks) {
      if (m.status !== 'active') continue
      const hit = locateAnchor(texts, m.anchorText, m.charOffset, contentLength)
      if (!hit) { out.missed.push(m.id); continue }
      if ('crossBlock' in hit) { out.crossBlock.push(m.id); continue }
      const { blockIndex, start, end } = hit
      const block = blocks[blockIndex]
      const ranges = occupied.get(blockIndex) ?? []
      if (hidden.has(block.getKey()) || $isReplacedBlockNode(block.getParent())
        || ranges.some(r => start < r.end && end > r.start)) {
        out.yielded.push(m.id)
        continue
      }
      const sel = $selectRangeInBlock(block, start, end)
      if (!sel) { out.missed.push(m.id); continue }
      // Lexical collapses the selection at the new mark. Keep the user's editing caret instead.
      const selection = $getSelection()?.clone() ?? null
      const offsets = $isRangeSelection(selection)
        ? [selection.anchor, selection.focus].map(point => $reviewOffsetInBlock(block, point))
        : []
      $wrapSelectionInMarkNode(sel, false, m.id, ids => new SeverityMarkNode(ids, m.severity))
      if ($isRangeSelection(selection)) {
        // Splitting the text can invalidate the old node keys inside this block.
        for (const [i, point] of [selection.anchor, selection.focus].entries()) {
          const offset = offsets[i]
          if (offset === null) continue
          const mapped = $selectRangeInBlock(block, offset, offset)?.anchor
          if (mapped) point.set(mapped.key, mapped.offset, mapped.type)
        }
      }
      $setSelection(selection)
      ranges.push({ start, end })
      occupied.set(blockIndex, ranges)
      out.hit.push(m.id)
    }
  }, HISTORIC)
  return out
}
