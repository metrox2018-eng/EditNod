import { expect, it, vi } from 'vitest'
import { createMarkRangesTool, RevisionStore } from '../src/index.js'
import { MemorySource } from './memory-source.js'

const doc = 'guide'
const text = '📘 Sync in 5 minutes. History: 30 days. Refunds: 30 days.'
const issue = { category: 'Sync', anchorText: '5 minutes', description: 'Check the interval.', suggestion: '1 minute' }
const note = { category: 'Policy', anchorText: 'Refunds: 30 days', description: 'Confirm with support.' }

function setup() {
  const source = new MemorySource({ guide: text, other: text })
  const store = new RevisionStore(source)
  const changed = vi.fn()
  store.subscribe(changed)
  return { source, store, changed }
}

it('groups a scan, anchors UTF-16 offsets, and reports ambiguous and missing ranges without writing', async () => {
  const { store, source, changed } = setup()
  const tool = createMarkRangesTool(store, { resolveDocKey: name => name === 'guide.md' ? doc : 'other' })
  const receipt = await tool.execute({ document: 'guide.md', scan_topic: 'Facts',
    marks: ['5 minutes', '30 days', 'never here'].map(anchor_text => ({ anchor_text, category: 'Check', description: 'Verify.' })) })
  expect(tool.name).toBe('mark_ranges')
  expect(receipt).toContain('2 failed')
  const marks = store.listMarks(doc)
  expect(marks).toHaveLength(3)
  expect(marks[0]).toMatchObject({ scanTopic: 'Facts', severity: 'info', status: 'active', charOffset: text.indexOf('5 minutes') })
  expect(marks.map(m => m.failureReason)).toEqual([undefined, 'ambiguous', 'not_found'])
  expect(new Set(marks.map(m => m.scanId)).size).toBe(1)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(source.writes).toBe(0)
  expect(store.list(doc)).toEqual([])
})

it('validates the entire scan and document before recording anything', async () => {
  const { store } = setup()
  const tool = createMarkRangesTool(store, { resolveDocKey: () => { throw new Error('denied') } })
  await expect(tool.execute({ document: doc, marks: [{ anchor_text: 'ok', category: 'Check', description: 'Verify.' }] })).rejects.toThrow('denied')
  await expect(tool.execute({ document: doc, marks: [null] })).rejects.toThrow(TypeError)
  for (const inputs of [[], Array(11).fill(issue), [issue, { ...note, anchorText: 'x' }], [{ ...issue, severity: 'bad' }]]) {
    await expect(store.markRanges(doc, inputs)).rejects.toThrow(TypeError)
  }
  expect(store.listMarks(doc)).toEqual([])
})

it('converts exactly once to a pending edit, then shifts other marks only after acceptance', async () => {
  const { store, source } = setup()
  const [first, other] = await store.markRanges(doc, [issue, note])
  const results = await Promise.allSettled([store.applyMark(doc, first.id), store.applyMark(doc, first.id)])
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  const [edit] = store.list(doc)
  expect(edit).toMatchObject({ anchorText: '5 minutes', newText: '1 minute', op: 'replace' })
  expect(store.listMarks(doc)[0]).toMatchObject({ status: 'applied', appliedRevisionId: edit.id })
  expect(source.writes).toBe(0)
  await store.accept(doc, [edit.id])
  expect(source.content(doc)).toBe(text.replace('5 minutes', '1 minute'))
  expect(store.listMarks(doc)[1]).toMatchObject({ id: other.id, charOffset: other.charOffset - 1, baseVersion: '2' })
  await expect(store.applyMark(doc, other.id)).rejects.toThrow()
})

it('never supersedes a pending edit or retargets a stale suggestion', async () => {
  const { store, source } = setup()
  const [mark] = await store.markRanges(doc, [issue])
  const { revision } = await store.propose(doc, { anchorText: issue.anchorText, newText: '2 minutes' })
  await expect(store.applyMark(doc, mark.id)).rejects.toThrow()
  expect(store.list(doc)).toEqual([revision])
  await store.reject(doc, [revision.id])
  source.set(doc, 'Other: ' + text)
  await expect(store.applyMark(doc, mark.id)).rejects.toMatchObject({ code: 'version_conflict' })
  expect(store.list(doc)).toEqual([])
  expect(source.writes).toBe(0)
})

it('invalidates overwritten marks and isolates dismissal, deletion and drop by document and scan', async () => {
  const { store } = setup()
  const [a, b] = await store.markRanges(doc, [issue, note])
  const [c] = await store.markRanges(doc, [note])
  await store.markRanges('other', [issue])
  const { revision } = await store.propose(doc, { anchorText: issue.anchorText, newText: '2 minutes' })
  await store.accept(doc, [revision.id])
  expect(store.listMarks(doc).find(m => m.id === a.id)?.status).toBe('failed_anchor')
  await store.dismissMarks(doc, b.scanId)
  expect(store.listMarks(doc).find(m => m.id === b.id)?.status).toBe('dismissed')
  expect(store.listMarks(doc).find(m => m.id === c.id)?.status).toBe('active')
  await store.dismissMark(doc, c.id)
  await store.deleteMark(doc, a.id)
  expect(store.listMarks(doc).map(m => m.status)).toEqual(['dismissed', 'dismissed'])
  await store.drop(doc)
  expect(store.listMarks(doc)).toEqual([])
  expect(store.listMarks('other')).toHaveLength(1)
})

it('retains the actual text of a fuzzy match and isolates returned records from callers', async () => {
  const { store } = setup()
  const [m] = await store.markRanges(doc, [{ ...issue, anchorText: 'Sync in 5 minute.', suggestion: 'Sync in 1 minute.' }])
  expect(m.anchorText).toBe('Sync in 5 minutes.')
  m.suggestion = 'Unreviewed'
  store.listMarks(doc)[0].suggestion = 'Also unreviewed'
  expect((await store.applyMark(doc, m.id)).newText).toBe('Sync in 1 minute.')
})

it('invalidates stale marks upon discovering a newer document version', async () => {
  const { store, source } = setup()
  const [m] = await store.markRanges(doc, [issue])
  source.set(doc, text.replace('5 minutes', '7 minutes'))
  await expect(store.applyMark(doc, m.id)).rejects.toMatchObject({ code: 'version_conflict' })
  expect(store.listMarks(doc)[0]).toMatchObject({ status: 'failed_anchor', failureReason: 'changed' })
})

class EditingStore extends RevisionStore {
  constructor(private readonly memory: MemorySource) {
    super(memory)
  }

  save(content: string) {
    return this.serial(doc, async () => {
      const { version } = await this.memory.read(doc)
      const next = await this.memory.write(doc, content, version)
      this.reconcileMarks(doc, content, version, next)
    })
  }
}

it('does not move a mark to a different field when the label follows the quote', async () => {
  const store = new EditingStore(new MemorySource({ guide: '30 days of history' }))
  const [m] = await store.markRanges(doc, [{ ...issue, anchorText: '30 days' }])
  await store.save('30 days to request a refund')
  await expect(store.applyMark(doc, m.id)).rejects.toMatchObject({ code: 'mark_unavailable' })
})

it('keeps intact marks across deletion of another mark, an accepted edit and a later host save', async () => {
  const source = new MemorySource({ guide: 'Heading\nSync in 5 minutes.' })
  const store = new EditingStore(source)
  const [heading, m] = await store.markRanges(doc, [{ ...note, anchorText: 'Heading' }, issue])
  await store.deleteMark(doc, heading.id)
  const { revision } = await store.propose(doc, { anchorText: 'Sync in', newText: 'Refresh in' })
  await store.accept(doc, [revision.id])
  await store.save('Title\nRefresh in 5 minutes.')
  const edit = await store.applyMark(doc, m.id)
  await store.accept(doc, [edit.id])
  expect(source.content(doc)).toBe('Title\nRefresh in 1 minute.')
})

it.each(['30 days', 'Keep 30 days.'])('does not move %s to the next section when a line is reused', async anchorText => {
  const store = new EditingStore(new MemorySource({ guide: '## History\n\nKeep 30 days.\n\n## Refunds\n\nKeep 14 days.' }))
  const [mark] = await store.markRanges(doc, [{ ...issue, anchorText }])
  await store.save('## History\n\nKeep 60 days.\n\n## Refunds\n\nKeep 30 days.')
  await expect(store.applyMark(doc, mark.id)).rejects.toMatchObject({ code: 'mark_unavailable' })
})

it('keeps a mark when a draft prefix is added and then removed', async () => {
  const store = new EditingStore(new MemorySource({ guide: 'Sync in 5 minutes.' }))
  const [mark] = await store.markRanges(doc, [issue])
  await store.save('Draft: Sync in 5 minutes.')
  await store.save('Sync in 5 minutes.')
  await expect(store.applyMark(doc, mark.id)).resolves.toMatchObject({ baseVersion: '3', charOffset: 8 })
})

it('refuses to turn a mark into a second copy of an adjacent pending insertion', async () => {
  const source = new MemorySource({ guide: 'ABCD' })
  const store = new RevisionStore(source)
  const [m] = await store.markRanges(doc, [{ ...issue, anchorText: 'CD', suggestion: '\n\nExtra\n\nCD' }])
  const { revision } = await store.propose(doc, { anchorText: 'AB', op: 'insert_after', newText: 'Extra' })
  await expect(store.applyMark(doc, m.id)).rejects.toMatchObject({ code: 'mark_unavailable' })
  expect(store.list(doc)).toEqual([revision])
  expect(store.listMarks(doc)[0].status).toBe('active')
})

it.each([
  ['## History\n\nKeep 30 days.', '## Refunds\n\nKeep 30 days.'],
  ['History:\nKeep 30 days.', 'Refunds:\nKeep 30 days.'],
  ['History: 30 days.', 'History: 60 days.\nRefund History: 30 days.'],
])('invalidates the mark when the field or section of %s is replaced', async (before, after) => {
  const store = new EditingStore(new MemorySource({ guide: before }))
  const [mark] = await store.markRanges(doc, [{ ...issue, anchorText: '30 days' }])
  await store.save(after)
  await expect(store.applyMark(doc, mark.id)).rejects.toMatchObject({ code: 'mark_unavailable' })
})
