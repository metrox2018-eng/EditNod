import { describe, expect, it } from 'vitest'
import {
  applyOp,
  editZone,
  effectiveEdit,
  padInsertBoundary,
  planFileBatch,
  sameEffectiveEdit,
  sameEffectiveEditAt,
  shiftAfterAccept,
  stripEchoedAnchor,
  type DiffLite,
} from '../src/plan.js'
import type { DiffOp } from '../src/types.js'

describe('applyOp', () => {
  const c = '甲乙丙丁'
  it('replace swaps the anchor', () => {
    expect(applyOp(c, 1, 2, 'X', 'replace')).toBe('甲X丁')
  })
  it('insert_after keeps the anchor', () => {
    expect(applyOp(c, 1, 2, 'X', 'insert_after')).toBe('甲乙丙X丁')
  })
  it('insert_before keeps the anchor', () => {
    expect(applyOp(c, 1, 2, 'X', 'insert_before')).toBe('甲X乙丙丁')
  })
  it('throws on an unknown op', () => {
    expect(() => applyOp(c, 1, 2, 'X', 'bogus' as unknown as DiffOp)).toThrow(/unknown diff op/)
  })

  const content = 'Follow ISO 9001:2015 always'
  const anchor = 'Follow ISO 9001:2015'
  it('replace keeps the tail', () => {
    expect(applyOp(content, 0, anchor.length, 'Rewritten sentence', 'replace')).toBe('Rewritten sentence always')
  })
  it('insert_after appends after the anchor and keeps the tail', () => {
    expect(applyOp(content, 0, anchor.length, ' (appended)', 'insert_after')).toBe('Follow ISO 9001:2015 (appended) always')
  })
  it('insert_before prefixes the anchor', () => {
    expect(applyOp(content, 0, anchor.length, '(prefix) ', 'insert_before')).toBe('(prefix) Follow ISO 9001:2015 always')
  })
})

describe('effectiveEdit strips common prefix and suffix', () => {
  it("'- man-day' → '- work-day' reduces to (2, man, work)", () => {
    expect(effectiveEdit('- man-day', '- work-day')).toEqual({ pos: 2, oldFrag: 'man', newFrag: 'work' })
  })
  it('the same change in different wrapping is equal', () => {
    expect(sameEffectiveEdit(effectiveEdit('- man-day', '- work-day'), effectiveEdit('man-day cost', 'work-day cost'))).toBe(true)
  })
  it('different changes are not equal', () => {
    expect(sameEffectiveEdit(effectiveEdit('- man-day', '- work-day'), effectiveEdit('- man-day', '- material'))).toBe(false)
  })
  it('nested anchors with different local positions still compare equal by content', () => {
    const outer = effectiveEdit('AAAAAA-man-BBBBBBBBBBB', 'AAAAAA-work-BBBBBBBBBBB')
    const inner = effectiveEdit('man', 'work')
    expect(outer).toEqual({ pos: 7, oldFrag: 'man', newFrag: 'work' })
    expect(inner).toEqual({ pos: 0, oldFrag: 'man', newFrag: 'work' })
    expect(sameEffectiveEdit(outer, inner)).toBe(true)
  })
})

describe('sameEffectiveEditAt compares absolute positions', () => {
  it('same content at different absolute positions is not the same edit', () => {
    const a = effectiveEdit('man', 'work')
    const b = effectiveEdit('man', 'work')
    expect(sameEffectiveEdit(a, b)).toBe(true)
    expect(sameEffectiveEditAt(a, 5, b, 500)).toBe(false)
  })
  it('same content at the same absolute position is the same edit', () => {
    const outer = effectiveEdit('AAAAAA-man-BBBBBBBBBBB', 'AAAAAA-work-BBBBBBBBBBB')
    const inner = effectiveEdit('man', 'work')
    expect(sameEffectiveEditAt(outer, 100, inner, 107)).toBe(true)
    expect(sameEffectiveEditAt(outer, 100, inner, 500)).toBe(false)
  })
  it('different content at the same position is not the same edit', () => {
    expect(sameEffectiveEditAt(effectiveEdit('- man-day', '- work-day'), 10, effectiveEdit('- man-day', '- material'), 10)).toBe(false)
  })
})

describe('shiftAfterAccept', () => {
  const mk = (id: string, off: number, len: number): DiffLite => ({
    id, charOffset: off, anchorLength: len, anchorText: '', newText: '', op: 'replace', createdAt: '',
  })
  it('before the zone stays, after the zone shifts, overlapping drifts', () => {
    const r = shiftAfterAccept([mk('a', 0, 2), mk('b', 20, 3), mk('c', 10, 4)], 10, 14, 5)
    expect(r.shifted.find((s) => s.id === 'b')?.charOffset).toBe(25)
    expect(r.shifted.find((s) => s.id === 'a')).toBeUndefined()
    expect(r.drifted).toContain('c')
  })
  it('replace [0,4) with delta -1 shifts [10,13) to 9', () => {
    const r = shiftAfterAccept([mk('d2', 10, 3)], 0, 4, -1)
    expect(r.shifted).toEqual([{ id: 'd2', charOffset: 9 }])
    expect(r.drifted).toEqual([])
  })
  it('zone [0,8) overlapping [5,12) drifts', () => {
    const r = shiftAfterAccept([mk('d2', 5, 7)], 0, 8, -7)
    expect(r.shifted).toEqual([])
    expect(r.drifted).toEqual(['d2'])
  })
})

describe('editZone', () => {
  it('replace: delta = newLen - anchorLength', () => {
    expect(editZone('replace', 10, 4, 2)).toEqual({ start: 10, end: 14, delta: -2 })
  })
  it('insert_after: point zone after the anchor', () => {
    expect(editZone('insert_after', 10, 4, 3)).toEqual({ start: 14, end: 14, delta: 3 })
  })
  it('insert_before: point zone before the anchor', () => {
    expect(editZone('insert_before', 10, 4, 3)).toEqual({ start: 10, end: 10, delta: 3 })
  })
})

describe('planFileBatch', () => {
  const member = (content: string) => (id: string, off: number, len: number, nt: string, createdAt = '2026'): DiffLite => ({
    id, charOffset: off, anchorLength: len, anchorText: content.slice(off, off + len), newText: nt, op: 'replace', createdAt,
  })

  it('applies two non-overlapping edits in one pass', () => {
    const m = member('甲乙丙丁戊')
    const r = planFileBatch('甲乙丙丁戊', [m('a', 0, 1, 'A'), m('b', 4, 1, 'E')])
    expect(r.newContent).toBe('A乙丙丁E')
    expect(r.ok.sort()).toEqual(['a', 'b'])
  })
  it('drifts a member whose anchor no longer matches', () => {
    const bad: DiffLite = { id: 'x', charOffset: 0, anchorLength: 2, anchorText: 'no', newText: 'Y', op: 'replace', createdAt: '' }
    expect(planFileBatch('甲乙丙', [bad]).drifted).toContain('x')
  })
  it('returns the original zones of accepted edits', () => {
    const m = member('甲乙丙丁戊')
    const r = planFileBatch('甲乙丙丁戊', [m('a', 0, 1, 'A'), m('b', 4, 1, 'E')])
    expect(r.zones).toEqual([{ start: 0, end: 1 }, { start: 4, end: 5 }])
  })
  it('rebuilds three non-overlapping replaces', () => {
    const m = member('AAA.BBB.CCC')
    const r = planFileBatch('AAA.BBB.CCC', [m('d1', 0, 3, 'a'), m('d2', 4, 3, 'bb'), m('d3', 8, 3, 'ccc')])
    expect(r.newContent).toBe('a.bb.ccc')
    expect(r.ok.sort()).toEqual(['d1', 'd2', 'd3'])
    expect(r.drifted).toEqual([])
  })
  it('within a batch, the earlier overlapping edit in document order wins', () => {
    const m = member('0123456789')
    const r = planFileBatch('0123456789', [m('d1', 2, 4, 'XX', '2026-01-01T00:00:00'), m('d2', 4, 4, 'YY', '2026-01-01T00:00:01')])
    expect(r.ok).toEqual(['d1'])
    expect(r.drifted).toEqual(['d2'])
    expect(r.newContent).toBe('01XX6789')
  })
  it('equal offsets: earlier createdAt wins regardless of array order', () => {
    const later: DiffLite = { id: 'd1', charOffset: 3, anchorLength: 4, anchorText: '3456', newText: 'A', op: 'replace', createdAt: '2026-01-02' }
    const earlier: DiffLite = { id: 'd2', charOffset: 3, anchorLength: 2, anchorText: '34', newText: 'B', op: 'replace', createdAt: '2026-01-01' }
    const r = planFileBatch('0123456789', [later, earlier])
    expect(r.ok).toEqual(['d2'])
    expect(r.drifted).toEqual(['d1'])
    expect(r.newContent).toBe('012B56789')
  })
  it('equal offsets and createdAt: lower id wins', () => {
    const b: DiffLite = { id: 'b', charOffset: 3, anchorLength: 4, anchorText: '3456', newText: 'A', op: 'replace', createdAt: 'same' }
    const a: DiffLite = { id: 'a', charOffset: 3, anchorLength: 2, anchorText: '34', newText: 'B', op: 'replace', createdAt: 'same' }
    const r = planFileBatch('0123456789', [b, a])
    expect(r.ok).toEqual(['a'])
    expect(r.drifted).toEqual(['b'])
  })
  it('at the same emit position an insert goes before a replace', () => {
    const ins: DiffLite = { id: 'ins', charOffset: 0, anchorLength: 2, anchorText: 'AB', newText: '①', op: 'insert_after', createdAt: '1' }
    const rep: DiffLite = { id: 'rep', charOffset: 2, anchorLength: 1, anchorText: 'C', newText: '②', op: 'replace', createdAt: '2' }
    const r = planFileBatch('ABCDE', [ins, rep])
    expect(r.ok.sort()).toEqual(['ins', 'rep'])
    expect(r.newContent).toBe('AB①②DE')
  })
})

describe('stripEchoedAnchor (inserts should not repeat the anchor)', () => {
  it('insert_after: newText starting with the anchor loses that copy', () => {
    const anchor = '- **Dedicated team**: a team with on-call experience'
    const nt = `${anchor}\n\n## 1.5 Competitive landscape\n\nThis section compares…`
    expect(stripEchoedAnchor(anchor, nt, 'insert_after')).toBe('## 1.5 Competitive landscape\n\nThis section compares…')
  })
  it('insert_before: newText ending with the anchor loses the trailing copy', () => {
    const anchor = 'The platform shows a clear daily traffic pattern:'
    const nt = `> Estimates below are based on common practice.\n\n${anchor}`
    expect(stripEchoedAnchor(anchor, nt, 'insert_before')).toBe('> Estimates below are based on common practice.')
  })
  it('tolerates different trailing whitespace', () => {
    const anchor = '|    **Total**   | **13 people** |   '
    const nt = '|    **Total**   | **13 people** |\n\n### 2.2.4 Vendor coordination'
    expect(stripEchoedAnchor(anchor, nt, 'insert_after')).toBe('### 2.2.4 Vendor coordination')
  })
  it('never touches replace', () => {
    expect(stripEchoedAnchor('Timeline 300 days', 'Timeline 280 days', 'replace')).toBe('Timeline 280 days')
  })
  it('returns newText unchanged when only whitespace would remain', () => {
    expect(stripEchoedAnchor('abc', 'abc   \n\n', 'insert_after')).toBe('abc   \n\n')
  })
  it('leaves an insert without an echoed anchor alone', () => {
    expect(stripEchoedAnchor('abc', '### New section', 'insert_after')).toBe('### New section')
  })
})

describe('padInsertBoundary (inserts never fuse with neighbouring lines)', () => {
  const row = '| Ticket resolution time | Monthly |'
  const table = `| Item | Value |\n|---|---|\n${row}`
  const doc = `${table}\n\n## Next section\n\nBody.`

  it('a new section after the last table row gets a blank line', () => {
    const off = doc.indexOf(row)
    const out = padInsertBoundary(doc, 'insert_after', off, row.length, '### New section\n\nBody two.')
    expect(out).toBe('\n\n### New section\n\nBody two.')
    expect(applyOp(doc, off, row.length, out, 'insert_after')).toContain(`${row}\n\n### New section`)
  })
  it('existing newlines are not doubled', () => {
    const off = doc.indexOf(row)
    expect(padInsertBoundary(doc, 'insert_after', off, row.length, '\n\n### New section\n')).toBe('\n\n### New section\n')
  })
  it('between two table rows only one newline is added', () => {
    const anchorLen = '| Item | Value |'.length
    const out = padInsertBoundary(doc, 'insert_after', 0, anchorLen, '| New row | New value |')
    expect(out).toBe('\n| New row | New value |')
    expect(applyOp(doc, 0, anchorLen, out, 'insert_after')).toContain('| Item | Value |\n| New row | New value |\n|---|---|')
  })
  it('insert_before pads each side independently', () => {
    const off = doc.indexOf('## Next section')
    expect(padInsertBoundary(doc, 'insert_before', off, '## Next section'.length, '### Inserted before')).toBe('### Inserted before\n\n')
  })
  it('no padding on the side that has no neighbour', () => {
    expect(padInsertBoundary('a', 'insert_before', 0, 1, 'new')).toBe('new\n\n')
    expect(padInsertBoundary('a', 'insert_after', 0, 1, 'new')).toBe('\n\nnew')
  })
  it('never touches replace', () => {
    expect(padInsertBoundary(doc, 'replace', 0, 5, 'new')).toBe('new')
  })
})

it('drops repeated insertions in a raw batch without losing a different insertion at the same point', () => {
  const left: DiffLite = { id: 'left', charOffset: 0, anchorLength: 1, anchorText: 'A', op: 'insert_after', newText: 'X', createdAt: '1' }
  const right: DiffLite = { ...left, id: 'right', charOffset: 1, anchorText: 'B', op: 'insert_before' }
  const other: DiffLite = { ...right, id: 'other', newText: 'Y', createdAt: '2' }
  expect(planFileBatch('AB', [other, right, left])).toMatchObject({
    newContent: 'AXYB', ok: ['left', 'other'], drifted: ['right'],
    zones: [{ start: 1, end: 1 }, { start: 1, end: 1 }],
  })
})

it('deduplicates an adjacent replacement that makes the same insertion', () => {
  const ins: DiffLite = { id: 'ins', charOffset: 0, anchorLength: 1, anchorText: 'A', op: 'insert_after', newText: 'X', createdAt: '1' }
  const rep: DiffLite = { ...ins, id: 'rep', charOffset: 1, anchorText: 'B', op: 'replace', newText: 'XB' }
  expect(planFileBatch('AB', [rep, ins])).toMatchObject({ newContent: 'AXB', ok: ['ins'], drifted: ['rep'] })
})
