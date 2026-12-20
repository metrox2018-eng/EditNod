import type { Mark } from '@editnod/core'
import { Icon } from './graphics.js'

export type MarkAction = 'propose' | 'dismiss' | 'delete'

export interface MarkControls {
  marks: Mark[]
  unplacedMarks: ReadonlySet<string>
  focusedId: string | null
  disabled: boolean
  pending: boolean
  onJump(id: string): void
  onMark(action: MarkAction, id: string): void
}

const severity = { info: 'Info', error: 'Error', warn: 'Warning' }
const status = { dismissed: 'Dismissed', applied: 'Edit proposed', failed_anchor: 'Text not found' }

export function MarkCards({ marks, unplacedMarks, focusedId, disabled, pending, onJump, onMark }: MarkControls) {
  const count = marks.filter(m => m.status === 'active').length
  return (
    <>
      <p className="demo-answer" aria-live="polite">
        {count ? `${count} mark${count === 1 ? '' : 's'} to review. Click a highlight to see why.`
          : marks.some(m => m.status === 'failed_anchor') ? 'Some passages changed. Run a new scan.'
          : 'No open marks.'}
      </p>
      {marks.map(m => {
        const hidden = unplacedMarks.has(m.id)
        const selected = m.status === 'active' && m.id === focusedId
        return (
          <article key={m.id} className={`demo-suggestion demo-mark rl-mark-${m.severity} ${m.status}${selected ? ' selected' : ''}`}>
            {m.status !== 'active' ? (
              <div className="demo-mark-result">
                <span>{m.category}</span>
                <small>{m.failureReason === 'ambiguous' ? 'Multiple matches' : m.failureReason === 'changed' ? 'Text changed' : status[m.status]}</small>
                <button type="button" aria-label={`Delete mark: ${m.category}`} title="Delete mark" disabled={disabled}
                  onClick={() => onMark('delete', m.id)}><Icon name="cross" /></button>
              </div>
            ) : (
              <>
                <button className="demo-mark-jump" type="button" data-mark={m.id} aria-pressed={selected}
                  disabled={hidden} title={hidden ? 'No visible highlight' : 'Show in document'} onClick={() => onJump(m.id)}>
                  <strong><span>{severity[m.severity]}</span>{m.category}{!hidden && <Icon name="next" />}</strong>
                  <q>{m.anchorText}</q>
                  <span>{m.description}</span>
                </button>
                <div className="demo-mark-actions">
                  {m.suggestion && <button type="button" disabled={disabled || pending} title={m.suggestion}
                    onClick={() => onMark('propose', m.id)}><Icon name="edit" />Propose edit</button>}
                  <button type="button" disabled={disabled} onClick={() => onMark('dismiss', m.id)}>Dismiss</button>
                </div>
              </>
            )}
          </article>
        )
      })}
    </>
  )
}
