// Review bar navigation: previous / next cycle through located revisions in document order,
// add `.focused` and scroll; unplaced revisions are listed in the bar instead.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LexicalEditor } from 'lexical'
import type { Revision } from '@editnod/core'
import { ReviewBar } from '../src/review-bar.js'
import { focusRevision } from '../src/focus.js'
import { revision } from './mount.js'

const rev = (id: string, charOffset: number, over: Partial<Revision> = {}): Revision =>
  revision({ id, anchorText: 'alpha', newText: 'beta', charOffset, ...over })

let root: Root
let host: HTMLDivElement
let body: HTMLDivElement
let scrolled: string[]

const fakeEditor = (el: HTMLElement | null): LexicalEditor => ({ getRootElement: () => el }) as unknown as LexicalEditor

beforeEach(() => {
  scrolled = []
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(`${this.getAttribute('data-diff-id')}${this.classList.contains('rl-del-block') ? ':hidden' : ''}`)
  })
  body = document.createElement('div')
  body.className = 'rl-review-root'
  // DOM order follows charOffset; r2 spans blocks: its hidden old block comes first, then its card.
  body.innerHTML = '<span data-diff-id="r1"></span><p class="rl-del-block" data-diff-id="r2"></p><div data-diff-id="r2"></div><span data-diff-id="r3"></span>'
  document.body.appendChild(body)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

async function show(revisions: Revision[], unplaced: string[] = [], extra: { editor?: LexicalEditor | null; onAccept?: (ids: string[]) => void; onReject?: (ids: string[]) => void } = {}) {
  await act(async () =>
    root.render(
      <ReviewBar
        revisions={revisions}
        unplaced={new Set(unplaced)}
        busy={false}
        editor={extra.editor === undefined ? fakeEditor(body) : extra.editor}
        onAccept={extra.onAccept ?? (() => {})}
        onReject={extra.onReject ?? (() => {})}
      />,
    ),
  )
}
const pos = () => host.querySelector('[data-testid="review-nav-pos"]')?.textContent
const click = async (label: string) => act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click())
const focused = () => [...body.querySelectorAll('.focused')].map((e) => e.getAttribute('data-diff-id'))

describe('ReviewBar previous / next', () => {
  it('cycles in charOffset order, scrolls past hidden old blocks, and skips unplaced revisions', async () => {
    await show([rev('r3', 30), rev('r1', 10), rev('r9', 5), rev('r2', 20)], ['r9'])
    expect(host.textContent).toContain('4 pending edits')
    expect(pos()).toBe('–/3')
    await click('Next')
    expect(pos()).toBe('1/3')
    expect(focused()).toEqual(['r1'])
    await click('Next')
    expect(pos()).toBe('2/3')
    expect(focused()).toEqual(['r2', 'r2'])
    expect(scrolled.at(-1)).toBe('r2')
    await click('Next')
    await click('Next')
    expect(pos()).toBe('1/3')
    await click('Previous')
    expect(pos()).toBe('3/3')
    expect(focused()).toEqual(['r3'])
  })

  it('previous goes to the last one when nothing is focused; no navigation when nothing is placed', async () => {
    await show([rev('r1', 10), rev('r3', 30)])
    await click('Previous')
    expect(pos()).toBe('2/2')
    await show([rev('r1', 10)], ['r1'])
    expect(host.querySelector('.rl-review-nav')).toBeNull()
  })

  it('the position resets once the focused revision is gone', async () => {
    await show([rev('r1', 10), rev('r3', 30)])
    await click('Next')
    expect(pos()).toBe('1/2')
    await show([rev('r3', 30)])
    expect(pos()).toBe('–/1')
  })

  it('unplaced revisions are listed with accept and reject', async () => {
    const onAccept = vi.fn()
    const onReject = vi.fn()
    await show([rev('r1', 10), rev('r9', 5, { anchorText: 'old words', newText: 'new words', reason: 'Clearer wording.' })], ['r9'], { onAccept, onReject })
    const items = [...host.querySelectorAll('.rl-review-bar-loose li')]
    expect(items).toHaveLength(1)
    expect(items[0].querySelector('del')?.textContent).toBe('old words')
    expect(items[0].querySelector('ins')?.textContent).toBe('new words')
    expect(items[0].textContent).toContain('Clearer wording.')
    const [accept, reject] = [...items[0].querySelectorAll('button')]
    await act(async () => accept.click())
    await act(async () => reject.click())
    expect(onAccept).toHaveBeenCalledWith(['r9'])
    expect(onReject).toHaveBeenCalledWith(['r9'])
  })

  it('accept all and reject all pass every id', async () => {
    const onAccept = vi.fn()
    const onReject = vi.fn()
    await show([rev('r1', 10), rev('r3', 30)], [], { onAccept, onReject })
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.rl-review-bar-head button')].filter((b) => !b.getAttribute('aria-label'))
    await act(async () => buttons[0].click())
    await act(async () => buttons[1].click())
    expect(onAccept).toHaveBeenCalledWith(['r1', 'r3'])
    expect(onReject).toHaveBeenCalledWith(['r1', 'r3'])
  })

  it('navigation is disabled while editor is null', async () => {
    await show([rev('r1', 10)], [], { editor: null })
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Next"]')!.disabled).toBe(true)
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Previous"]')!.disabled).toBe(true)
  })
})

describe('focusRevision', () => {
  it('focusRevision is scoped to its editor root', () => {
    const other = document.createElement('div')
    other.innerHTML = '<span data-diff-id="r1" class="focused"></span>'
    document.body.appendChild(other)
    expect(focusRevision(body, 'r1')).toBe(true)
    expect(focused()).toEqual(['r1'])
    // The other editor's element with the same id is neither focused nor cleared.
    expect(other.querySelector('[data-diff-id="r1"]')!.classList.contains('focused')).toBe(true)
    expect(scrolled).toEqual(['r1'])
  })

  it('returns false when the revision has no element', () => {
    expect(focusRevision(body, 'missing')).toBe(false)
  })
})

it('can share navigation with a host that controls the focused revision', async () => {
  const onFocusRevision = vi.fn()
  const props = {
    revisions: [rev('a', 10), rev('b', 20)], unplaced: new Set<string>(),
    editor: fakeEditor(body), busy: false, onAccept: vi.fn(), onReject: vi.fn(), onFocusRevision,
  }
  await act(async () => root.render(<ReviewBar {...props} focusedId="a" />))
  expect(pos()).toBe('1/2')
  await click('Next')
  expect(onFocusRevision).toHaveBeenCalledWith('b')
  await act(async () => root.render(<ReviewBar {...props} focusedId="b" />))
  expect(pos()).toBe('2/2')
})
