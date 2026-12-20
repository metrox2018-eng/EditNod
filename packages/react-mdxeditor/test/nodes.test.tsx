// Node model behaviour only: runs headless, no DOM rendering.
import { createEditor } from 'lexical'
import { describe, expect, it } from 'vitest'
import { ChangeSegNode, NewBlockNode } from '../src/nodes.js'

const editor = (): ReturnType<typeof createEditor> =>
  createEditor({
    nodes: [ChangeSegNode, NewBlockNode],
    onError: (e) => {
      throw e
    },
  })

describe('review nodes', () => {
  it('ChangeSegNode: type, diff id, clone and JSON round trip', () => {
    editor().update(
      () => {
        const n = new ChangeSegNode(['d1'])
        expect(ChangeSegNode.getType()).toBe('rl-change-seg')
        expect(n.getDiffId()).toBe('d1')
        const json = n.exportJSON()
        expect(json.type).toBe('rl-change-seg')
        expect(ChangeSegNode.importJSON(json).getDiffId()).toBe('d1')
        expect(ChangeSegNode.clone(n).getDiffId()).toBe('d1')
      },
      { discrete: true },
    )
  })

  it('NewBlockNode: block-level, round-trips diff id, old text and new text', () => {
    editor().update(
      () => {
        const n = new NewBlockNode('d2', 'old', 'new')
        expect(NewBlockNode.getType()).toBe('rl-new-block')
        expect(n.isInline()).toBe(false)
        expect(n.getDiffId()).toBe('d2')
        const json = n.exportJSON()
        expect(json.type).toBe('rl-new-block')
        expect(json.diffId).toBe('d2')
        expect(json.oldText).toBe('old')
        expect(json.newText).toBe('new')
        expect(NewBlockNode.importJSON(json).getDiffId()).toBe('d2')
      },
      { discrete: true },
    )
  })

  it('NewBlockNode: clone keeps every field', () => {
    editor().update(
      () => {
        const cloned = NewBlockNode.clone(new NewBlockNode('d3', 'original', 'rewritten'))
        expect(cloned.getDiffId()).toBe('d3')
        const json = cloned.exportJSON()
        expect(json.oldText).toBe('original')
        expect(json.newText).toBe('rewritten')
      },
      { discrete: true },
    )
  })

  it('ChangeSegNode: importJSON restores base fields such as direction', () => {
    editor().update(
      () => {
        const json = { ...new ChangeSegNode(['d4']).exportJSON(), direction: 'rtl' as const }
        const restored = ChangeSegNode.importJSON(json)
        expect(restored.getDiffId()).toBe('d4')
        expect(restored.getDirection()).toBe('rtl')
      },
      { discrete: true },
    )
  })
})
