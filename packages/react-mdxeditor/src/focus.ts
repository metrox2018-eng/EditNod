/**
 * Focus a revision inside one editor: mark its elements `.focused` and scroll one into view.
 * A replaced block is hidden (`.rl-del-block`), so the scroll target skips it; scrolling to a hidden
 * element does nothing. Only `root` is searched and cleared, so editors on one page do not interfere.
 * Returns whether the revision has an element in `root`.
 */
export function focusRevision(root: HTMLElement, id: string): boolean {
  root.querySelectorAll('[data-diff-id].focused').forEach((n) => n.classList.remove('focused'))
  const els = [...root.querySelectorAll('[data-diff-id]')].filter((el) => el.getAttribute('data-diff-id') === id)
  els.forEach((el) => el.classList.add('focused'))
  const target = els.find((el) => !el.classList.contains('rl-del-block')) ?? els[0]
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  return target !== undefined
}

/** Highlight all fragments of one mark within this editor. Pass null to clear. */
export function focusMark(root: HTMLElement, id: string | null, scroll = true): boolean {
  const marks = [...root.querySelectorAll<HTMLElement>('.rl-mark[data-mark-id]')]
  const target = marks.find(el => el.dataset.markId === id)
  for (const el of marks) el.classList.toggle('focused', el.dataset.markId === id)
  if (scroll) target?.scrollIntoView({ block: 'nearest' })
  return !!target
}
