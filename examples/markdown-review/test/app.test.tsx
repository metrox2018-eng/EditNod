// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from '../src/App.js'
import { MemoryDoc } from '../src/memory-doc.js'
import { DEMO_DOC } from '../src/script.js'

// Drive the editor callback directly to deliver two changes in the same tick.
let change: (md: string, initialMarkdownNormalize?: boolean) => void
let readOnly: boolean
vi.mock('@mdxeditor/editor', async (importOriginal) => ({
  ...await importOriginal<typeof import('@mdxeditor/editor')>(),
  MDXEditor: (props: { onChange: typeof change; readOnly: boolean }) => {
    change = props.onChange
    readOnly = props.readOnly
    return null
  },
}))

let root: Root
let host: HTMLElement
const reset = () => host.querySelector<HTMLButtonElement>('.demo-reset')!
const next = () => host.querySelector<HTMLButtonElement>('.demo-prompt')!
const button = (text: string) => [...host.querySelectorAll('button')].find(el => el.textContent!.includes(text))!
const click = async (text: string) => act(async () => button(text).click())
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queueMicrotask(() => callback(0))
    return 1
  })
  host = document.createElement('div')
  root = createRoot(host)
  await act(async () => root.render(<App />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('identifies the demo as EditNod', () => {
  expect(host.querySelector('.demo-header h1')?.textContent).toBe('EditNod')
  const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8')
  expect(html.match(/<title>(.*?)<\/title>/)?.[1]).toContain('EditNod')
})

it('shows the whole review for one request and keeps saved views free of proposals', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  await click('Improve writing')
  expect(readOnly).toBe(true)
  expect(host.querySelector('.rl-review-bar-count')?.textContent).toContain('2')
  expect(host.querySelectorAll('.demo-jump')).toHaveLength(2)
  expect(host.querySelectorAll('details[open]')).toHaveLength(0)
  expect(host.querySelector('details')?.textContent).toContain('propose_edit')
  await click('Original')
  expect(readOnly).toBe(true)
  expect(host.querySelector('.rl-review-bar')).toBeNull()
  await click('Markdown')
  const before = host.querySelector('.demo-source')!.textContent
  expect(before).toContain('# Orbit Notes')
  expect(write).not.toHaveBeenCalled()
  await click('Review')
  await click('Accept all')
  expect(readOnly).toBe(false)
  expect(write).toHaveBeenCalledTimes(1)
  expect(host.textContent).toContain('2 accepted')
  await click('Markdown')
  expect(host.querySelector('.demo-source')!.textContent).not.toBe(before)
})

it('rejects a set without writes and offers another prompt', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  await click('Fix grammar')
  await click('Reject all')
  expect(write).not.toHaveBeenCalled()
  expect(host.textContent).toContain('2 rejected')
  await click('Expand content')
  expect(host.querySelectorAll('.demo-jump')).toHaveLength(2)
  await act(async () => reset().click())
  expect(host.querySelector('details')).toBeNull()
  expect(readOnly).toBe(false)
})

it('explains ambiguous text, retries automatically and retains the receipt', async () => {
  await click('Update sync and history')
  expect(host.querySelector('details')?.textContent).toContain('anchor_ambiguous')
  expect(host.querySelectorAll('.demo-jump')).toHaveLength(2)
  expect(host.textContent).toContain('refund')
})

it.each(['Expand content', 'Update sync and history', 'Fix grammar', 'Improve writing'])(
  'does not propose %s twice after accepting it',
  async (label) => {
    await click(label)
    await click('Accept all')
    await click(label)
    expect(host.querySelector('.rl-review-bar')).toBeNull()
    expect(host.textContent).toContain('Already up to date')
  },
)

it('never applies the ambiguous history example to a lone refund period', async () => {
  await act(async () => change('You can request a refund within 30 days of purchase.'))
  await click('Update sync and history')
  expect(host.querySelector('.rl-review-bar')).toBeNull()
})

it('reveals a new card, keeps the editor position on accept and returns to the top on reset', async () => {
  const pane = host.querySelector<HTMLElement>('.demo-editor')!
  const card = document.createElement('div')
  const id = crypto.randomUUID()
  vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(id)
  card.dataset.diffId = id
  card.className = 'rl-new-block'
  pane.append(card)
  const reveal = vi.spyOn(card, 'scrollIntoView').mockImplementation(() => {})
  await act(async () => next().click())
  expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }))
  pane.scrollTop = 220
  const accept = host.querySelector<HTMLButtonElement>('.rl-btn.primary')!
  await act(async () => {
    accept.click()
    // Simulate the editor discarding the scroll position on content replacement.
    pane.scrollTop = 0
  })
  expect(pane.scrollTop).toBe(220)
  await act(async () => reset().click())
  expect(pane.scrollTop).toBe(0)
})

it('serializes rapid changes before allowing the next proposal', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const original = MemoryDoc.prototype.write
  const write = vi.spyOn(MemoryDoc.prototype, 'write').mockImplementationOnce(async function (this: MemoryDoc, ...args) {
    await gate
    return original.apply(this, args)
  })
  await act(async () => {
    change('First draft')
    change('Final draft')
  })
  expect.soft(write).toHaveBeenCalledTimes(1)
  expect.soft(next().disabled).toBe(true)
  await act(async () => release())
  expect(write).toHaveBeenLastCalledWith(DEMO_DOC, 'Final draft\n', '2')
  expect(next().disabled).toBe(false)
  await act(async () => next().click())
  expect(host.textContent).toContain('anchor_not_found')
})

it('reports a failed save, blocks proposals, and permits a retry of identical text', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write').mockRejectedValueOnce(new Error('Storage unavailable'))
  await act(async () => change('Draft'))
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Storage unavailable')
  expect(next().disabled).toBe(true)
  await act(async () => change('Draft'))
  expect(write).toHaveBeenCalledTimes(2)
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(next().disabled).toBe(false)
})

it('ignores a late save failure after reset', async () => {
  let fail!: (reason: Error) => void
  vi.spyOn(MemoryDoc.prototype, 'write').mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
  await act(async () => { change('Discarded draft') })
  await act(async () => reset().click())
  await act(async () => fail(new Error('Old session')))
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(next().disabled).toBe(false)
})

it('demonstrates concrete changes and keeps a per-edit decision record', async () => {
  expect(next().textContent).toBe('Update sync and history')
  await click('Update sync and history')
  expect(host.querySelector('.demo-message')?.textContent).toBe('Sync every minute and keep 90 days of note history.')
  expect(host.querySelector('.demo-jump')?.textContent).toContain('5 minutes')
  await click('Accept all')
  const results = [...host.querySelectorAll('.demo-decision')].map(el => el.textContent)
  expect(results).toHaveLength(2)
  expect(results[0]).toContain('1 minute')
  expect(results[1]).toContain('90 days')
  await click('Markdown')
  expect(host.querySelector('.demo-source')!.textContent).toContain('within 30 days of purchase')
})

it('keeps a two-way selection across the document, chat and toolbar', async () => {
  await click('Update sync and history')
  const jumps = host.querySelectorAll<HTMLButtonElement>('.demo-jump')
  const pane = host.querySelector('.demo-editor')!
  const cards = [...jumps].map(btn => {
    const card = document.createElement('div')
    card.className = 'rl-new-block'
    card.dataset.diffId = btn.dataset.revision
    pane.append(card)
    return card
  })
  await act(async () => jumps[1].click())
  expect(cards[1].classList.contains('focused')).toBe(true)
  expect(host.querySelector('.rl-review-nav-pos')?.textContent).toBe('2/2')
  await act(async () => cards[0].click())
  expect(jumps[0].getAttribute('aria-pressed')).toBe('true')
  expect(jumps[1].getAttribute('aria-pressed')).toBe('false')
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Next"]')!.click())
  expect(jumps[1].getAttribute('aria-pressed')).toBe('true')
  await click('Original')
  await act(async () => jumps[0].click())
  expect(host.querySelector('.rl-review-bar')).toBeTruthy()
})

it('accepts from chat, keeps the original edit numbers, and retains decisions in earlier turns', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  await click('Update sync and history')
  const first = host.querySelector('.demo-suggestion')!
  expect(first.querySelector('del')?.textContent).toContain('5 minutes')
  expect(first.querySelector('ins')?.textContent).toContain('1 minute')
  await act(async () => first.querySelector<HTMLButtonElement>('[aria-label="Accept edit 1"]')!.click())
  expect(host.querySelector('.demo-jump')?.textContent).toContain('2')
  expect(write).toHaveBeenCalledTimes(1)
  await click('Reject all')
  expect(write).toHaveBeenCalledTimes(1)
  await click('Fix grammar')
  expect(host.querySelectorAll('.demo-turn')).toHaveLength(2)
  expect(host.querySelectorAll('.demo-decision')).toHaveLength(2)
  expect(host.querySelectorAll('.demo-jump')).toHaveLength(2)
  await click('Markdown')
  expect(host.querySelector('.demo-source')?.textContent).toContain('interval is 1 minute')
  expect(host.querySelector('.demo-source')?.textContent).toContain('keeps 30 days')
  await act(async () => reset().click())
  expect(host.querySelectorAll('.demo-turn')).toHaveLength(0)
})

it('opens the optional review preview once and clears it on reset', async () => {
  await act(async () => root.render(<App key="preview" startInReview />))
  expect(host.querySelectorAll('.demo-turn')).toHaveLength(1)
  expect(host.querySelectorAll('.demo-jump')).toHaveLength(2)
  await act(async () => reset().click())
  expect(readOnly).toBe(false)
  expect(host.querySelector('.demo-turn')).toBeNull()
})

it('does not invalidate a proposal when MDXEditor normalizes list markers at startup', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  const sample = readFileSync(join(import.meta.dirname, '../src/sample.md'), 'utf8')
  await act(async () => change(sample.replace(/^- /gm, '* '), true))
  expect(write).not.toHaveBeenCalled()
})

it('returns to an already-selected chat card when its document text is clicked again', async () => {
  await click('Update sync and history')
  const message = host.querySelector<HTMLElement>('.demo-suggestion')!
  message.scrollIntoView = vi.fn()
  const card = document.createElement('div')
  card.className = 'rl-new-block'
  card.dataset.diffId = message.querySelector<HTMLElement>('.demo-jump')!.dataset.revision
  host.querySelector('.demo-editor')!.append(card)
  await act(async () => card.click())
  expect(message.scrollIntoView).toHaveBeenCalled()
})

it('clears the draft and any guidance on reset', async () => {
  const field = host.querySelector('textarea')!
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  expect(host.querySelector('.demo-compose [role=alert]')).toBeTruthy()
  await act(async () => reset().click())
  expect(host.querySelector('.demo-compose [role=alert]')).toBeNull()
  expect(host.querySelector('textarea')?.value).toBe('')
})

it('marks issues while editable and requires separate review before writing a suggestion', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  await click('Mark issues')
  expect(readOnly).toBe(false)
  expect(host.querySelectorAll('.demo-mark.active')).toHaveLength(3)
  expect(host.querySelector('details')?.textContent).toContain('mark_ranges')
  await act(async () => host.querySelector<HTMLButtonElement>('.demo-mark .demo-mark-actions button:last-child')!.click())
  expect(host.querySelectorAll('.demo-mark.active')).toHaveLength(2)
  await click('Propose edit')
  expect(readOnly).toBe(true)
  expect(write).not.toHaveBeenCalled()
  await click('Accept all')
  expect(write).toHaveBeenCalledTimes(1)
  await click('Dismiss all')
  expect(host.querySelectorAll('.demo-mark.active')).toHaveLength(0)
  await click('Markdown')
  expect(host.querySelector('.demo-source')?.textContent).toContain('1 minute')
  expect(write).toHaveBeenCalledTimes(1)
})

it('keeps intact marks during typing, invalidates changed quotes, and never writes a rejected suggestion', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  await click('Mark issues')
  const sample = readFileSync(join(import.meta.dirname, '../src/sample.md'), 'utf8')
  await act(async () => change('Intro\n\n' + sample.replace('5 minutes', '6 minutes')))
  expect(host.querySelectorAll('.demo-mark.active')).toHaveLength(2)
  expect(host.querySelector('.demo-mark.failed_anchor')?.textContent).toContain('Outdated sync interval')
  await click('Propose edit')
  await click('Reject all')
  expect(write).toHaveBeenCalledTimes(1)
  await click('Markdown')
  expect(host.querySelector('.demo-source')?.textContent).toContain('6 minutes')
  expect(host.querySelector('.demo-source')?.textContent).toContain('30 days of note history')
})

it('opens a scan from the preview URL, navigates and resets without changing the document', async () => {
  const write = vi.spyOn(MemoryDoc.prototype, 'write')
  await act(async () => root.render(<App key="marks" startInMarks />))
  const selected = () => host.querySelector('.demo-mark.selected strong')?.textContent
  expect(selected()).toContain('Wordy phrasing')
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Previous mark"]')!.click())
  expect(selected()).toContain('History limit')
  await act(async () => reset().click())
  expect(host.querySelector('.demo-mark')).toBeNull()
  expect(host.querySelector('.rl-mark-bar')).toBeNull()
  expect(write).not.toHaveBeenCalled()
})

it('returns to the active scan when asked to mark issues twice', async () => {
  await click('Mark issues')
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Next mark"]')!.click())
  await click('Mark issues')
  expect(host.querySelector('.demo-mark.selected strong')?.textContent).toContain('Wordy phrasing')
  expect(host.querySelectorAll('.demo-mark.active')).toHaveLength(3)
  expect(host.querySelectorAll('.demo-turn')).toHaveLength(1)
  expect(host.querySelector('.demo-prompt:disabled')).toBeNull()
})
