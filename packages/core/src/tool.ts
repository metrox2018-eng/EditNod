import { EditNodError } from './errors.js'
import type { RevisionStore } from './store.js'
import type { DiffOp, Revision } from './types.js'

const OPS: readonly DiffOp[] = ['replace', 'insert_after', 'insert_before']

/** The subset of JSON Schema this tool's parameters use. */
export interface JSONSchemaObject {
  type: 'object'
  properties: Record<string, { type: 'string'; description: string; enum?: string[] }>
  required: string[]
}

export interface ProposeToolOptions {
  /** Map the model's `document` argument to a store key. Throw to refuse it. */
  resolveDocKey(document: string): string
  /** Defaults to 'propose_edit'. */
  name?: string
  description?: string
  formatResult?(result: { revision: Revision; superseded: string[] }): string
  /** Formats anchor errors, which are returned to the model instead of thrown. */
  formatError?(error: EditNodError): string
}

/** A tool definition to hand to any agent framework: name, description, JSON schema, and an execute function. */
export interface ProposeTool {
  name: string
  description: string
  parameters: JSONSchemaObject
  execute(args: unknown): Promise<string>
}

const DEFAULT_DESCRIPTION =
  'Propose one edit to a document. The document is not changed: the edit waits for a person to accept or reject it. '
  + 'anchor_text must be copied from the document as it is now and must occur exactly once; extend it if it is not unique. '
  + 'Call this once per edit.'

interface ToolArgs {
  document: string
  anchorText: string
  newText: string
  op: DiffOp
  reason: string
}

function parseArgs(raw: unknown): ToolArgs {
  if (typeof raw !== 'object' || raw === null) throw new TypeError('arguments must be an object')
  const a = raw as Record<string, unknown>
  for (const k of ['document', 'anchor_text', 'new_text'] as const) {
    if (typeof a[k] !== 'string' || a[k] === '') throw new TypeError(`${k} must be a non-empty string`)
  }
  const op = a.op ?? 'replace'
  if (!OPS.includes(op as DiffOp)) throw new TypeError(`op must be one of ${OPS.join(', ')}`)
  if (a.reason !== undefined && typeof a.reason !== 'string') throw new TypeError('reason must be a string')
  return {
    document: a.document as string,
    anchorText: a.anchor_text as string,
    newText: a.new_text as string,
    op: op as DiffOp,
    reason: (a.reason as string | undefined) ?? '',
  }
}

function defaultResult({ revision, superseded }: { revision: Revision; superseded: string[] }): string {
  const parts = [`Proposed ${revision.op} edit ${revision.id}; it waits for review and the document is unchanged until it is accepted.`]
  if (revision.reason) parts.push(`Reason: ${revision.reason}`)
  if (superseded.length > 0) parts.push(`This replaced ${superseded.length} earlier proposal${superseded.length === 1 ? '' : 's'} at the same place.`)
  return parts.join(' ')
}

export function createProposeTool(store: RevisionStore, options: ProposeToolOptions): ProposeTool {
  const formatResult = options.formatResult ?? defaultResult
  const formatError = options.formatError ?? ((e: EditNodError) => e.message)
  return {
    name: options.name ?? 'propose_edit',
    description: options.description ?? DEFAULT_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        document: { type: 'string', description: 'The document to edit.' },
        anchor_text: {
          type: 'string',
          description: "Existing text in the document that the edit replaces or is placed next to. Copy it from the document's current content; it must occur exactly once.",
        },
        new_text: { type: 'string', description: 'The replacement text, or the text to insert.' },
        op: { type: 'string', enum: [...OPS], description: "How new_text is applied. Defaults to 'replace'." },
        reason: { type: 'string', description: 'Why this edit is proposed; shown to the reviewer. Optional.' },
      },
      required: ['document', 'anchor_text', 'new_text'],
    },
    async execute(raw: unknown): Promise<string> {
      const args = parseArgs(raw)
      const docKey = options.resolveDocKey(args.document)
      try {
        const result = await store.propose(docKey, {
          anchorText: args.anchorText,
          newText: args.newText,
          op: args.op,
          reason: args.reason,
        })
        return formatResult(result)
      } catch (e) {
        if (e instanceof EditNodError && (e.code === 'anchor_ambiguous' || e.code === 'anchor_not_found')) return formatError(e)
        throw e
      }
    },
  }
}
