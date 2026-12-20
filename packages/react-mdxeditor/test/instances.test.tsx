// Each editor has its own review context: handlers, image resolver and labels never leak between editors.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ReviewBar } from '../src/review-bar.js'
import { setReviewContext } from '../src/context.js'
import { defaultLabels } from '../src/labels.js'
import { materializeDiffs } from '../src/materialize.js'
import { installJsdomPolyfills, mount, revision, unmountAll } from './mount.js'

beforeAll(() => installJsdomPolyfills())
afterEach(async () => {
  await unmountAll()
})

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })
}

const IMG_DOC = 'Intro paragraph.\n\nThe diagram shows the layout.'
const IMG_REV = revision({ anchorText: 'The diagram shows the layout.', newText: 'The diagram ![plan](plan.png) shows the layout.' })

function acceptButton(root: HTMLElement): HTMLButtonElement {
  const btn = root.querySelector<HTMLButtonElement>('.rl-new-block .rl-rv-btn.acc')
  if (!btn) throw new Error('no accept button rendered')
  return btn
}

describe('per-editor review context', () => {
  it('two editors keep separate contexts', async () => {
    const a = await mount(IMG_DOC)
    const b = await mount(IMG_DOC)
    const acceptA = vi.fn()
    const acceptB = vi.fn()
    setReviewContext(a.editor, { onAccept: acceptA, onReject: () => {}, resolveImage: async (s) => `https://a.example/${s}`, labels: defaultLabels })
    setReviewContext(b.editor, { onAccept: acceptB, onReject: () => {}, resolveImage: async (s) => `https://b.example/${s}`, labels: defaultLabels })
    await act(async () => {
      materializeDiffs(a.editor, [IMG_REV], IMG_DOC.length)
      materializeDiffs(b.editor, [IMG_REV], IMG_DOC.length)
    })
    await flush()

    await act(async () => acceptButton(a.root).click())
    expect(acceptA).toHaveBeenCalledTimes(1)
    expect(acceptA).toHaveBeenCalledWith('d1')
    expect(acceptB).not.toHaveBeenCalled()

    const srcA = a.root.querySelector('.rl-new-block img')?.getAttribute('src')
    const srcB = b.root.querySelector('.rl-new-block img')?.getAttribute('src')
    expect(srcA).toBe('https://a.example/plan.png')
    expect(srcB).toBe('https://b.example/plan.png')

    await a.unmount()
    await act(async () => acceptButton(b.root).click())
    expect(acceptB).toHaveBeenCalledTimes(1)
  })

  it('navigates independently across two real editors with the same revision ids', async () => {
    const doc = 'Red apples.\n\nGreen pears.'
    const revisions = [
      revision({ id: 'a', anchorText: 'Red apples.', newText: 'Red plums.' }),
      revision({ id: 'b', anchorText: 'Green pears.', newText: 'Green grapes.', charOffset: doc.indexOf('Green') }),
    ]
    const a = await mount(doc)
    const b = await mount(doc)
    const bars = document.createElement('div')
    const root = createRoot(bars)
    const scrolled: Element[] = []
    function scroll(this: Element) { scrolled.push(this) }
    try {
      await act(async () => {
        for (const m of [a, b]) materializeDiffs(m.editor, revisions, doc.length)
        root.render(<>{[a, b].map(({ editor }, i) =>
          <ReviewBar key={i} editor={editor} revisions={revisions} unplaced={new Set()}
            busy={false} onAccept={() => {}} onReject={() => {}} />)}</>)
      })
      await flush()
      const focused = (m: typeof a) => [...m.root.querySelectorAll('.rl-new-block.focused')].map(el => el.getAttribute('data-diff-id'))
      for (const m of [a, b]) {
        const cards = m.root.querySelectorAll<HTMLElement>('.rl-new-block')
        expect(cards).toHaveLength(2)
        m.root.querySelectorAll<HTMLElement>('[data-diff-id]').forEach(el => { el.scrollIntoView = scroll })
      }
      const click = (index: number, title: string) => act(async () => {
        bars.children[index].querySelector<HTMLButtonElement>(`[title="${title}"]`)!.click()
      })
      await click(0, 'Next')
      expect(focused(a)).toEqual(['a'])
      expect(focused(b)).toEqual([])
      await click(1, 'Previous')
      expect(focused(a)).toEqual(['a'])
      expect(focused(b)).toEqual(['b'])
      expect(scrolled).toHaveLength(2)
      expect(a.root.contains(scrolled[0])).toBe(true)
      expect(b.root.contains(scrolled[1])).toBe(true)
      await a.unmount()
      await click(1, 'Next')
      expect(focused(b)).toEqual(['a'])
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('card buttons read the latest handler at click time', async () => {
    const m = await mount()
    const first = vi.fn()
    const second = vi.fn()
    setReviewContext(m.editor, { onAccept: first, onReject: () => {}, labels: defaultLabels })
    await act(async () => {
      materializeDiffs(m.editor, [revision()], 100)
    })
    await flush()
    setReviewContext(m.editor, { onAccept: second, onReject: () => {}, labels: defaultLabels })
    await act(async () => acceptButton(m.root).click())
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith('d1')
  })

  it('card buttons are disabled when no context is set', async () => {
    const m = await mount()
    await act(async () => {
      materializeDiffs(m.editor, [revision()], 100)
    })
    await flush()
    expect(acceptButton(m.root).disabled).toBe(true)
    expect(acceptButton(m.root).title).toBe('Accept this edit and update the document')
    expect(m.root.querySelector<HTMLButtonElement>('.rl-rv-btn.rej')?.title).toBe('Reject this edit and leave the document unchanged')
  })

  it('card uses custom labels', async () => {
    const m = await mount()
    setReviewContext(m.editor, { onAccept: () => {}, onReject: () => {}, labels: { ...defaultLabels, accept: 'Apply', acceptTitle: 'Apply change', rejectTitle: 'Skip change' } })
    await act(async () => {
      materializeDiffs(m.editor, [revision()], 100)
    })
    await flush()
    expect(acceptButton(m.root).textContent).toBe('Apply')
    expect(acceptButton(m.root).title).toBe('Apply change')
    expect(m.root.querySelector<HTMLButtonElement>('.rl-rv-btn.rej')?.title).toBe('Skip change')
  })
})
