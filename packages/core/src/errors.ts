export type EditNodErrorCode = 'anchor_ambiguous' | 'anchor_not_found' | 'revision_missing' | 'mark_unavailable' | 'version_conflict'

/** Expected, recoverable failures. `message` is written so a model can act on it. */
export class EditNodError extends Error {
  readonly code: EditNodErrorCode
  readonly count?: number

  constructor(code: EditNodErrorCode, message: string, options?: { count?: number }) {
    super(message)
    this.name = 'EditNodError'
    this.code = code
    if (options?.count !== undefined) this.count = options.count
  }
}
