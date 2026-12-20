import { describe, expect, it, vi } from 'vitest'
import { EditNodError, type EditNodErrorCode, RevisionStore } from '../src/index.js'
import { MemorySource } from './memory-source.js'

const DOC = '# Project plan\n\n## 1. Overview\n\nThe office is located in Springfield.\n\n## 2. Organisation\n\nThe team has five departments.\n'
const KEY = 'plan.md'

function setup(text = DOC) {
  const src = new MemorySource({ [KEY]: text })
  return { src, rs: new RevisionStore(src) }
}
const p = (anchorText: string, newText: string, op: 'replace' | 'insert_after' | 'insert_before' = 'replace') => ({ anchorText, newText, op, reason: '' })
const codeOf = (e: unknown) => (e instanceof EditNodError ? e.code : String(e))
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('RevisionStore.propose', () => {
  it('exposes proposal failures as EditNodError through the public entry point', async () => {
    const { rs } = setup('Echo Echo')
    const code: EditNodErrorCode = 'anchor_ambiguous'
    const proposal = rs.propose(KEY, p('Echo', 'Hello'))
    await expect(proposal).rejects.toMatchObject({ name: 'EditNodError', code })
    await expect(proposal).rejects.toBeInstanceOf(EditNodError)
  })
  it('records offset and length of a unique anchor, writes nothing, notifies', async () => {
    const { rs, src } = setup()
    const seen: string[] = []
    rs.subscribe((k) => seen.push(k))
    const { revision } = await rs.propose(KEY, p('five departments', 'six departments'))
    expect(revision.charOffset).toBe(DOC.indexOf('five departments'))
    expect(revision.anchorLength).toBe('five departments'.length)
    expect(revision.docKey).toBe(KEY)
    expect(revision.baseVersion).toBe('1')
    expect(src.writes).toBe(0)
    expect(seen).toEqual([KEY])
    expect(rs.list(KEY)).toHaveLength(1)
  })
  it('rejects ambiguous and missing anchors without storing anything', async () => {
    const { rs } = setup('Note.\n\nNote.\n')
    await expect(rs.propose(KEY, p('Note.', 'X'))).rejects.toMatchObject({ code: 'anchor_ambiguous', count: 2 })
    await expect(rs.propose(KEY, p('A sentence that is not there at all', 'X'))).rejects.toMatchObject({ code: 'anchor_not_found' })
    expect(rs.list(KEY)).toEqual([])
  })
  it('overlapping occurrences are ambiguous', async () => {
    const { rs } = setup('aaa')
    await expect(rs.propose(KEY, p('aa', 'b'))).rejects.toMatchObject({ code: 'anchor_ambiguous' })
  })
  it('a fuzzy anchor stores the window text from the document', async () => {
    const sentence = 'The quick brown fox jumps over the lazy dog.'
    const { rs } = setup(sentence)
    const { revision } = await rs.propose(KEY, p('The quick brown fox jumps over the lazy dog!', 'The quick brown cat jumps over the lazy dog.'))
    expect(revision.anchorText).toBe(sentence)
    expect(revision.charOffset).toBe(0)
  })
  it('fuzzy window that occurs twice is rejected as ambiguous', async () => {
    const sentence = 'The quick brown fox jumps over the lazy dog.'
    const { rs } = setup(`${sentence} ${sentence}`)
    await expect(rs.propose(KEY, p('The quick brown fox jumps over the lazy dog!', 'x'))).rejects.toMatchObject({ code: 'anchor_ambiguous' })
  })
  it('proposing the same range again supersedes the old proposal', async () => {
    const { rs } = setup()
    const first = await rs.propose(KEY, p('five departments', 'six departments'))
    const second = await rs.propose(KEY, p('five departments', 'seven departments'))
    expect(second.superseded).toEqual([first.revision.id])
    expect(rs.list(KEY).map((r) => r.newText)).toEqual(['seven departments'])
  })
  it('supersede replaces an equivalent edit with a different anchor wrapping', async () => {
    const { rs } = setup('The quick brown fox jumps over the lazy dog.')
    const first = await rs.propose(KEY, p('brown fox', 'brown cat'))
    const second = await rs.propose(KEY, p('quick brown fox', 'quick brown cat'))
    expect(second.superseded).toEqual([first.revision.id])
    expect(rs.list(KEY).map((r) => r.id)).toEqual([second.revision.id])
  })
  it('insert strips an echoed anchor and pads newlines', async () => {
    const { rs } = setup()
    const { revision } = await rs.propose(KEY, p('The office is located in Springfield.', 'The office is located in Springfield.\n\nThe timeline is 180 days.', 'insert_after'))
    expect(revision.newText).not.toContain('Springfield')
    expect(revision.newText).toBe('\n\nThe timeline is 180 days.')
  })
  it('propose defaults op to replace and reason to empty string', async () => {
    const { rs } = setup()
    const { revision } = await rs.propose(KEY, { anchorText: 'five departments', newText: 'six departments' })
    expect(revision.op).toBe('replace')
    expect(revision.reason).toBe('')
  })
  it('offsets stay consistent with astral characters before the anchor', async () => {
    const { rs, src } = setup('😀😀 alpha beta')
    const { revision } = await rs.propose(KEY, p('beta', 'gamma'))
    expect(revision.charOffset).toBe(11)
    await rs.accept(KEY, [revision.id])
    expect(src.content(KEY)).toBe('😀😀 alpha gamma')
  })
})

describe('RevisionStore.accept / reject', () => {
  it('accepting an empty selection does not touch the document or notify listeners', async () => {
    const { rs, src } = setup('Alpha')
    const { revision } = await rs.propose(KEY, p('Alpha', 'Beta'))
    const reads = src.reads
    const seen: string[] = []
    rs.subscribe((key) => seen.push(key))
    expect(await rs.accept(KEY, [])).toEqual({ accepted: [], drifted: [], version: null })
    expect.soft(src.reads).toBe(reads)
    expect(src.writes).toBe(0)
    expect(rs.list(KEY)).toEqual([revision])
    expect(seen).toEqual([])
  })
  it('accepting one writes, removes it and shifts the revisions after it', async () => {
    const { rs, src } = setup()
    const a = await rs.propose(KEY, p('located in Springfield.', 'located in Shelbyville, Oregon.'))
    const b = await rs.propose(KEY, p('five departments', 'six departments'))
    const out = await rs.accept(KEY, [a.revision.id])
    expect(out.accepted).toEqual([a.revision.id])
    const text = src.content(KEY)
    expect(text).toContain('located in Shelbyville, Oregon.')
    const left = rs.list(KEY)
    expect(left.map((r) => r.id)).toEqual([b.revision.id])
    expect(text.slice(left[0].charOffset, left[0].charOffset + left[0].anchorLength)).toBe('five departments')
    await rs.accept(KEY, [b.revision.id])
    expect(src.content(KEY)).toContain('six departments')
    expect(rs.list(KEY)).toEqual([])
  })
  it('accepting all writes once', async () => {
    const { rs, src } = setup()
    const a = await rs.propose(KEY, p('located in Springfield.', 'located in Shelbyville.'))
    const b = await rs.propose(KEY, p('five departments', 'six departments'))
    const out = await rs.accept(KEY, [a.revision.id, b.revision.id])
    expect(out.accepted.sort()).toEqual([a.revision.id, b.revision.id].sort())
    expect(src.writes).toBe(1)
    expect(src.content(KEY)).toContain('located in Shelbyville.')
    expect(src.content(KEY)).toContain('six departments')
  })
  it('external edits invalidate revisions', async () => {
    for (const edited of ['乙：10', '乙：10\n甲：10', '甲：10\n乙：20']) {
      const { rs, src } = setup('甲：10')
      const { revision } = await rs.propose(KEY, p('10', '15'))
      src.set(KEY, edited)
      const out = await rs.accept(KEY, [revision.id])
      expect(out).toEqual({ accepted: [], drifted: [revision.id], version: null })
      expect(src.content(KEY)).toBe(edited)
      expect(src.writes).toBe(0)
      expect(rs.list(KEY)).toEqual([])
    }
  })
  it('sequential accepts match a batch accept', async () => {
    const one = setup('A B')
    const a1 = await one.rs.propose(KEY, p('A', 'BB'))
    const b1 = await one.rs.propose(KEY, p('B', 'C'))
    expect(await one.rs.accept(KEY, [a1.revision.id])).toMatchObject({ accepted: [a1.revision.id], drifted: [] })
    expect(await one.rs.accept(KEY, [b1.revision.id])).toMatchObject({ accepted: [b1.revision.id], drifted: [] })
    expect(one.src.content(KEY)).toBe('BB C')

    const all = setup('A B')
    const a2 = await all.rs.propose(KEY, p('A', 'BB'))
    const b2 = await all.rs.propose(KEY, p('B', 'C'))
    await all.rs.accept(KEY, [a2.revision.id, b2.revision.id])
    expect(all.src.content(KEY)).toBe('BB C')
  })
  it('own writes refresh baseVersion of remaining revisions', async () => {
    const { rs } = setup()
    const a = await rs.propose(KEY, p('located in Springfield.', 'located in Shelbyville.'))
    await rs.propose(KEY, p('five departments', 'six departments'))
    const out = await rs.accept(KEY, [a.revision.id])
    expect(rs.list(KEY)[0].baseVersion).toBe(out.version)
  })
  it('own writes do not refresh a revision that was already stale', async () => {
    const { rs, src } = setup('甲：10')
    const stale = await rs.propose(KEY, p('10', '15'))
    src.set(KEY, '乙：10\n甲：10')
    const fresh = await rs.propose(KEY, p('甲：10', '丙：1', 'insert_after'))
    await rs.accept(KEY, [fresh.revision.id])
    expect(rs.list(KEY)).toMatchObject([{ id: stale.revision.id, baseVersion: '1' }])
    const before = src.content(KEY)
    const out = await rs.accept(KEY, [stale.revision.id])
    expect(out).toEqual({ accepted: [], drifted: [stale.revision.id], version: null })
    expect(src.content(KEY)).toBe(before)
  })
  it('accepting a fuzzy revision replaces exactly the matched sentence', async () => {
    const sentence = 'The committee reviews each request within five working days and sends a written answer to the applicant.'
    const { rs, src } = setup(`Hi\n\n${sentence}\n\nNext paragraph here.`)
    const { revision } = await rs.propose(KEY, p(sentence.replace('working', 'workng'), 'Requests are answered within three working days.'))
    await rs.accept(KEY, [revision.id])
    expect(src.content(KEY)).toBe('Hi\n\nRequests are answered within three working days.\n\nNext paragraph here.')
  })
  it('batch accept writes once with partial drift', async () => {
    const { rs, src } = setup()
    const a = await rs.propose(KEY, p('located in Springfield.', 'located in Shelbyville.'))
    src.set(KEY, DOC + '\nAppendix.\n')
    const b = await rs.propose(KEY, p('five departments', 'six departments'))
    const out = await rs.accept(KEY, [a.revision.id, b.revision.id])
    expect(out.accepted).toEqual([b.revision.id])
    expect(out.drifted).toEqual([a.revision.id])
    expect(src.writes).toBe(1)
    expect(src.content(KEY)).toContain('located in Springfield.')
    expect(rs.list(KEY)).toEqual([])
  })
  it('accepted edit removes overlapping outside revisions and reports them as drifted', async () => {
    const { rs } = setup()
    const x = await rs.propose(KEY, p('five departments', 'six departments'))
    const y = await rs.propose(KEY, p('team has five', 'team has 5'))
    const out = await rs.accept(KEY, [x.revision.id])
    expect(out.accepted).toEqual([x.revision.id])
    expect(out.drifted).toEqual([y.revision.id])
    expect(rs.list(KEY)).toEqual([])
  })
  it('write conflict keeps revisions pending', async () => {
    const { rs, src } = setup()
    const a = await rs.propose(KEY, p('five departments', 'six departments'))
    let notified = 0
    rs.subscribe(() => notified++)
    src.conflictOnWrite = true
    const err = await rs.accept(KEY, [a.revision.id]).catch((e: unknown) => e)
    expect(codeOf(err)).toBe('version_conflict')
    expect(rs.list(KEY).map((r) => r.id)).toEqual([a.revision.id])
    expect(notified).toBe(0)
  })
  it('reject removes the revision only; unknown ids are revision_missing', async () => {
    const { rs, src } = setup()
    const a = await rs.propose(KEY, p('five departments', 'six departments'))
    await rs.reject(KEY, [a.revision.id])
    expect(rs.list(KEY)).toEqual([])
    expect(src.content(KEY)).toBe(DOC)
    await expect(rs.reject(KEY, ['nope'])).rejects.toMatchObject({ code: 'revision_missing' })
    await expect(rs.accept(KEY, ['nope'])).rejects.toMatchObject({ code: 'revision_missing' })
  })
  it('reject with an unknown id changes nothing and does not read the document', async () => {
    const { rs, src } = setup()
    const a = await rs.propose(KEY, p('five departments', 'six departments'))
    const reads = src.reads
    await expect(rs.reject(KEY, [a.revision.id, 'nope'])).rejects.toMatchObject({ code: 'revision_missing' })
    expect(rs.list(KEY).map((r) => r.id)).toEqual([a.revision.id])
    expect(src.reads).toBe(reads)
  })
  it('drop clears the revisions of a document and notifies', async () => {
    const { rs } = setup()
    await rs.propose(KEY, p('five departments', 'six departments'))
    let notified = 0
    rs.subscribe(() => notified++)
    await rs.drop(KEY)
    expect(rs.list(KEY)).toEqual([])
    expect(notified).toBe(1)
  })
})

describe('RevisionStore ordering, isolation and notifications', () => {
  it('operations on one docKey run in order and a failure does not block the next', async () => {
    const { rs } = setup()
    const failed = rs.propose(KEY, p('not in the document at all', 'x'))
    const ok = rs.propose(KEY, p('five departments', 'six departments'))
    await expect(failed).rejects.toMatchObject({ code: 'anchor_not_found' })
    await expect(ok).resolves.toMatchObject({ superseded: [] })
    expect(rs.list(KEY)).toHaveLength(1)
  })
  it('drop is serialized with propose', async () => {
    const { rs, src } = setup()
    const release = src.holdReads()
    const proposing = rs.propose(KEY, p('five departments', 'six departments'))
    const dropping = rs.drop(KEY)
    release()
    await Promise.all([proposing, dropping])
    expect(rs.list(KEY)).toEqual([])
  })
  it('lock entries are released after operations settle', async () => {
    const docs: Record<string, string> = {}
    for (let i = 0; i < 100; i++) docs[`d${i}`] = 'five departments'
    const src = new MemorySource(docs)
    const rs = new RevisionStore(src)
    await Promise.all(Object.keys(docs).map((k) => rs.propose(k, p('five departments', 'six departments'))))
    await flush()
    expect((rs as unknown as { locks: Map<string, unknown> }).locks.size).toBe(0)
  })
  it('docKeys are isolated', async () => {
    const src = new MemorySource({ a: DOC, b: DOC })
    const rs = new RevisionStore(src)
    const ra = await rs.propose('a', p('five departments', 'six departments'))
    const rb = await rs.propose('b', p('five departments', 'six departments'))
    expect(rb.superseded).toEqual([])
    expect(rs.list('a').map((r) => r.id)).toEqual([ra.revision.id])
    expect(rs.list('b').map((r) => r.id)).toEqual([rb.revision.id])
  })
  it('listener is notified per docKey and unsubscribe stops it', async () => {
    const src = new MemorySource({ a: DOC, b: DOC })
    const rs = new RevisionStore(src)
    const seen: string[] = []
    const off = rs.subscribe((k) => seen.push(k))
    await rs.propose('a', p('five departments', 'six departments'))
    await rs.propose('b', p('five departments', 'six departments'))
    off()
    await rs.propose('a', p('Springfield', 'Shelbyville'))
    expect(seen).toEqual(['a', 'b'])
  })
})

describe('reviewed text', () => {
  it.each(['list', 'propose', 'applyMark'])('keeps the stored revision independent of %s results', async api => {
    const { rs, src } = setup('Sync every 5 minutes.')
    const revision = api === 'applyMark'
      ? await rs.applyMark(KEY, (await rs.markRanges(KEY, [{
          category: 'Sync', description: 'New interval', anchorText: '5 minutes', suggestion: '1 minute',
        }]))[0].id)
      : (await rs.propose(KEY, p('5 minutes', '1 minute'))).revision
    const exposed = api === 'list' ? rs.list(KEY)[0] : revision
    exposed.newText = '90 minutes'
    await rs.accept(KEY, [revision.id])
    expect(src.content(KEY)).toBe('Sync every 1 minute.')
  })
})

describe('equivalent insertions', () => {
  it.each([
    ['insert_after', 'Support', '## Support\n\nContact us.'],
    ['insert_before', '##', 'Contact us.\n\n## Support'],
  ] as const)('supersedes the same %s with a shorter anchor', async (op, shorter, expected) => {
    const { rs, src } = setup('## Support')
    const first = await rs.propose(KEY, p('## Support', 'Contact us.', op))
    const second = await rs.propose(KEY, p(shorter, 'Contact us.', op))
    const outcome = await rs.accept(KEY, rs.list(KEY).map(r => r.id))
    expect(src.content(KEY)).toBe(expected)
    expect(second.superseded).toEqual([first.revision.id])
    expect(outcome.accepted).toEqual([second.revision.id])
  })

  it('recognizes the same insertion on opposite sides of adjacent anchors', async () => {
    const { rs, src } = setup('AB')
    const first = await rs.propose(KEY, p('A', 'Extra', 'insert_after'))
    const second = await rs.propose(KEY, p('B', '\n\nExtra\n\n', 'insert_before'))
    expect(second.superseded).toEqual([first.revision.id])
    await rs.accept(KEY, [second.revision.id])
    expect(src.content(KEY)).toBe('A\n\nExtra\n\nB')
  })

  it('recognizes a replacement that expresses the same insertion', async () => {
    const { rs } = setup('## Support')
    const first = await rs.propose(KEY, p('Support', 'Contact us.', 'insert_after'))
    const second = await rs.propose(KEY, p('## Support', '## Support\n\nContact us.'))
    expect(second.superseded).toEqual([first.revision.id])
  })

  it('keeps distinct insertions at one point in document order', async () => {
    const { rs, src } = setup('## Support')
    const a = await rs.propose(KEY, p('## Support', 'First', 'insert_after'))
    const b = await rs.propose(KEY, p('Support', 'Second', 'insert_after'))
    await rs.accept(KEY, [b.revision.id, a.revision.id])
    expect(src.content(KEY)).toBe('## Support\n\nFirst\n\nSecond')
  })
})

describe('subscriber failures', () => {
  it('reports failure separately and notifies the next listener after a committed write', async () => {
    const src = new MemorySource({ [KEY]: 'draft' })
    const errors: unknown[] = []
    const rs = new RevisionStore(src, { onListenerError: (error, key) => errors.push([error, key]) })
    const { revision } = await rs.propose(KEY, p('draft', 'final'))
    const failure = new Error('render failed')
    const seen: string[] = []
    rs.subscribe(() => { throw failure })
    rs.subscribe(key => seen.push(src.content(key)))
    const result = await rs.accept(KEY, [revision.id])
    expect(result.accepted).toEqual([revision.id])
    expect(rs.list(KEY)).toEqual([])
    expect(src.writes).toBe(1)
    expect(seen).toEqual(['final'])
    expect(errors).toEqual([[failure, KEY]])
  })

  it('handles rejected listeners without delaying a mark or swallowing the rejection', async () => {
    const src = new MemorySource({ [KEY]: 'draft' })
    const errors: unknown[] = []
    const rs = new RevisionStore(src, { onListenerError: error => errors.push(error) })
    const failure = new Error('async render failed')
    rs.subscribe(async () => { throw failure })
    const seen: number[] = []
    rs.subscribe(key => seen.push(rs.listMarks(key).length))
    await rs.markRanges(KEY, [{ anchorText: 'draft', category: 'Title', description: 'Review' }])
    await flush()
    expect(errors).toEqual([failure])
    expect(seen).toEqual([1])
  })
})

it('does not let an error reporter change a successful decision', async () => {
  const src = new MemorySource({ [KEY]: 'draft' })
  const reporterFailure = new Error('reporting failed')
  const rs = new RevisionStore(src, { onListenerError: () => { throw reporterFailure } })
  const { revision } = await rs.propose(KEY, p('draft', 'final'))
  rs.subscribe(() => { throw new Error('listener failed') })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await rs.reject(KEY, [revision.id])
    expect(rs.list(KEY)).toEqual([])
    expect(log).toHaveBeenCalledWith(expect.any(String), reporterFailure)
  } finally {
    log.mockRestore()
  }
})

it('keeps different text inserted around the same anchor', async () => {
  const src = new MemorySource({ [KEY]: 'Support' })
  let id = 0
  const rs = new RevisionStore(src, { generateId: () => String(++id), now: () => new Date(0) })
  await rs.propose(KEY, p('Support', 'Intro', 'insert_before'))
  await rs.propose(KEY, p('Support', 'First', 'insert_after'))
  await rs.propose(KEY, p('Support', 'Second', 'insert_after'))
  expect(rs.list(KEY)).toHaveLength(3)
  await rs.accept(KEY, rs.list(KEY).map(r => r.id))
  expect(src.content(KEY)).toBe('Intro\n\nSupport\n\nFirst\n\nSecond')
})
