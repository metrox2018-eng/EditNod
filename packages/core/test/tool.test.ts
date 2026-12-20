import { describe, expect, it } from 'vitest'
import { createProposeTool } from '../src/tool.js'
import { RevisionStore } from '../src/store.js'
import { MemorySource } from './memory-source.js'

const DOC = 'Note.\n\nNote.\n\nThe team has five departments.\n'

function setup() {
  const src = new MemorySource({ 'docs/plan.md': DOC })
  const store = new RevisionStore(src)
  const tool = createProposeTool(store, {
    resolveDocKey: (document) => {
      if (document.includes('..')) throw new Error('document must stay inside the workspace')
      return document
    },
  })
  return { store, tool }
}

describe('createProposeTool', () => {
  it('describes its parameters as a JSON schema', () => {
    const { tool } = setup()
    expect(tool.name).toBe('propose_edit')
    expect(tool.parameters).toMatchInlineSnapshot(`
      {
        "properties": {
          "anchor_text": {
            "description": "Existing text in the document that the edit replaces or is placed next to. Copy it from the document's current content; it must occur exactly once.",
            "type": "string",
          },
          "document": {
            "description": "The document to edit.",
            "type": "string",
          },
          "new_text": {
            "description": "The replacement text, or the text to insert.",
            "type": "string",
          },
          "op": {
            "description": "How new_text is applied. Defaults to 'replace'.",
            "enum": [
              "replace",
              "insert_after",
              "insert_before",
            ],
            "type": "string",
          },
          "reason": {
            "description": "Why this edit is proposed; shown to the reviewer. Optional.",
            "type": "string",
          },
        },
        "required": [
          "document",
          "anchor_text",
          "new_text",
        ],
        "type": "object",
      }
    `)
  })
  it('rejects malformed arguments with TypeError', async () => {
    const { tool } = setup()
    await expect(tool.execute({ document: 'docs/plan.md', new_text: 'x' })).rejects.toBeInstanceOf(TypeError)
    await expect(tool.execute({ document: 'docs/plan.md', anchor_text: 'five', new_text: 'six', op: 'delete' })).rejects.toBeInstanceOf(TypeError)
    await expect(tool.execute({ document: 'docs/plan.md', anchor_text: 'five', new_text: 'six', reason: 3 })).rejects.toBeInstanceOf(TypeError)
    await expect(tool.execute(null)).rejects.toBeInstanceOf(TypeError)
  })
  it('records a revision and returns its id and reason', async () => {
    const { tool, store } = setup()
    const out = await tool.execute({ document: 'docs/plan.md', anchor_text: 'five departments', new_text: 'six departments', reason: 'A sixth department opened in March.' })
    const [rev] = store.list('docs/plan.md')
    expect(out).toContain(rev.id)
    expect(out).toContain('A sixth department opened in March.')
    expect(out).toContain('replace')
    expect(rev.op).toBe('replace')
  })
  it('reports superseded proposals', async () => {
    const { tool } = setup()
    await tool.execute({ document: 'docs/plan.md', anchor_text: 'five departments', new_text: 'six departments' })
    const out = await tool.execute({ document: 'docs/plan.md', anchor_text: 'five departments', new_text: 'seven departments' })
    expect(out).toContain('replaced 1 earlier proposal')
  })
  it('returns anchor errors to the model as text', async () => {
    const { tool } = setup()
    const ambiguous = await tool.execute({ document: 'docs/plan.md', anchor_text: 'Note.', new_text: 'x' })
    expect(ambiguous.startsWith('anchor_ambiguous')).toBe(true)
    const missing = await tool.execute({ document: 'docs/plan.md', anchor_text: 'A sentence that is nowhere in the file', new_text: 'x' })
    expect(missing.startsWith('anchor_not_found')).toBe(true)
  })
  it('lets resolveDocKey errors and source errors through', async () => {
    const { tool } = setup()
    await expect(tool.execute({ document: '../secret.md', anchor_text: 'a', new_text: 'b' })).rejects.toThrow('inside the workspace')
    await expect(tool.execute({ document: 'other.md', anchor_text: 'a', new_text: 'b' })).rejects.toThrow('no such document')
  })
  it('accepts a custom name and formatters', async () => {
    const src = new MemorySource({ d: DOC })
    const tool = createProposeTool(new RevisionStore(src), {
      resolveDocKey: (d) => d,
      name: 'suggest_change',
      formatResult: ({ revision }) => `ok ${revision.op}`,
      formatError: (e) => `failed: ${e.code}`,
    })
    expect(tool.name).toBe('suggest_change')
    expect(await tool.execute({ document: 'd', anchor_text: 'five', new_text: 'six' })).toBe('ok replace')
    expect(await tool.execute({ document: 'd', anchor_text: 'Note.', new_text: 'x' })).toBe('failed: anchor_ambiguous')
  })
})
