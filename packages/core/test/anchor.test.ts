import { describe, expect, it } from 'vitest'
import { countOccurrences, fuzzyFindAnchor, isUniqueAt, locateAnchor } from '../src/anchor.js'
import { similarityRatio } from '../src/sequence-matcher.js'

describe('countOccurrences (non-overlapping)', () => {
  it("counts 'aa' in 'aaa' once", () => {
    expect(countOccurrences('aaa', 'aa')).toBe(1)
  })
  it('unique / repeated / absent', () => {
    expect(countOccurrences('Chapter 1\nChapter 2', 'Chapter 1')).toBe(1)
    expect(countOccurrences('Note. Note.', 'Note.')).toBe(2)
    expect(countOccurrences('abc', 'x')).toBe(0)
  })
})

describe('isUniqueAt (overlapping positions)', () => {
  it("'aa' in 'aaa' has two positions", () => {
    expect(isUniqueAt('aaa', 'aa')).toBeNull()
  })
  it('returns the single position', () => {
    expect(isUniqueAt('xaay', 'aa')).toBe(1)
  })
  it('repeated non-overlapping occurrences are not unique', () => {
    expect(isUniqueAt('abab', 'ab')).toBeNull()
  })
  it('absent text is not unique', () => {
    expect(isUniqueAt('abc', 'x')).toBeNull()
  })
})

describe('similarityRatio values used by the anchor thresholds', () => {
  it('identical strings have ratio 1', () => {
    expect(similarityRatio('abc', 'abc')).toBe(1)
  })
  it('a missing space', () => {
    expect(similarityRatio('Follow theISO 9001:2015 standard strictly', 'Follow the ISO 9001:2015 standard strictl')).toBe(0.975609756097561)
  })
})

describe('locateAnchor kinds', () => {
  const doc = '# Release plan\n\nThe project timeline is 300 calendar days, starting from kickoff.\n'
  it('unique → offset', () => {
    const r = locateAnchor(doc, '300 calendar days')
    expect(r.kind).toBe('unique')
    expect(doc.slice(r.offset!, r.offset! + '300 calendar days'.length)).toBe('300 calendar days')
  })
  it('repeated → ambiguous with count, no offset', () => {
    const r = locateAnchor('Note. Note.', 'Note.')
    expect(r.kind).toBe('ambiguous')
    expect(r.count).toBe(2)
    expect(r.offset).toBeUndefined()
  })
  it('overlapping occurrences → ambiguous', () => {
    const r = locateAnchor('aaa', 'aa')
    expect(r.kind).toBe('ambiguous')
    expect(r.count).toBe(2)
  })
  it('absent but close → fuzzy, text is the window from the document', () => {
    const r = locateAnchor('The timeline is 280 days, starting from the kickoff meeting.', 'The timeline is 300 days, starting from the kickoff meeting.')
    expect(r.kind).toBe('fuzzy')
    expect(r.offset).toBe(0)
    expect(r.text).toContain('280')
  })
  it('absent and unrelated → not_found', () => {
    expect(locateAnchor('Completely unrelated content', 'The timeline is 300 days').kind).toBe('not_found')
  })
  it('multi-line anchors treat newlines as ordinary characters', () => {
    const r = locateAnchor('First.\nSecond.\nThird.', 'First.\nSecond.')
    expect(r.kind).toBe('unique')
    expect(r.offset).toBe(0)
  })
  it('a missing space falls back to the fuzzy window', () => {
    const r = locateAnchor('Follow the ISO 9001:2015 standard strictly', 'Follow theISO 9001:2015 standard strictly')
    expect(r.kind).toBe('fuzzy')
    expect(r.offset).toBe(0)
    expect(r.text).toBe('Follow the ISO 9001:2015 standard strictly')
  })
  it('CJK text is located by UTF-16 offset', () => {
    const r = locateAnchor('第一段。\n第二段。\n第三段。', '第二段。')
    expect(r).toEqual({ kind: 'unique', offset: 5, text: '第二段。' })
  })
})

describe('0.92 threshold boundary', () => {
  it('ratio 0.90625 (just below) → no fuzzy hit', () => {
    const content = 'Grade C35, curing 28 days total.'
    const anchor = 'Grade C30, curing 14 days total.'
    expect(similarityRatio(anchor, content)).toBe(0.90625)
    expect(fuzzyFindAnchor(content, anchor)).toBeNull()
    expect(locateAnchor(content, anchor).kind).toBe('not_found')
  })
  it('ratio ~0.73 (clearly below) → no fuzzy hit', () => {
    const content = 'Grade C35, cure 28 days.'
    const anchor = 'Grade C30, cure 14 hours.'
    expect(similarityRatio(anchor, content)).toBe(0.7346938775510204)
    expect(fuzzyFindAnchor(content, anchor)).toBeNull()
  })
  it('a fuzzy hit at a non-zero offset is aligned to the matching text', () => {
    const content = 'Each team passed the review with all checks green.'
    const anchor = 'passed the reviews with all checks'
    const hit = fuzzyFindAnchor(content, anchor)
    expect(hit).toEqual({ text: 'passed the review with all checks', offset: 10, ratio: similarityRatio(anchor, 'passed the review with all checks') })
    expect(locateAnchor(content, anchor)).toEqual({ kind: 'fuzzy', offset: 10, text: 'passed the review with all checks' })
  })
  // The coarse scan steps a quarter of the anchor, so its best window can sit a few characters off the
  // real text; accepting such a window would delete neighbouring text and leave a fragment behind.
  it('aligns a typo anchor to the whole sentence, not a window shifted into the previous paragraph', () => {
    const sentence = 'The committee reviews each request within five working days and sends a written answer to the applicant.'
    const content = `Hi\n\n${sentence}\n\nNext paragraph here.`
    const anchor = sentence.replace('working', 'workng')
    expect(locateAnchor(content, anchor)).toEqual({ kind: 'fuzzy', offset: 4, text: sentence })
  })
  it('drops an extra leading character the model added', () => {
    // 19 characters before the sentence put a coarse window one character early, on the newline.
    const sentence = 'Backups run every night and are kept for thirty days on a separate disk.'
    const content = `Intro line is here\n${sentence}\nOutro line.`
    expect(locateAnchor(content, `>${sentence}`)).toEqual({ kind: 'fuzzy', offset: 19, text: sentence })
  })
  it('keeps a substituted last character inside the span', () => {
    const content = 'Intro line\nThe quick brown fox jumps over the lazy dog.\n\nOutro.'
    expect(locateAnchor(content, 'The quick brown fox jumps over the lazy dog!')).toMatchObject({ kind: 'fuzzy', text: 'The quick brown fox jumps over the lazy dog.' })
  })
  it('an anchor longer than the document is not_found without scoring', () => {
    expect(locateAnchor('short', 'shorter!')).toEqual({ kind: 'not_found' })
  })
})
