import type { Mark, MarkInput } from './marks.js'
import type { RevisionStore } from './store.js'
import type { ProposeToolOptions } from './tool.js'

export interface MarkRangesToolOptions extends Pick<ProposeToolOptions, 'resolveDocKey' | 'name' | 'description'> {
  formatResult?(marks: readonly Mark[]): string
}

const parameters = {
  type: 'object',
  properties: {
    document: { type: 'string', description: 'Document to annotate.' },
    scan_topic: { type: 'string', description: 'Shared topic for this scan.' },
    marks: {
      type: 'array', minItems: 1, maxItems: 10,
      items: {
        type: 'object',
        properties: {
          anchor_text: { type: 'string', minLength: 2, maxLength: 200, description: 'Unique text copied from the document.' },
          severity: { type: 'string', enum: ['info', 'warn', 'error'] },
          category: { type: 'string', description: 'Short issue title.' },
          description: { type: 'string', description: 'Explain the issue to the reviewer.' },
          suggestion: { type: 'string', description: 'Optional literal replacement for the anchor.' },
        },
        required: ['anchor_text', 'category', 'description'],
      },
    },
  },
  required: ['document', 'marks'],
} as const

export function createMarkRangesTool(store: RevisionStore, options: MarkRangesToolOptions) {
  return {
    name: options.name ?? 'mark_ranges',
    description: options.description ?? 'Flag up to ten passages for review without editing the document. Use one unique quote per issue.',
    parameters,
    async execute(raw: unknown): Promise<string> {
      if (!raw || typeof raw !== 'object') throw new TypeError('Expected an object')
      const { document, scan_topic, marks } = raw as Record<string, unknown>
      if (typeof document !== 'string' || !document.trim()) throw new TypeError('Expected a document')
      if (!Array.isArray(marks)) throw new TypeError('Expected a marks array')
      const inputs = marks.map(item => {
        if (!item || typeof item !== 'object') throw new TypeError('Expected a mark object')
        const { anchor_text, category, description, suggestion, severity } = item
        return { anchorText: anchor_text, category, description, suggestion, severity } as MarkInput
      })
      const result = await store.markRanges(options.resolveDocKey(document), inputs, scan_topic as string | undefined)
      if (options.formatResult) return options.formatResult(result)
      const failed = result.filter(m => m.status === 'failed_anchor')
      const details = failed.map(m => m.failureReason + ': ' + m.anchorText)
      return [`Scan ${result[0].scanId}: ${result.length - failed.length} marked, ${failed.length} failed.`, ...details].join('\n')
    },
  }
}

export type MarkRangesTool = ReturnType<typeof createMarkRangesTool>
