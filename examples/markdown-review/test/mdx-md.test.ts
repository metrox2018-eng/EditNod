import { describe, expect, it } from 'vitest'
import { htmlTags } from '@mdxeditor/editor'
import {
  MDX_RENDERABLE_TAGS,
  escapeBareLt,
  escapeNonMathDollar,
  escapeUnbalancedHtml,
  exportLike,
  fenceToMath,
  fromEditorMarkdown,
  mathToFence,
  normalizeForMdx,
  recoverCommentClose,
  toEditorMarkdown,
  unescapeBareLt,
  unescapeNonMathDollar,
  unescapeSingleTilde,
  unescapeUnbalancedHtml,
} from '../src/mdx-md.js'

describe('math block pipeline', () => {
  it('$$ blocks round-trip through ```math fences', () => {
    const md = 'Before\n\n$$\na^2+b^2=c^2\n$$\n\nAfter'
    const f = mathToFence(md)
    expect(f).toContain('```math\na^2+b^2=c^2\n```')
    expect(fenceToMath(f)).toBe(md)
  })
  it('leaves $$ inside code fences alone', () => {
    const md = '```python\nprint("$$")\n$$\n```\n\nText'
    expect(mathToFence(md)).toBe(md)
    expect(fenceToMath(mathToFence(md))).toBe(md)
  })
  it('leaves inline $…$ alone', () => {
    expect(mathToFence('holds when $a>0$')).toBe('holds when $a>0$')
  })
  it('converts several math blocks', () => {
    const md = '$$\nx\n$$\n\nmiddle\n\n$$\ny\n$$'
    const f = mathToFence(md)
    expect(f.match(/```math/g)?.length).toBe(2)
    expect(fenceToMath(f)).toBe(md)
  })
  it('normalizeForMdx and the math pipeline compose', () => {
    const out = mathToFence(normalizeForMdx('| a<br>b |\n| --- |\n\n$$\nz\n$$'))
    expect(out).toContain('<br />')
    expect(out).toContain('```math')
  })
})

describe('literal emphasis delimiters in HTML table cells', () => {
  it('escapes * and _ per cell, and normalising twice adds no backslashes', () => {
    const md = '<table><tr><th>*Item</th><td>7*24</td><td>_left</td><td>right_</td></tr></table>'
    const expected = '<table><tr><th>\\*Item</th><td>7\\*24</td><td>\\_left</td><td>right\\_</td></tr></table>'
    expect(normalizeForMdx(md)).toBe(expected)
    expect(normalizeForMdx(expected)).toBe(expected)
  })
  it('keeps real formatting, multi-line italics, code, math, links and attributes', () => {
    const md = '<table><tr><td title="a*b_c">**bold** *line one\nline two* *`code`* $a*b_c$ [link](a*b_c.png) \\*literal</td></tr></table>'
    expect(normalizeForMdx(md)).toBe(md)
  })
  it('ignores prose, front matter, fences and inline code outside table cells', () => {
    const md = '---\ntitle: <td>*x</td>\n---\n\n*italic*\n\n```html\n<td>*x</td><td>7*24</td>\n```\n\n`<td>*x</td><td>7*24</td>`'
    expect(normalizeForMdx(md)).toBe(md)
  })
  it('handles nested tables per cell, so outer formatting does not pair with an inner *', () => {
    const md = '<table><tr><td>*outer*<table><tr><td>price)*value</td><td>7*24</td></tr></table></td></tr></table>'
    expect(normalizeForMdx(md)).toBe('<table><tr><td>*outer*<table><tr><td>price)\\*value</td><td>7\\*24</td></tr></table></td></tr></table>')
  })
})

// MDX reads every `<` as JSX. The rule is whether MDXEditor can render the tag `<` opens.
describe('bare < escaping', () => {
  it('escapes < followed by a digit (otherwise the whole document fails to parse)', () => {
    expect(normalizeForMdx('- Pipes <1500mm use push-fit joints.')).toBe('- Pipes \\<1500mm use push-fit joints.')
  })
  it('escapes < followed by minus, equals, a parenthesis or a CJK character', () => {
    expect(normalizeForMdx('below <-5 degrees')).toBe('below \\<-5 degrees')
    expect(normalizeForMdx('when a <= b')).toBe('when a \\<= b')
    expect(normalizeForMdx('a<=b')).toBe('a\\<=b')
    expect(normalizeForMdx('a<(b)')).toBe('a\\<(b)')
    expect(normalizeForMdx('温度<零度')).toBe('温度\\<零度')
  })
  it('leaves < followed by whitespace or the end of the line', () => {
    expect(normalizeForMdx('when a < b')).toBe('when a < b')
    expect(normalizeForMdx('ends with <')).toBe('ends with <')
  })
  it('leaves renderable HTML tags alone', () => {
    expect(normalizeForMdx('this is <u>underlined</u> text')).toBe('this is <u>underlined</u> text')
    expect(normalizeForMdx('one<br>two')).toBe('one<br />two')
  })
  // A destination with spaces or parentheses is written `](<…>)`; escaping its `<` breaks the link.
  it('keeps angle-bracket link and image destinations', () => {
    const img = '![](<../../images/Screenshot 2026-01-05 at 21_02_28(1).png>)'
    expect(normalizeForMdx(img)).toBe(img)
    expect(normalizeForMdx('![](<../a b.png>)')).toBe('![](<../a b.png>)')
    expect(normalizeForMdx('![](<图片/草图 一.png>)')).toBe('![](<图片/草图 一.png>)')
    expect(normalizeForMdx('![](<2026 report.pdf>)')).toBe('![](<2026 report.pdf>)')
    expect(normalizeForMdx('[see attachment](<../Appendix A.docx>)')).toBe('[see attachment](<../Appendix A.docx>)')
    expect(normalizeForMdx('![]( <../a b.png>)')).toBe('![]( <../a b.png>)')
  })
  it('still escapes a < that is not at a destination', () => {
    expect(normalizeForMdx('see a](b) and c<1500mm')).toBe('see a](b) and c\\<1500mm')
    expect(normalizeForMdx('![](<../a b.png>) pipes <1500mm')).toBe('![](<../a b.png>) pipes \\<1500mm')
  })
  it('escape and unescape agree on destinations', () => {
    const img = '![](<../../images/Screenshot 2026-01-05 at 21_02_28(1).png>)'
    expect(unescapeBareLt(normalizeForMdx(img))).toBe(img)
    const mixed = '![](<../a b.png>) pipes <1500mm'
    expect(unescapeBareLt(normalizeForMdx(mixed))).toBe(mixed)
  })
  it('escapes tag names MDXEditor cannot render (e.g. an XML message)', () => {
    expect(normalizeForMdx('<MSG><HEAD><VER>1.0</VER></HEAD></MSG>')).toBe('\\<MSG>\\<HEAD>\\<VER>1.0\\</VER>\\</HEAD>\\</MSG>')
    expect(normalizeForMdx('<TOTALNUM>1</TOTALNUM>')).toBe('\\<TOTALNUM>1\\</TOTALNUM>')
    expect(normalizeForMdx("<PackOrder xmlns='http://a'>x</PackOrder>")).toBe("\\<PackOrder xmlns='http://a'>x\\</PackOrder>")
    expect(normalizeForMdx('<my-tag>x</my-tag>')).toBe('\\<my-tag>x\\</my-tag>')
  })
  it('escapes upper-case HTML tags too: the list matches lower case exactly', () => {
    expect(normalizeForMdx('<U>x</U>')).toBe('\\<U>x\\</U>')
    expect(normalizeForMdx('<HR />')).toBe('\\<HR />')
    expect(normalizeForMdx('<HEAD>x</HEAD>')).toBe('\\<HEAD>x\\</HEAD>')
    expect(normalizeForMdx('<head>x</head>')).toBe('<head>x</head>')
    expect(normalizeForMdx('<hr />')).toBe('<hr />')
    // `<br>` normalisation is case-insensitive and runs first.
    expect(normalizeForMdx('<BR />')).toBe('<br />')
  })
  // Autolinks are disabled under MDX; `<https:` is read as a JSX namespace and fails the document.
  it('escapes autolinks and namespaced tags', () => {
    expect(normalizeForMdx('see <https://example.com>')).toBe('see \\<https://example.com>')
    expect(normalizeForMdx('mail <a@b.com>')).toBe('mail \\<a@b.com>')
    expect(normalizeForMdx('<i:type>x</i:type>')).toBe('\\<i:type>x\\</i:type>')
  })
  it('escape then unescape is the identity', () => {
    for (const src of [
      '<MSG><HEAD><VER>1.0</VER></HEAD></MSG>',
      'see <https://example.com> and <a@b.com>',
      'pipes <1500mm, below <-5 degrees, a<=b',
      'this is <u>underlined</u> and <br /> a break',
    ]) {
      expect(unescapeBareLt(escapeBareLt(src)), src).toBe(src)
    }
  })
  it('MDX_RENDERABLE_TAGS equals the editor htmlTags plus img (fails when the editor changes its list)', () => {
    expect([...MDX_RENDERABLE_TAGS].sort()).toEqual([...htmlTags, 'img'].sort())
    expect(htmlTags.includes('img')).toBe(false)
  })
  it('leaves < inside code fences, inline code, front matter and $$ blocks', () => {
    expect(normalizeForMdx('```js\nif (a<1) {}\n```')).toBe('```js\nif (a<1) {}\n```')
    expect(normalizeForMdx('value `a<1500` below')).toBe('value `a<1500` below')
    expect(normalizeForMdx('---\ntitle: a<1\n---\n\nText')).toBe('---\ntitle: a<1\n---\n\nText')
    expect(normalizeForMdx('$$\na<b\n$$')).toBe('$$\na<b\n$$')
  })
  it('does not escape an escaped \\< again, but escapes a bare < after a literal backslash', () => {
    expect(normalizeForMdx('pipes \\<1500mm')).toBe('pipes \\<1500mm')
    expect(normalizeForMdx('pipes \\\\<1500mm')).toBe('pipes \\\\\\<1500mm')
  })
  it('escapes in table cells and headings too', () => {
    expect(normalizeForMdx('| Pipe | <1500mm |')).toBe('| Pipe | \\<1500mm |')
    expect(normalizeForMdx('## Pipes <1500mm')).toBe('## Pipes \\<1500mm')
  })
  it('unescapeBareLt reverses it on save', () => {
    expect(unescapeBareLt('pipes \\<1500mm')).toBe('pipes <1500mm')
    expect(unescapeBareLt('below \\<-5 degrees')).toBe('below <-5 degrees')
  })
  it('unescapeBareLt keeps the serializer escapes of `< ` and `\\<u>`', () => {
    expect(unescapeBareLt('when a \\< b')).toBe('when a \\< b')
    expect(unescapeBareLt('this is \\<u> literal')).toBe('this is \\<u> literal')
    expect(unescapeBareLt('```js\na \\<1 b\n```')).toBe('```js\na \\<1 b\n```')
  })
  // MDXEditor drops HTML comments on import; escaped, they stay visible and survive a save.
  it('escapes HTML comments, doctype and processing instructions', () => {
    expect(normalizeForMdx('<!-- internal note -->')).toBe('\\<!-- internal note -->')
    expect(normalizeForMdx('text<!-- note -->more')).toBe('text\\<!-- note -->more')
    expect(normalizeForMdx('<!DOCTYPE html>')).toBe('\\<!DOCTYPE html>')
    expect(normalizeForMdx('<?xml version="1.0"?>')).toBe('\\<?xml version="1.0"?>')
    expect(normalizeForMdx('```html\n<!-- keep -->\n```')).toBe('```html\n<!-- keep -->\n```')
  })
  it('comments round-trip, including the \\--> of a multi-line comment', () => {
    for (const md of [
      '<!-- internal note -->',
      'text<!-- note -->more',
      '<!-- pipes <1500mm -->',
      '- one <!-- note -->\n- two',
      '<!--\nfirst comment line\nsecond line\n-->\n\nText',
    ]) {
      expect(unescapeBareLt(normalizeForMdx(md))).toBe(md)
    }
  })
  it('recoverCommentClose only restores a line-leading \\-->', () => {
    expect(recoverCommentClose('\\-->')).toBe('-->')
    expect(recoverCommentClose('  \\-->')).toBe('  -->')
    expect(recoverCommentClose('\\- one')).toBe('\\- one')
    expect(recoverCommentClose('text \\--> tail')).toBe('text \\--> tail')
  })
  it('unescapeBareLt(normalizeForMdx(x)) === x for a mixed document', () => {
    const md = [
      '---',
      'title: a<1',
      '---',
      '',
      '# Pipes <1500mm',
      '',
      '- Pipes <1500mm use push-fit joints; stop below <-5 degrees.',
      '- See <u>notes</u> and `a<1500` and <!-- note -->',
      '',
      '| Item | Value |',
      '| --- | --- |',
      '| Pipe | <1500mm |',
      '',
      '```js',
      'if (a<1) {}',
      '```',
      '',
      '$$',
      'a<b',
      '$$',
    ].join('\n')
    expect(unescapeBareLt(normalizeForMdx(md))).toBe(md)
  })
})

// MDXEditor enables GFM single-tilde strikethrough, so ranges like `1.8~2.0cm` would pair up.
describe('single ~ escaping', () => {
  it('escapes single ~ in ranges', () => {
    expect(normalizeForMdx('Width 1.8~2.0cm, weight 27.6~27.8g.')).toBe('Width 1.8\\~2.0cm, weight 27.6\\~27.8g.')
    expect(normalizeForMdx('Step ① takes 1~3 min，short~long。')).toBe('Step ① takes 1\\~3 min，short\\~long。')
  })
  it('leaves ~~strikethrough~~ and ~~~ alone', () => {
    expect(normalizeForMdx('this ~~is void~~ stays')).toBe('this ~~is void~~ stays')
    expect(normalizeForMdx('~~~')).toBe('~~~')
  })
  it('leaves ~ inside fences, inline code, front matter and math', () => {
    expect(normalizeForMdx('```bash\nrm -rf ~/tmp\n```')).toBe('```bash\nrm -rf ~/tmp\n```')
    expect(normalizeForMdx('path `~/notes` here')).toBe('path `~/notes` here')
    expect(normalizeForMdx('---\ntitle: a~b\n---\n\ntext a~b')).toBe('---\ntitle: a~b\n---\n\ntext a\\~b')
    expect(normalizeForMdx('$$\na~b\n$$')).toBe('$$\na~b\n$$')
  })
  it('does not escape an escaped \\~ again', () => {
    expect(normalizeForMdx('p.1\\~27')).toBe('p.1\\~27')
    expect(normalizeForMdx('literal backslash a\\\\~b')).toBe('literal backslash a\\\\\\~b')
  })
  it('unescapeSingleTilde reverses it, including serializer escapes', () => {
    expect(unescapeSingleTilde('width 1.8\\~2.0cm')).toBe('width 1.8~2.0cm')
    expect(unescapeSingleTilde(normalizeForMdx('1~3 min, short~long'))).toBe('1~3 min, short~long')
    expect(unescapeSingleTilde('see the brief (p.1\\~27)')).toBe('see the brief (p.1~27)')
    expect(unescapeSingleTilde('this ~~is void~~ stays')).toBe('this ~~is void~~ stays')
    expect(unescapeSingleTilde('`a\\~b`')).toBe('`a\\~b`')
  })
  it('a mixed document round-trips with the < and math steps', () => {
    const md = [
      '# Specifications',
      '',
      '- Width 1.8~2.0cm, cables <1500mm, short~long.',
      '- This ~~is void~~ stays, path `~/notes` too.',
      '',
      '| Item | Value |',
      '| --- | --- |',
      '| Discount | 3%~5% |',
      '',
      '```bash',
      'cd ~/tmp',
      '```',
    ].join('\n')
    expect(unescapeSingleTilde(unescapeBareLt(normalizeForMdx(md)))).toBe(md)
  })
})

// MDX's `$…$` rule is looser than common renderers: "costs $100 and $200" would become math.
describe('escapeNonMathDollar / unescapeNonMathDollar', () => {
  it('keeps the delimiters of real inline math', () => {
    expect(escapeNonMathDollar('rate $1 0 \\%$ .')).toBe('rate $1 0 \\%$ .')
  })
  it('escapes money-like $', () => {
    expect(escapeNonMathDollar('costs $100 and $200')).toBe('costs \\$100 and \\$200')
  })
  it('escapes delimiters next to whitespace', () => {
    expect(escapeNonMathDollar('price $ 100$ each')).toBe('price \\$ 100\\$ each')
  })
  it('does not escape an escaped \\$ again', () => {
    expect(escapeNonMathDollar('costs \\$100')).toBe('costs \\$100')
  })
  it('leaves $ in fences and inline code', () => {
    expect(escapeNonMathDollar('```bash\necho $PATH\n```')).toBe('```bash\necho $PATH\n```')
    expect(escapeNonMathDollar('variable `$HOME` path')).toBe('variable `$HOME` path')
  })
  it('escape then unescape is the identity', () => {
    for (const md of ['rate $1 0 \\%$ .', 'costs $100 and $200', 'mixed $5 \\%$ and $300', 'price $ 100$ each', 'a paragraph without dollars']) {
      expect(unescapeNonMathDollar(escapeNonMathDollar(md)), md).toBe(md)
    }
  })
  it('unescape also removes serializer escapes', () => {
    expect(unescapeNonMathDollar('costs \\$100 and \\$200')).toBe('costs $100 and $200')
  })
  it('after the load pipeline no bare $$ remains, so no block math node can appear', () => {
    for (const md of ['inline $$x = 1$$ formula', 'own line\n\n$$\nZ = 0. 0 1 2 X _ {1}\n$$\n\nend', 'three $$$ signs', 'rate $1 0 \\%$ and $$odd$$ mixed']) {
      const editorMd = escapeNonMathDollar(mathToFence(normalizeForMdx(md)))
      expect(/(^|[^\\])(\\\\)*\$\$/.test(editorMd), `bare $$ left in ${JSON.stringify(editorMd)}`).toBe(false)
    }
  })
})

// `$$…$$` on one line becomes a ```math inline fence, so the one-line form is restored on save.
describe('one-line $$…$$ to fence', () => {
  it('a line with only $$…$$ becomes ```math inline (content kept, not trimmed)', () => {
    expect(mathToFence('$$ r = \\frac{a}{b} \\times 100\\% $$')).toBe('```math inline\n r = \\frac{a}{b} \\times 100\\% \n```')
  })
  it('works without spaces', () => {
    expect(mathToFence('$$x=1$$')).toBe('```math inline\nx=1\n```')
  })
  it('own-line $$ blocks still become plain ```math', () => {
    expect(mathToFence('$$\nZ = 1\n$$')).toBe('```math\nZ = 1\n```')
  })
  it('leaves $$ in the middle of a line (a fence would split the paragraph)', () => {
    expect(mathToFence('before $$x=1$$ after')).toBe('before $$x=1$$ after')
  })
  it('leaves $$ inside code fences', () => {
    expect(mathToFence('```bash\necho $$PID$$\n```')).toBe('```bash\necho $$PID$$\n```')
  })
  it('round-trips each form unchanged', () => {
    for (const src of ['$$ r = \\frac{a}{b} \\times 100\\% $$', '$$x=1$$', '$$\nZ = 1\n$$', 'before $$x=1$$ after', 'Note\n\n$$ a=b $$\n\nMore']) {
      expect(fenceToMath(mathToFence(src)), src).toBe(src)
    }
  })
  it('no bare $$ remains after the load pipeline', () => {
    for (const md of ['$$ r = \\frac{a}{b} $$', '$$x=1$$', 'Note\n\n$$ a=b $$']) {
      const editorMd = escapeNonMathDollar(mathToFence(normalizeForMdx(md)))
      expect(/(^|[^\\])(\\\\)*\$\$/.test(editorMd), `bare $$ left in ${JSON.stringify(editorMd)}`).toBe(false)
    }
  })
})

// MDX-JSX needs strictly balanced HTML. Broken groups become literal text; good ones still render.
describe('unbalanced HTML', () => {
  it('a row missing its <td> opening tag escapes the whole group', () => {
    expect(escapeUnbalancedHtml('<table><tr>one</td><td>two</td></tr></table>')).toBe('\\<table>\\<tr>one\\</td>\\<td>two\\</td>\\</tr>\\</table>')
  })
  it('leaves a balanced HTML table untouched', () => {
    const md = '<table><tr><td>one</td><td>two</td></tr></table>'
    expect(escapeUnbalancedHtml(md)).toBe(md)
  })
  it('an unquoted attribute value escapes the group', () => {
    expect(escapeUnbalancedHtml('<table><tr><td colspan=2>a</td></tr></table>')).toBe('\\<table>\\<tr>\\<td colspan=2>a\\</td>\\</tr>\\</table>')
  })
  it('leaves valid attribute forms alone', () => {
    for (const md of [
      '<td colspan="2">a</td>',
      "<td colspan='2'>a</td>",
      '<td hidden>a</td>',
      '<td data-x="1" xml:lang="en">a</td>',
      '<td title="a>b">a</td>',
      '<td colspan = "2">a</td>',
    ]) {
      expect(escapeUnbalancedHtml(md)).toBe(md)
    }
  })
  it('mixed case: upper-case names are escaped first, the orphaned lower-case close tag follows', () => {
    expect(normalizeForMdx('<TABLE><TR><TD>a</td></TR></TABLE>')).toBe('\\<TABLE>\\<TR>\\<TD>a\\</td>\\</TR>\\</TABLE>')
  })
  it('escapes unclosed <th> and a missing </tr>', () => {
    expect(escapeUnbalancedHtml('<table><tr><th>one<th>two</tr></table>')).toBe('\\<table>\\<tr>\\<th>one\\<th>two\\</tr>\\</table>')
    expect(escapeUnbalancedHtml('<table><tr><td>a</td></table>')).toBe('\\<table>\\<tr>\\<td>a\\</td>\\</table>')
  })
  it('isolates groups: the broken table is escaped, the good one is not', () => {
    const md = '<table><tr><td>good</td></tr></table>\n\nMiddle text\n\n<table><tr>bad</td></tr></table>'
    expect(escapeUnbalancedHtml(md)).toBe('<table><tr><td>good</td></tr></table>\n\nMiddle text\n\n\\<table>\\<tr>bad\\</td>\\</tr>\\</table>')
  })
  it('a <div> closed across blank lines is balanced', () => {
    const md = '<div>\n\nParagraph\n\n</div>'
    expect(escapeUnbalancedHtml(md)).toBe(md)
  })
  it('leaves broken HTML in fences, inline code, front matter and $$ blocks', () => {
    const md = '---\ntitle: <tr></td>\n---\n\n```html\n<table><tr>bad</td></table>\n```\n\n`<tr></td>`\n\n$$\n<tr></td>\n$$'
    expect(escapeUnbalancedHtml(md)).toBe(md)
  })
  it('self-closes open void elements instead of escaping them', () => {
    expect(normalizeForMdx('<img src="a.png">')).toBe('<img src="a.png" />')
    expect(normalizeForMdx('<hr>')).toBe('<hr />')
    expect(normalizeForMdx('text <img width="300" src="a.png"> more')).toBe('text <img width="300" src="a.png" /> more')
    expect(normalizeForMdx('<img src="a.png" />')).toBe('<img src="a.png" />')
  })
  it('a void element with invalid attributes is escaped instead', () => {
    expect(normalizeForMdx('<img src=a.png>')).toBe('\\<img src=a.png>')
  })
  it('unescapeUnbalancedHtml reverses it on save', () => {
    const bad = '<table><tr>one</td><td>two</td></tr></table>'
    expect(unescapeUnbalancedHtml(escapeUnbalancedHtml(bad))).toBe(bad)
  })
  it('does not restore a lone \\<u> produced by the serializer', () => {
    expect(unescapeUnbalancedHtml('I use the \\<u> tag')).toBe('I use the \\<u> tag')
  })
  it('does not restore balanced literal tags typed by the user', () => {
    expect(unescapeUnbalancedHtml('\\<div>text\\</div>')).toBe('\\<div>text\\</div>')
  })
  it('a mixed document round-trips through the full pipeline', () => {
    const md = [
      '# Title',
      '',
      'Pipes <1500mm use push-fit joints; depth 1.8~2.0m.',
      '',
      '<table><tr><td>good table</td></tr></table>',
      '',
      '<table><tr>bad table</td><td>two</td></tr></table>',
      '',
      '<table><tr><td colspan=2>unquoted attribute</td></tr></table>',
    ].join('\n')
    expect(fromEditorMarkdown(toEditorMarkdown(md))).toBe(md)
  })
})

describe('editor entry points', () => {
  // The react package's markdown-coverage test loads these hand-escaped inputs; keep them in sync.
  it('toEditorMarkdown produces the pre-escaped inputs used by the locating survey', () => {
    expect(toEditorMarkdown('<!-- Internal note: to be completed -->')).toBe('\\<!-- Internal note: to be completed -->')
    expect(toEditorMarkdown('See <http://example.com/spec> for details.')).toBe('See \\<http://example.com/spec> for details.')
    expect(toEditorMarkdown('Fill in <Company name> and sign.')).toBe('Fill in \\<Company name> and sign.')
  })
  it('exportLike restores the trailing newlines of the loaded content', () => {
    expect(exportLike('# Title\n\nText', '# Title\n\nText\n')).toBe('# Title\n\nText\n')
    expect(exportLike('# Title\n\nText\n\n', '# Title\n\nText')).toBe('# Title\n\nText')
  })
})
