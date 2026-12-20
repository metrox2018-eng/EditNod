/**
 * Export the original text without review cards or annotations. Switching back to rich text
 * can rebuild the Lexical tree, so the plugin asks the host to redraw the review.
 */
import { addExportVisitor$, addLexicalNode$, realmPlugin, rootEditor$, viewMode$ } from '@mdxeditor/editor'
import type { LexicalExportVisitor, ViewMode } from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import type { RootContent as MdastRootContent } from 'mdast'
import { getReviewContext } from './context.js'
import { $isChangeSegNode, $isNewBlockNode, $isReplacedBlockNode, ChangeSegNode, NewBlockNode, ReplacedBlockNode, SeverityMarkNode } from './nodes.js'

const SeverityMarkVisitor: LexicalExportVisitor<SeverityMarkNode, MdastRootContent> = {
  testLexicalNode: (node): node is SeverityMarkNode => node instanceof SeverityMarkNode,
  visitLexicalNode({ lexicalNode, mdastParent, actions }) {
    actions.visitChildren(lexicalNode, mdastParent)
  },
}

const ChangeSegVisitor: LexicalExportVisitor<ChangeSegNode, MdastRootContent> = {
  testLexicalNode: (node): node is ChangeSegNode => $isChangeSegNode(node),
  visitLexicalNode({ lexicalNode, mdastParent, actions }) {
    // The marked text is the document's own text: export it unchanged.
    actions.visitChildren(lexicalNode, mdastParent)
  },
}

const ReplacedBlockVisitor: LexicalExportVisitor<ReplacedBlockNode, MdastRootContent> = {
  testLexicalNode: (node): node is ReplacedBlockNode => $isReplacedBlockNode(node),
  visitLexicalNode({ lexicalNode, mdastParent, actions }) {
    // The host only hides the original block; export the block and leave no trace of the host.
    actions.visitChildren(lexicalNode, mdastParent)
  },
}

const NewBlockVisitor: LexicalExportVisitor<NewBlockNode, MdastRootContent> = {
  testLexicalNode: (node): node is NewBlockNode => $isNewBlockNode(node),
  visitLexicalNode() {
    // Cards are a view of pending revisions and are never exported.
  },
}

export interface ReviewPluginOptions {
  /** Receives the root Lexical editor once MDXEditor has created it. */
  onEditor?: (editor: LexicalEditor) => void
}

export const reviewPlugin = realmPlugin<ReviewPluginOptions>({
  init(realm, params) {
    realm.pubIn({
      [addLexicalNode$]: [SeverityMarkNode, ChangeSegNode, NewBlockNode, ReplacedBlockNode],
      [addExportVisitor$]: [SeverityMarkVisitor, ChangeSegVisitor, NewBlockVisitor, ReplacedBlockVisitor],
    })
    // rootEditor$ is published after every plugin's init, so subscribing here does not miss it.
    let rootEditor: LexicalEditor | null = null
    realm.sub(rootEditor$, (editor) => {
      rootEditor = editor
      if (editor && params?.onEditor) params.onEditor(editor)
    })
    // realm.sub does not replay the current value, so start from the real current view mode.
    let prevMode: ViewMode = realm.getValue(viewMode$)
    realm.sub(viewMode$, (mode) => {
      if (mode === 'rich-text' && prevMode !== 'rich-text' && rootEditor) {
        getReviewContext(rootEditor)?.rematerialize?.()
      }
      prevMode = mode
    })
  },
})
