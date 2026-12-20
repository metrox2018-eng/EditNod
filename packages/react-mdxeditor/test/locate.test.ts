import { describe, expect, it } from 'vitest'
import { canonicalTableRows, crossBlockExtent, locateAnchor, stripMdSyntax } from '../src/locate.js'

describe('stripMdSyntax', () => {
  it('strips inline and line-leading markup', () => {
    expect(stripMdSyntax('**Safety checks** first')).toBe('Safety checks first')
    expect(stripMdSyntax('## Chapter 1 Overview')).toBe('Chapter 1 Overview')
    expect(stripMdSyntax('See [the guide](http://x) section 3')).toBe('See the guide section 3')
    expect(stripMdSyntax('- `rebar` tying')).toBe('rebar tying')
  })
  // Image syntax is the locating scale of an image block, so it must survive the link rule.
  it('keeps image syntax intact instead of stripping it to !alt', () => {
    expect(stripMdSyntax('![Figure 4-1 Team structure](./assets/fig07.png)')).toBe('![Figure 4-1 Team structure](./assets/fig07.png)')
    expect(stripMdSyntax('**Note**: ![sketch](a.png) see above')).toBe('Note: ![sketch](a.png) see above')
  })
  it('protects code span content from underscore and list stripping', () => {
    expect(stripMdSyntax('`my_variable_name`')).toBe('my_variable_name')
    // The code span sits at the true line start, where the ^-anchored list rule would otherwise strip it.
    expect(stripMdSyntax('`- keep me` means')).toBe('- keep me means')
  })
})

describe('locateAnchor', () => {
  const blocks = ['Chapter 1 Overview', 'The site is in Springfield; duration 30 days.', 'Safety focus: work at height.', 'The site is in Springfield; duration 30 days.']
  it('matches the raw anchor inside one block', () => {
    expect(locateAnchor(blocks, 'duration 30 days', 0, 100)).toEqual({ blockIndex: 1, start: 28, end: 44 })
  })
  it('matches after stripping markdown markup from the anchor', () => {
    expect(locateAnchor(blocks, '**Safety focus**:', 0, 100)).toMatchObject({ blockIndex: 2, start: 0 })
  })
  it('several hits pick the block nearest the offset ratio: a late offset picks block 4', () => {
    expect(locateAnchor(blocks, 'duration 30 days', 90, 100)).toMatchObject({ blockIndex: 3 })
  })
  it('an anchor with a blank line is crossBlock at its first block', () => {
    expect(locateAnchor(blocks, 'The site is in Springfield; duration 30 days.\n\nSafety focus: work at height.', 0, 100)).toEqual({ crossBlock: true, blockIndex: 1 })
  })
  it('returns null when nothing matches', () => {
    expect(locateAnchor(blocks, 'Text that is not there XYZ', 0, 100)).toBeNull()
  })
  it('crossBlock with several head hits picks by the offset ratio', () => {
    const blocks = ['General note: the site is in Springfield.', 'Middle paragraph.', 'General note: the site is in Springfield.', 'Last paragraph.']
    expect(locateAnchor(blocks, 'General note: the site is in Springfield.\n\nLast paragraph.', 95, 100)).toEqual({ crossBlock: true, blockIndex: 2 })
    expect(locateAnchor(blocks, 'General note: the site is in Springfield.\n\nMiddle paragraph.', 0, 100)).toEqual({ crossBlock: true, blockIndex: 0 })
  })

  // Models often anchor on "heading + the list right under it" with no blank line in between.
  // Splitting on blank lines yields one paragraph, and the joined text is in no single block.
  it('heading plus a list without blank lines is crossBlock at the heading block', () => {
    const doc = [
      'Riverside Community Library Renovation',
      'Project Handbook',
      'Chapter 1 Scope and References',
      '1.1 References',
      'Request for proposals and clarifications',
      'Floor plans and bill of quantities',
      'Applicable building codes and standards',
      'Company procedures and handbooks',
      '1.2 Project summary',
      'Name, location and size',
      'Scope of work (structure, interiors, services)',
    ]
    expect(
      locateAnchor(doc, '### 1.1 References\n- Request for proposals and clarifications\n- Floor plans and bill of quantities\n- Applicable building codes and standards\n- Company procedures and handbooks', 53, 300),
    ).toEqual({ crossBlock: true, blockIndex: 3 })
    expect(
      locateAnchor(doc, '### 1.2 Project summary\n- Name, location and size\n- Scope of work (structure, interiors, services)', 127, 300),
    ).toEqual({ crossBlock: true, blockIndex: 8 })
  })

  // The same root cause in another shape: an anchor spanning two sections with a blank line in between.
  // The locating head must be block-sized (the first line), not the first paragraph joined into one line.
  it('an anchor spanning two sections with a blank line is crossBlock at the first heading', () => {
    const doc = [
      'Safety target: zero serious incidents',
      'Site tidiness and environmental targets',
      '2.2 Team structure',
      'Organisation chart',
      'Key staff (project manager, technical lead, site supervisor, safety officer, quality officer)',
      'Responsibilities',
      '2.3 Work zones and overall sequence',
      'How the work zones are divided',
      'Overall workflow (structure → interiors → services → handover)',
      'Key milestones',
      '2.4 Site layout',
    ]
    const anchor = [
      '### 2.2 Team structure',
      '- Organisation chart',
      '- Key staff (project manager, technical lead, site supervisor, safety officer, quality officer)',
      '- Responsibilities',
      '',
      '### 2.3 Work zones and overall sequence',
      '- How the work zones are divided',
      '- Overall workflow (structure → interiors → services → handover)',
      '- Key milestones',
    ].join('\n')
    expect(locateAnchor(doc, anchor, 300, 3000)).toEqual({ crossBlock: true, blockIndex: 2 })
    // Both sections: 2.2 heading + 3 items + 2.3 heading + 3 items = 8 blocks.
    expect(crossBlockExtent(doc, anchor, 2)).toBe(8)
  })

  it('matches a soft-wrapped paragraph block by its first line (substring match)', () => {
    const doc = ['Introduction', 'The site sits next to the river path and access must stay open during works', 'Last paragraph.']
    const anchor = 'The site sits next to the river path\nand access must stay open\nduring works\n\nLast paragraph.'
    expect(locateAnchor(doc, anchor, 0, 100)).toEqual({ crossBlock: true, blockIndex: 1 })
  })

  // Insert-shaped anchors are typically "last row of a table + next section heading".
  // The table block is addressed by canonical rows, so the raw markdown row must be folded to match.
  it('insert-shaped anchor: last table row then the next heading lands on the table block', () => {
    const staffTable = canonicalTableRows([
      ['Role', 'Headcount', 'Person-months', 'Mode', 'Key skills'],
      ['Project lead', '1', '≥1', 'On site', 'Certified project manager, 5+ years running IT service projects'],
      ['Support desk staff', '3', '≥12', 'On site', '2+ years of operations, able to translate needs for engineers'],
      ['Total', '13', '≥49', '', ''],
    ])
    const doc = ['2.2.3 Staffing overview', 'At least 13 people and 49 person-months in total, as follows:', staffTable, '2.3 Schedule', '2.3.1 Three-phase plan']
    const anchor = '|    **Total**   | **13** | **≥49** |      |                                                            |\n\n## 2.3 Schedule'
    expect(locateAnchor(doc, anchor, 7841, 119828)).toEqual({ crossBlock: true, blockIndex: 2 })
    // The anchor carries one row of the table, which never equals the whole table: stop at 1 block.
    expect(crossBlockExtent(doc, anchor, 2)).toBe(1)
  })

  it('insert-shaped anchor, second shape: process table last row then the next heading', () => {
    const flowTable = canonicalTableRows([
      ['Process', 'Goal', 'Key activities', 'Outputs'],
      ['Service level management', 'Track targets and drive improvement', 'Live target tracking, weekly and monthly reports, service reviews, improvement plans', 'Service report, improvement plan'],
    ])
    const doc = ['2.1.5 Service levels', flowTable, '2.2 Service team', '2.2.1 Team chart']
    const anchor = '| Service level management | Track targets and drive improvement | Live target tracking, weekly and monthly reports, service reviews, improvement plans      | Service report, improvement plan  |\n\n## 2.2 Service team'
    expect(locateAnchor(doc, anchor, 3463, 119828)).toEqual({ crossBlock: true, blockIndex: 1 })
  })

  it('drops the alignment row of a table in the anchor and still lands on the table block', () => {
    const table = canonicalTableRows([['Field', 'Description'], ['Report date', 'YYYY-MM-DD, name of the person on duty']])
    const doc = ['Daily report template:', table, '2.5 Contingency plan']
    const anchor = '| Field | Description |\n|-----|---------|\n| Report date | YYYY-MM-DD, name of the person on duty |\n\n## 2.5 Contingency plan'
    expect(locateAnchor(doc, anchor, 0, 1000)).toEqual({ crossBlock: true, blockIndex: 1 })
  })

  // A fenced block is a code block node whose block text is the code without fences.
  it('an anchor that is one fenced block matches the code block (multi-line allowed)', () => {
    const code = '┌────────┐\n│ Portal │\n└────────┘'
    const doc = ['Tooling overview:', code, 'Why each tool was chosen:']
    expect(locateAnchor(doc, '```text\n' + code + '\n```', 20, 200)).toMatchObject({ blockIndex: 1 })
  })

  it('a paragraph followed by a fenced block is crossBlock at the paragraph and covers 2 blocks', () => {
    const code = 'graph TD\n    L1-->L2'
    const doc = ['Three escalation levels:', code, 'Last paragraph.']
    const anchor = 'Three escalation levels:\n\n```mermaid\n' + code + '\n```'
    expect(locateAnchor(doc, anchor, 0, 200)).toEqual({ crossBlock: true, blockIndex: 0 })
    // One block short would leave the old diagram in place next to the new one.
    expect(crossBlockExtent(doc, anchor, 0)).toBe(2)
  })

  it('an unclosed fence (truncated anchor) still locates with the code received', () => {
    const code = 'graph TD\n    A-->B'
    expect(locateAnchor(['Introduction', code, 'Last paragraph.'], '```mermaid\n' + code, 0, 100)).toMatchObject({ blockIndex: 1 })
  })

  // GFM alignment rows need only one hyphen; narrow columns are often written `:-:` or `--`.
  it.each([
    [':--:', '| :--: | ---------------- | -------------------------- |'],
    [':-:', '| :-: | ------ | ---------- |'],
    ['--', '| -- | ------ | ---------- |'],
  ])('narrow alignment row %s (fewer than 3 hyphens) is still an alignment row', (_label, sep) => {
    const table = canonicalTableRows([
      ['Level', 'Trigger', 'Response'],
      ['Yellow', 'Reaches 80% of limit', 'Analyse and fix within 2 hours'],
      ['Red', 'Reaches or exceeds limit', 'Call the project lead; first assessment in 30 minutes'],
    ])
    const doc = ['3.4 Alerts and response', table, '3.5 Contingency plan']
    const anchor = [
      '| Level | Trigger             | Response                       |',
      sep,
      '| Yellow | Reaches 80% of limit          | Analyse and fix within 2 hours                  |',
      '| Red | Reaches or exceeds limit          | Call the project lead; first assessment in 30 minutes |',
    ].join('\n')
    expect(locateAnchor(doc, anchor, 0, 1000)).toMatchObject({ blockIndex: 1 })
  })

  // An image paragraph has empty text content; it is addressed by its normalised `![alt](src)`.
  it('an anchor that is one image matches the image block', () => {
    const img = '![Figure 4-1 Team structure](./assets/fig07.png)'
    const doc = ['4.1 Team structure', img, 'Responsibilities are as follows:']
    expect(locateAnchor(doc, img, 20, 200)).toMatchObject({ blockIndex: 1 })
  })

  it('a paragraph followed by an image is crossBlock at the paragraph and covers 2 blocks', () => {
    const img = '![Figure 4-1 Team structure](./assets/fig07.png)'
    const doc = ['The structure is shown below:', img, 'Last paragraph.']
    const anchor = 'The structure is shown below:\n\n' + img
    expect(locateAnchor(doc, anchor, 0, 200)).toEqual({ crossBlock: true, blockIndex: 0 })
    expect(crossBlockExtent(doc, anchor, 0)).toBe(2)
  })

  it('a paragraph containing a pipe is plain text, not a table row', () => {
    const doc = ['Introduction', 'Encoding is UTF-8 | Latin-1, pick one.', 'Last paragraph.']
    expect(locateAnchor(doc, 'Encoding is UTF-8 | Latin-1, pick one.\n\nLast paragraph.', 0, 100)).toEqual({ crossBlock: true, blockIndex: 1 })
  })

  it('a single-line anchor keeps the exact single-block path', () => {
    expect(locateAnchor(blocks, 'Safety focus: work at height.', 0, 100)).toEqual({ blockIndex: 2, start: 0, end: 29 })
  })
})

// The extent is deliberately conservative: covering too much would hide text that is not being replaced.
describe('crossBlockExtent', () => {
  const doc = ['Chapter 11 Seasonal measures', '11.1 Rainy season', '11.2 Hot weather', '11.3 Winter (depending on the schedule)', 'Chapter 12 Coordination']

  it('three section headings cover 3 blocks', () => {
    const anchor = '### 11.1 Rainy season\n### 11.2 Hot weather\n### 11.3 Winter (depending on the schedule)'
    expect(crossBlockExtent(doc, anchor, 1)).toBe(3)
  })

  it('stops after the first line when the next one does not match', () => {
    const anchor = '### 11.1 Rainy season\n### A line that does not exist'
    expect(crossBlockExtent(doc, anchor, 1)).toBe(1)
  })

  it('a one-line anchor always covers 1 block', () => {
    expect(crossBlockExtent(doc, '### 11.1 Rainy season', 1)).toBe(1)
  })

  it('a soft-wrapped paragraph split over several anchor lines counts as 1 block', () => {
    const wrapped = ['Some chapter', 'The site sits next to the river path and the neighbouring yard must be surveyed before access is planned']
    const anchor = 'The site sits next to the river path\nand the neighbouring yard must be surveyed\nbefore access is planned'
    expect(crossBlockExtent(wrapped, anchor, 1)).toBe(1)
  })

  it('an empty block in between keeps the run going without consuming an anchor line', () => {
    const withGap = ['Head', '11.1 Rainy season', '  ', '11.2 Hot weather', 'Tail']
    const anchor = '### 11.1 Rainy season\n### 11.2 Hot weather'
    expect(crossBlockExtent(withGap, anchor, 1)).toBe(3)
  })

  it('does not run past the end of the document', () => {
    const anchor = '### Chapter 12 Coordination\n### One more line'
    expect(crossBlockExtent(doc, anchor, 4)).toBe(1)
  })
})
