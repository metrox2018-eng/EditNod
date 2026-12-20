// The hide rule in styles.css, run against the real editor DOM: what disappears when a card shows.
// jsdom does no layout, so the selectors are evaluated with Element.matches.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { materializeDiffs } from '../src/materialize.js'
import { installJsdomPolyfills, mount, revision as mkDiff, unmountAll } from './mount.js'

beforeAll(() => installJsdomPolyfills())
afterEach(async () => {
  await unmountAll()
})

// import.meta.url is not a file: URL under the jsdom environment; import.meta.dirname is.
const css = readFileSync(join(import.meta.dirname, '../src/styles.css'), 'utf8')
/** The selector list of the rule after the "Hide replaced blocks" comment. */
const HIDE = /\/\* Hide replaced blocks[^*]*\*\/\s*([^{]+)\{\s*display:\s*none;\s*\}/.exec(css)![1]!.trim()

function hidden(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLElement>('.rl-review-root *')]
    .filter((el) => el.matches(HIDE) && !el.parentElement?.closest('[data-rl-hidden]') && el.setAttribute('data-rl-hidden', '') === undefined)
    .map((el) => `${el.tagName.toLowerCase()}:${(el.textContent ?? '').trim().slice(0, 40)}`)
}

describe('hide rule', () => {
  it('a revised list item hides only that item, not the list or its siblings', async () => {
    const { editor, root } = await mount('- First item.\n- Second item here.\n- Third item.')
    materializeDiffs(editor, [mkDiff({ anchorText: 'Second item here.', newText: 'Second item, revised.' })], 100)
    expect(hidden(root)).toEqual(['li:Second item here.'])
  })

  it('in a nested list, the wrapper item of the nested list stays visible', async () => {
    const { editor, root } = await mount('- Parent item.\n  - Child one.\n  - Child two here.\n- Last item.')
    materializeDiffs(editor, [mkDiff({ anchorText: 'Child two here.', newText: 'Child two, revised.' })], 100)
    expect(hidden(root)).toEqual(['li:Child two here.'])
  })

  it('a revised paragraph is hidden whole', async () => {
    const { editor, root } = await mount()
    materializeDiffs(editor, [mkDiff({})], 100)
    expect(hidden(root)).toEqual(['p:The site is in Springfield; duration 30 '])
  })
})

it('lets the host color scheme select every review color', () => {
  expect(css).not.toContain('prefers-color-scheme')
  for (const token of ['del-bg', 'del-fg', 'ins-bg', 'ins-fg', 'focus']) {
    expect(css).toContain(`--rl-${token}: light-dark(`)
  }
})
