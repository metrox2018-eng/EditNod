import { useEffect, useRef, useState } from 'react'
import type { Revision } from '@editnod/core'
import { Icon } from './graphics.js'
import { MarkCards, type MarkControls } from './MarkCards.js'
import { DEMO_DOC, markPrompt, parseRequest, prompts, type Prompt, type scanRequest } from './script.js'

export type Decision = 'accepted' | 'rejected' | 'outdated'

export interface Turn {
  prompt: Prompt
  scan?: { id?: string; args: ReturnType<typeof scanRequest> }
  receipts: string[]
  edits: Revision[]
  decisions: Record<string, Decision>
}

interface AssistantProps extends MarkControls {
  turns: Turn[]
  markdown: string
  onRequest(prompt: Prompt): void
  onDecide(action: 'accept' | 'reject', ids: string[]): void
}

function Suggestion({ revision, number, decision, focusedId, disabled, onJump, onDecide }:
  Pick<AssistantProps, 'focusedId' | 'disabled' | 'onJump' | 'onDecide'> & {
    revision: Revision; number: number; decision?: Decision
  }) {
  const { id, anchorText, newText, op, reason } = revision
  const selected = !decision && focusedId === id
  const title = <><span className="demo-index">{number}</span>{reason}</>
  return (
    <article className={`demo-suggestion${selected ? ' selected' : ''}${decision ? ' demo-decision ' + decision : ''}`}>
      <div className="demo-suggestion-head">
        {decision
          ? <><strong>{title}</strong><span className="demo-outcome">{decision}</span></>
          : <>
              <button type="button" className="demo-jump" aria-pressed={selected} data-revision={id}
                title="Show in document" onClick={() => onJump(id)}>{title}</button>
              <button type="button" className="demo-yes" title="Accept" aria-label={`Accept edit ${number}`}
                disabled={disabled} onClick={() => onDecide('accept', [id])}><Icon name="check" /></button>
              <button type="button" className="demo-no" title="Reject" aria-label={`Reject edit ${number}`}
                disabled={disabled} onClick={() => onDecide('reject', [id])}><Icon name="cross" /></button>
            </>}
      </div>
      <button type="button" className="demo-compare" disabled={!!decision} onClick={() => onJump(id)}
        aria-label={decision ? undefined : `Locate edit ${number} in document`}>
        {op === 'replace' && <del>{anchorText}</del>}
        <ins>{newText.trim()}</ins>
      </button>
    </article>
  )
}

function Reply({ turn, ...controls }: MarkControls & Pick<AssistantProps, 'onDecide'> & { turn: Turn }) {
  const { prompt, edits, receipts, decisions, scan } = turn
  const counts = Object.values(decisions)
  const pending = edits.length - counts.length
  const outdated = counts.filter(s => s === 'outdated').length
  const ambiguous = receipts.findIndex(r => r.startsWith('anchor_ambiguous'))
  return (
    <section className="demo-turn">
      <p className="demo-message">{prompt.request}</p>
      <div className="demo-author"><Icon name="stars" />EditNod</div>
      {scan ? <MarkCards {...controls} marks={controls.marks.filter(m => m.scanId === scan.id)} />
        : <div aria-live="polite" className="demo-answer">
            {pending > 0 ? <p>{pending === 1 ? 'One edit is ready for review.' : `I’ve suggested ${pending} edits. Click either card to locate it in the guide.`}</p>
              : !edits.length ? <p>{receipts.length ? 'No changes proposed.' : 'Already up to date.'}</p>
              : <p className="demo-results"><Icon name="tick" />Review complete · {counts.filter(s => s === 'accepted').length} accepted · {counts.filter(s => s === 'rejected').length} rejected{outdated > 0 && ` · ${outdated} outdated`}</p>}
            {ambiguous >= 0 && pending > 0 && (
              <p>{prompt.steps[ambiguous].anchor_text === '30 days'
                ? 'I left the 30-day refund policy untouched.' : 'I skipped a phrase with multiple matches.'}</p>
            )}
            {receipts.some(r => r.startsWith('anchor_not_found')) && <p>I couldn’t find some of the original text in this draft.</p>}
          </div>}
      {edits.map((edit, i) => <Suggestion key={edit.id} {...controls} revision={edit} number={i + 1} decision={decisions[edit.id]} />)}
      {receipts.length > 0 && <details>
        <summary>Tool details</summary>
        {receipts.map((receipt, i) => (
          <div key={i}>
            <pre>{scan ? 'mark_ranges' : 'propose_edit'}({JSON.stringify(scan?.args ?? { document: DEMO_DOC, ...prompt.steps[i] }, null, 2)})</pre>
            <p>{receipt}</p>
          </div>
        ))}
      </details>}
    </section>
  )
}

export function Conversation({ turns, pending, markdown, onRequest, ...controls }: AssistantProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const locked = controls.disabled || pending
  useEffect(() => {
    const current = feed.current?.querySelector<HTMLElement>('.demo-turn:last-of-type')
    current?.scrollIntoView({ block: 'start' })
  }, [turns.length])
  const send = (prompt: Prompt | null) => {
    if (locked) return
    setError(!prompt)
    if (!prompt) return
    setDraft('')
    const openMark = controls.marks.find(m => m.status === 'active')
    if (prompt === markPrompt && openMark) controls.onJump(openMark.id)
    else onRequest(prompt)
  }
  return (
    <aside className="demo-chat" aria-label="AI assistant">
      <div className="demo-heading">
        <Icon name="stars" /><h2>AI assistant</h2><span>Scripted demo</span>
      </div>
      <div className="demo-chat-body" ref={feed}>
        {!turns.length && <div className="demo-welcome">
          <div className="demo-author"><Icon name="stars" />EditNod</div>
          <p>I can mark issues or suggest edits to your Orbit Notes guide. You decide what changes.</p>
        </div>}
        {turns.map((turn, i) => <Reply key={i} turn={turn} pending={pending} {...controls} />)}
        {!pending && <div className="demo-prompts">
          <h3>{turns.length ? 'Try another request' : 'Suggested requests'}</h3>
          {[prompts[0], markPrompt, ...prompts.slice(1)].map(p => (
            <button type="button" className="demo-prompt" key={p.label} disabled={locked} onClick={() => send(p)}>
              <Icon name={p.icon} />{p.label}<Icon name="next" />
            </button>
          ))}
        </div>}
      </div>
      <form className="demo-compose" onSubmit={event => { event.preventDefault(); send(parseRequest(draft, markdown)) }}>
        {error && <p role="alert">Pick a sample or use a unique phrase, e.g. Replace "5 minutes" with "2 minutes".</p>}
        <textarea rows={2} aria-label="Request an edit" value={draft} onChange={event => { setDraft(event.target.value); setError(false) }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (draft.trim()) send(parseRequest(draft, markdown))
            }
          }}
          placeholder={pending ? 'Review the remaining edits to send again' : 'Try: Replace "5 minutes" with "2 minutes"'} />
        <div><Icon name="file" />{DEMO_DOC}
          <button type="submit" aria-label="Send request" title="Send request" disabled={locked || !draft.trim()}><Icon name="send" /></button>
        </div>
      </form>
    </aside>
  )
}
