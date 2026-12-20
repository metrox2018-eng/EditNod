import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { RevisionStore, createProposeTool } from '@editnod/core'
import { DemoStore, MemoryDoc } from '../src/memory-doc.js'
import { DEMO_DOC, parseRequest, preparePrompt, prompts, runStep } from '../src/script.js'

const SAMPLE = readFileSync(new URL('../src/sample.md', import.meta.url), 'utf8')

function setup() {
  const doc = new MemoryDoc(DEMO_DOC, SAMPLE)
  const store = new RevisionStore(doc)
  const tool = createProposeTool(store, {
    resolveDocKey(document) {
      if (document !== DEMO_DOC) throw new Error(`unknown document: ${document}`)
      return document
    },
  })
  const calls: unknown[] = []
  const execute = tool.execute
  tool.execute = (args) => {
    calls.push(args)
    return execute(args)
  }
  return { doc, store, tool, calls }
}

describe('scripted editing requests', () => {
  for (const prompt of prompts) {
    it(`proposes two distinct edits for ${prompt.label} and writes only accepted changes`, async () => {
      const { doc, store, tool, calls } = setup()
      const receipts = []
      for (const step of preparePrompt(prompt, SAMPLE).steps) receipts.push(await runStep(tool, step))
      for (const c of calls) expect(c).toMatchObject({ document: DEMO_DOC })
      expect(calls).toHaveLength(prompt.steps.length)
      if (prompt.label === 'Update sync and history') {
        expect(receipts[1]).toMatch(/^anchor_ambiguous/)
        expect(receipts[2]).toContain('history')
      }
      const revisions = store.list(DEMO_DOC)
      expect(revisions).toHaveLength(2)
      const [first, second] = revisions
      expect(first.charOffset).toBeLessThan(second.charOffset)
      await store.reject(DEMO_DOC, [second.id])
      expect((await doc.read(DEMO_DOC)).content).toBe(SAMPLE)
      const outcome = await store.accept(DEMO_DOC, [first.id])
      expect(outcome.drifted).toEqual([])
      const replacement = first.op === 'insert_before' ? first.newText + first.anchorText : first.newText
      expect((await doc.read(DEMO_DOC)).content).toBe(SAMPLE.replace(first.anchorText, replacement))
    })
  }

  it('inserts a section before Support and a setup step after the install command', async () => {
    const { doc, store, tool } = setup()
    for (const step of prompts.find(p => p.label === 'Expand content')!.steps) await runStep(tool, step)
    const revisions = store.list(DEMO_DOC)
    expect(revisions.map(r => r.op)).toEqual(['insert_before', 'insert_after'])
    const result = await store.accept(DEMO_DOC, revisions.map(r => r.id))
    expect(result.accepted).toHaveLength(2)
    const { content } = await doc.read(DEMO_DOC)
    expect(content).toMatch(/## Privacy[\s\S]+## Support/)
    expect(content).toMatch(/npm install -g orbit-notes[\s\S]+orbit init/)
  })
})

it('a proposal queued behind a draft save sees the new text and version', async () => {
  const doc = new MemoryDoc(DEMO_DOC, 'Blue')
  const write = doc.write.bind(doc)
  vi.spyOn(doc, 'write').mockImplementation(async (...args) => {
    // Yield so a proposal outside the save queue would read the previous version.
    await Promise.resolve()
    return write(...args)
  })
  const store = new DemoStore(doc)
  const save = store.save(DEMO_DOC, 'Green')
  const proposal = store.propose(DEMO_DOC, { anchorText: 'Green', newText: 'Yellow' })
  const [, { revision }] = await Promise.all([save, proposal])
  expect(revision.baseVersion).toBe('2')
  expect((await doc.read(DEMO_DOC)).content).toBe('Green')
})

describe('local chat requests', () => {
  it('routes preset names and replaces a unique phrase with its paragraph intact', () => {
    expect(parseRequest('Fix grammar', SAMPLE)).toBe(prompts.find(p => p.label === 'Fix grammar'))
    const prompt = parseRequest('Replace "5 minutes" with "2 minutes"', SAMPLE)
    expect(prompt?.steps).toMatchObject([{
      anchor_text: 'The sync interval is 5 minutes.',
      new_text: 'The sync interval is 2 minutes.',
    }])
  })

  it('never guesses the location or action when a request is unclear', () => {
    expect(parseRequest('Replace "30 days" with "3 days"', SAMPLE)).toBeNull()
    expect(parseRequest('Replace "missing" with "2 minutes"', SAMPLE)).toBeNull()
    expect(parseRequest('Do something', SAMPLE)).toBeNull()
  })
})

describe('marks after a host save', () => {
  const history = { category: 'History', description: 'Extend history', anchorText: '30 days', suggestion: '90 days' }

  it('does not transfer a history suggestion to the refund period', async () => {
    const doc = new MemoryDoc(DEMO_DOC, 'History: 30 days. Refunds: 14 days.')
    const store = new DemoStore(doc)
    const [mark] = await store.markRanges(DEMO_DOC, [history])
    const edited = 'History: 60 days. Refunds: 30 days.'
    await store.save(DEMO_DOC, edited)
    expect(store.listMarks(DEMO_DOC)[0]).toMatchObject({ status: 'failed_anchor', failureReason: 'changed', charOffset: -1 })
    await expect(store.applyMark(DEMO_DOC, mark.id)).rejects.toMatchObject({ code: 'mark_unavailable' })
    expect(store.list(DEMO_DOC)).toEqual([])
    expect((await doc.read(DEMO_DOC)).content).toBe(edited)
  })

  it('rejects a new occurrence of the quote even at the same offset', async () => {
    const doc = new MemoryDoc(DEMO_DOC, 'History: 30 days.')
    const store = new DemoStore(doc)
    await store.markRanges(DEMO_DOC, [history])
    await store.save(DEMO_DOC, 'Refunds: 30 days.')
    expect(store.listMarks(DEMO_DOC)[0].status).toBe('failed_anchor')
  })

  it('preserves an intact passage across repeated shifts and invalidates a duplicate', async () => {
    const doc = new MemoryDoc(DEMO_DOC, 'History: 30 days.')
    const store = new DemoStore(doc)
    await store.markRanges(DEMO_DOC, [history])
    await store.save(DEMO_DOC, '📘 History: 30 days.')
    await store.save(DEMO_DOC, '📘 History: 30 days.\nUpdated')
    expect(store.listMarks(DEMO_DOC)[0]).toMatchObject({ status: 'active', charOffset: 12, baseVersion: '3' })
    await store.save(DEMO_DOC, '📘 History: 30 days.\nRefunds: 30 days.')
    expect(store.listMarks(DEMO_DOC)[0].status).toBe('failed_anchor')
  })
})
