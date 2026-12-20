import type { LexicalEditor } from 'lexical'
import type { ReviewLabels } from './labels.js'

/**
 * What the cards inside one editor need from their host. Cards live in Lexical decorator nodes,
 * which cannot receive React props, so the host registers this per root editor.
 */
export interface ReviewContext {
  onAccept(id: string): void
  onReject(id: string): void
  /** Turn an image path from the markdown into a displayable URL. */
  resolveImage?: (src: string) => Promise<string>
  inlineReplacements?: boolean
  labels: ReviewLabels
  /** Called when the editor returns to rich-text view, so the host can draw the cards again. */
  rematerialize?: () => void
}

const contexts = new WeakMap<LexicalEditor, ReviewContext>()

/** Register the context for a root editor; pass null to remove it. */
export function setReviewContext(editor: LexicalEditor, ctx: ReviewContext | null): void {
  if (ctx) contexts.set(editor, ctx)
  else contexts.delete(editor)
}

export function getReviewContext(editor: LexicalEditor): ReviewContext | null {
  return contexts.get(editor) ?? null
}
